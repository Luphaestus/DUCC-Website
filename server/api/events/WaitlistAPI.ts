/**
 * WaitlistAPI.ts
 * 
 * This file manages the waiting list functionality for events.
 */

import EventsDB from '../../db/eventsDB.js';
import WaitlistDB from '../../db/waitlistDB.js';
import AttendanceDB from '../../db/attendanceDB.js';
import UserDB from '../../db/userDB.js';
import TransactionsDB from '../../db/transactionDB.js';
import EventRules from '../../rules/EventRules.js';
import check from '../../misc/authentication.js';
import { Permissions } from '../../misc/permissions.js';
import { FastifyInstance, FastifyReply } from 'fastify';
import { DatabaseWrapper } from '../../db/db.js';
import { offerNextWaitlistPlace } from '../../misc/waitlistOffers.js';
import { statusObject } from '../../misc/status.js';
import Logger from '../../misc/Logger.js';

export default class WaitlistAPI {
    app: FastifyInstance;
    db: DatabaseWrapper;

    /**
     * @param {object} app - Fastify app instance.
     * @param {object} db - Database connection.
     */
    constructor(app: FastifyInstance, db: DatabaseWrapper) {
        this.app = app;
        this.db = db;
    }

    /**
     * Registers all waitlist-related routes.
     */
    registerRoutes() {
        /**
         * Check if current user is on the waiting list.
         */
        this.app.get('/api/event/:id/isOnWaitlist', async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer' });

            if (!request.user) return reply.send({ isOnWaitlist: false });

            const onList = await WaitlistDB.is_user_on_waiting_list(this.db, request.user.id, eventId);
            if (onList.isError()) return onList.getResponse(reply);
            return reply.send({ isOnWaitlist: onList.getData() });
        });

        /**
         * Add the current user to the waiting list.
         */
        this.app.post('/api/event/:id/waitlist/join', { preHandler: [check()] }, async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer' });

            const eventRes = await EventsDB.get_event_by_id(this.db, request.user.id, eventId);
            if (eventRes.isError()) return eventRes.getResponse(reply);
            const event = eventRes.getData();

            if (!event.enable_waitlist) return reply.status(400).send({ message: 'Waitlist is disabled for this event' });

            const user = await UserDB.getElementsById(this.db, request.user.id, ['filled_legal_info']);
            if (user.isError()) return user.getResponse(reply);
            if (!user.getData().filled_legal_info) return reply.status(403).send({ message: 'Legal info incomplete' });

            const isAttending = await AttendanceDB.is_user_attending_event(this.db, request.user.id, eventId);
            if (isAttending.getData()) return reply.status(400).send({ message: 'Already attending' });

            const maxAttendance = event.max_attendees;
            if (maxAttendance !== null && maxAttendance > 0) {
                const currentAttendance = await AttendanceDB.get_event_attendance_count(this.db, eventId);
                if (currentAttendance.isError()) return currentAttendance.getResponse(reply);
                if (currentAttendance.getData() < maxAttendance) {
                    return reply.status(400).send({ message: 'Event is not full; cannot join waitlist' });
                }
            }

            const status = await WaitlistDB.join_waiting_list(this.db, request.user.id, eventId);
            return status.getResponse(reply);
        });

        /**
         * Remove the current user from the waiting list.
         */
        this.app.post('/api/event/:id/waitlist/leave', { preHandler: [check()] }, async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer' });

            const status = await WaitlistDB.leave_waiting_list(this.db, request.user.id, eventId);
            if (!status.isError()) await offerNextWaitlistPlace(this.db, eventId);
            return status.getResponse(reply);
        });

        this.app.post<{ Params: { id: string }; Body: { token?: string } }>('/api/event/:id/waitlist/accept', { preHandler: [check()] }, async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            const token = request.body?.token;
            if (!Number.isInteger(eventId) ||
                (token !== undefined && (typeof token !== 'string' || token.length !== 64))) {
                return reply.status(400).send({ message: 'A valid event ID and, if supplied, offer token are required.' });
            }

            try {
                const status = await this.db.transaction(async trx => {
                    await trx.get('SELECT id FROM events WHERE id = ? FOR UPDATE', [eventId]);
                    const entry = token
                        ? await trx.get(
                            `SELECT id, user_id, offer_expires_at FROM event_waiting_list
                             WHERE event_id = ? AND offer_token = ? FOR UPDATE`,
                            [eventId, WaitlistDB.hash_offer_token(token)]
                        )
                        : await trx.get(
                            `SELECT id, user_id, offer_expires_at FROM event_waiting_list
                             WHERE event_id = ? AND user_id = ? AND offer_token IS NOT NULL FOR UPDATE`,
                            [eventId, request.user.id]
                        );
                    if (!entry || Number(entry.user_id) !== Number(request.user.id)) {
                        return new statusObject(404, 'This waitlist offer is no longer available.');
                    }
                    if (!entry.offer_expires_at || new Date(entry.offer_expires_at).getTime() <= Date.now()) {
                        await trx.run(
                            `UPDATE event_waiting_list
                             SET offer_token = NULL, offered_at = NULL, offer_expires_at = NULL, offer_expired_at = NOW()
                             WHERE id = ?`,
                            [entry.id]
                        );
                        return new statusObject(410, 'This offer has expired. You remain on the waitlist.');
                    }

                    const eventRes = await EventsDB.get_event_by_id(trx, request.user.id, eventId);
                    if (eventRes.isError()) return eventRes;
                    const event = eventRes.getData();
                    const userRes = await UserDB.getElementsById(
                        trx,
                        request.user.id,
                        ['id', 'is_instructor', 'filled_legal_info', 'is_member', 'free_sessions', 'difficulty_level']
                    );
                    if (userRes.isError()) return userRes;

                    const canJoin = await EventRules.canJoinEvent(trx, event, userRes.getData());
                    if (canJoin.isError()) {
                        if (/event is full/i.test(canJoin.getMessage() || '')) {
                            await trx.run(
                                `UPDATE event_waiting_list
                                 SET offer_token = NULL, offered_at = NULL, offer_expires_at = NULL, offer_expired_at = NOW()
                                 WHERE id = ?`,
                                [entry.id]
                            );
                        }
                        return canJoin;
                    }

                    const attendance = await AttendanceDB.attend_event(trx, request.user.id, eventId);
                    if (attendance.isError()) return attendance;

                    if (!userRes.getData().is_member) {
                        const update = await trx.run(
                            'UPDATE users SET free_sessions = free_sessions - 1 WHERE id = ? AND free_sessions > 0',
                            [request.user.id]
                        );
                        if (!update.changes) throw new Error('Free session balance changed before offer acceptance.');
                    }

                    if (Number(event.upfront_cost) > 0) {
                        const transaction = await TransactionsDB.add_transaction(
                            trx,
                            request.user.id,
                            -Number(event.upfront_cost),
                            `${event.title} upfront cost`,
                            eventId
                        );
                        if (transaction.isError()) throw new Error(transaction.getMessage() || 'Could not charge the event upfront cost.');
                        await trx.run(
                            'UPDATE event_attendees SET payment_transaction_id = ? WHERE event_id = ? AND user_id = ? AND is_attending = 1',
                            [transaction.getData(), eventId, request.user.id]
                        );
                    }

                    await WaitlistDB.remove_user_from_waiting_list(trx, eventId, request.user.id);
                    return attendance;
                });

                if (status.isError()) {
                    if (status.getStatus() === 410) await offerNextWaitlistPlace(this.db, eventId);
                    if (/event is full/i.test(status.getMessage() || '')) {
                        await WaitlistDB.close_offers_if_full(this.db, eventId);
                    }
                    return status.getResponse(reply);
                }

                await WaitlistDB.close_offers_if_full(this.db, eventId);

                const EventHub = (await import('../../misc/EventHub.js')).default;
                const user = await UserDB.getElementsById(this.db, request.user.id, [
                    'id', 'first_name', 'last_name', 'profile_picture_color',
                    'profile_picture_font', 'profile_picture_initials', 'profile_picture_path'
                ]);
                EventHub.broadcast('attendance_update', { eventId, user: user.getData(), action: 'joined' });
                return reply.send({ message: 'Waitlist offer accepted. You are now attending.' });
            } catch (error) {
                Logger.error('Failed to accept waitlist offer:', error);
                return reply.status(500).send({ message: 'Could not accept the waitlist offer.' });
            }
        });

        /**
         * Get waiting list information for an event.
         */
        this.app.get('/api/event/:id/waitlist', async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) {
                return reply.status(400).send({ message: 'Event ID must be an integer' });
            }

            const eventRes = await EventsDB.get_event_by_id(this.db, request.user ? request.user.id : null, eventId);
            if (eventRes.isError()) return eventRes.getResponse(reply);

            const canManage = request.user ? await Permissions.canManageEvent(this.db, request.user.id, eventId) : false;

            const waitlistCount = await WaitlistDB.get_waiting_list_count(this.db, eventId);
            if (waitlistCount.isError()) return waitlistCount.getResponse(reply);

            const result: any = {
                count: waitlistCount.getData()
            };

            if (canManage) {
                const waitlist = await WaitlistDB.get_waiting_list(this.db, eventId);
                if (waitlist.isError()) return waitlist.getResponse(reply);
                result.waitlist = waitlist.getData();
            }

            if (request.user) {
                const onList = await WaitlistDB.is_user_on_waiting_list(this.db, request.user.id, eventId);
                if (!onList.isError() && onList.getData()) {
                    result.isOnWaitlist = true;
                    const position = await WaitlistDB.get_waiting_list_position(this.db, eventId, request.user.id);
                    if (!position.isError()) {
                        result.position = position.getData();
                    }
                    const ownEntry = await this.db.get(
                        `SELECT offered_at, offer_expires_at,
                                (offer_token IS NOT NULL AND offer_expires_at > NOW()) AS offer_pending,
                                (offer_expired_at IS NOT NULL OR
                                 (offer_token IS NOT NULL AND offer_expires_at <= NOW())) AS offer_expired
                         FROM event_waiting_list WHERE event_id = ? AND user_id = ?`,
                        [eventId, request.user.id]
                    );
                    result.offerPending = !!ownEntry?.offer_pending;
                    result.offeredAt = ownEntry?.offered_at || null;
                    result.offerExpiresAt = ownEntry?.offer_expires_at || null;
                    result.offerExpired = !!ownEntry?.offer_expired;
                }
            }

            return reply.send(result);
        });
    }
}