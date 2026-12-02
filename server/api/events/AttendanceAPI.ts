/**
 * AttendanceAPI.ts
 * 
 * This file handles user participation in events.
 */

import EventsDB from '../../db/eventsDB.js';
import AttendanceDB from '../../db/attendanceDB.js';
import TransactionsDB from '../../db/transactionDB.js';
import UserDB from '../../db/userDB.js';
import EventRules from '../../rules/EventRules.js';
import check from '../../misc/authentication.js';
import { statusObject } from '../../misc/status.js';
import { Permissions } from '../../misc/permissions.js';
import WaitlistDB from '../../db/waitlistDB.js';
import Logger from '../../misc/Logger.js';
import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { DatabaseWrapper } from '../../db/db.js';
import { offerNextWaitlistPlace } from '../../misc/waitlistOffers.js';

export default class AttendanceAPI {
    app: FastifyInstance;
    db: DatabaseWrapper;

    /**
     * @param {object} app - Fastify app.
     * @param {object} db - SQLite database.
     */
    constructor(app: FastifyInstance, db: DatabaseWrapper) {
        this.app = app;
        this.db = db;
    }

    /**
     * Registers all routes related to event attendance and participation.
     */
    registerRoutes() {
        /**
         * Check if current user is attending an event.
         */
        this.app.get('/api/event/:id/isAttending', { preHandler: [check()] }, async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) {
                return reply.status(400).send({ message: 'Event ID must be an integer' });
            }

            const eventRes = await EventsDB.get_event_by_id(this.db, request.user.id, eventId);
            if (eventRes.isError()) return eventRes.getResponse(reply);

            const isAttending = await AttendanceDB.is_user_attending_event(this.db, request.user.id, eventId);
            if (isAttending.isError()) { return isAttending.getResponse(reply); }
            return reply.send({ isAttending: isAttending.getData() });
        });

        /**
         * Check if current user has paid for an event.
         */
        this.app.get('/api/event/:id/isPaying', { preHandler: [check()] }, async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) {
                return reply.status(400).send({ message: 'Event ID must be an integer' });
            }

            const isPaying = await AttendanceDB.isUserPayingForEvent(this.db, request.user.id, eventId);
            if (isPaying.isError()) { return isPaying.getResponse(reply); }
            return reply.send({ isPaying: isPaying.getData() });
        });

        /**
         * Get count of instructors attending an event.
         */
        this.app.get('/api/event/:id/coachCount', async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) {
                return reply.status(400).send({ message: 'Event ID must be an integer' });
            }

            const count = await AttendanceDB.getCoachesAttendingCount(this.db, eventId);
            return reply.send({ count });
        });

        /**
         * Check if user can join an event.
         */
        this.app.get('/api/event/:id/canJoin', { preHandler: [check()] }, async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer' });

            const eventRes = await EventsDB.get_event_by_id(this.db, request.user.id, eventId);
            if (eventRes.isError()) return reply.status(404).send({ message: 'Event not found' });

            const user = await UserDB.getElementsById(this.db, request.user.id, ['id', 'is_instructor', 'filled_legal_info', 'is_member', 'free_sessions', 'difficulty_level']);
            if (user.isError()) return user.getResponse(reply);

            const status = await EventRules.canJoinEvent(this.db, eventRes.getData(), user.getData());
            return reply.send({ canJoin: !status.isError(), reason: status.getMessage() });
        });

        /**
         * Register current user for an event.
         */
        this.app.post('/api/event/:id/attend', { preHandler: [check()] }, async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) {
                return reply.status(400).send({ message: 'Event ID must be an integer' });
            }

            try {
                let uncanceledEvent = false;
                const resultStatus = await this.db.transaction(async (trxDb) => {
                    await trxDb.get('SELECT id FROM events WHERE id = ? FOR UPDATE', [eventId]);
                    const pendingOffer = await trxDb.get(
                        `SELECT id FROM event_waiting_list
                         WHERE event_id = ? AND user_id = ? AND offer_token IS NOT NULL AND offer_expires_at > NOW()`,
                        [eventId, request.user.id]
                    );
                    if (pendingOffer) return new statusObject(409, 'Accept your waitlist offer before joining this event.');
                    const eventRes = await EventsDB.get_event_by_id(trxDb, request.user.id, eventId)
                    if (eventRes.isError()) return eventRes;
                    const event = eventRes.getData();

                    const user = await UserDB.getElementsById(trxDb, request.user.id, ['id', 'is_instructor', 'filled_legal_info', 'is_member', 'free_sessions', 'difficulty_level']);
                    if (user.isError()) return user;

                    const canJoin = await EventRules.canJoinEvent(trxDb, event, user.getData());
                    if (canJoin.isError()) return canJoin;

                    const membershipStatus = user.getData();
                    const shouldUncancel = request.body?.uncancel !== false;

                    if (membershipStatus.is_instructor && event.is_canceled && shouldUncancel) {
                        await EventsDB.setEventCancellation(trxDb, eventId, false);
                        uncanceledEvent = true;
                    }

                    if (!membershipStatus.is_member) {
                        const updateStatus = await UserDB.writeElementsById(trxDb, request.user.id, { free_sessions: membershipStatus.free_sessions - 1 });
                        if (updateStatus.isError()) return updateStatus;
                    }

                    let transactionStatus = new statusObject(200, null, null);
                    if (event.upfront_cost > 0) {
                        transactionStatus = await TransactionsDB.add_transaction(trxDb, request.user.id, -event.upfront_cost, `${event.title} upfront cost`, eventId);
                        if (transactionStatus.isError()) return transactionStatus;

                        if (event.upfront_refund_cutoff && (new Date() > new Date(event.upfront_refund_cutoff))) {
                            const refundIdRes = await AttendanceDB.get_event_refund_id(trxDb, request.user.id, eventId);
                            if (!refundIdRes.isError()) {
                                const refundData = refundIdRes.getData();
                                if (refundData.user_id) await AttendanceDB.refundEvent(trxDb, eventId, refundData.user_id);
                                else await TransactionsDB.delete_transaction(trxDb, refundData.payment_transaction_id);
                            }
                        }
                    };

                    const status = await AttendanceDB.attend_event(trxDb, request.user.id, eventId, transactionStatus.getData());
                    if (status.isError()) return status;
                    await WaitlistDB.remove_user_from_waiting_list(trxDb, eventId, request.user.id);

                    return status;
                });

                if (resultStatus.isError()) {
                    return resultStatus.getResponse(reply);
                }

                await WaitlistDB.close_offers_if_full(this.db, eventId);

                const EventHub = (await import('../../misc/EventHub.js')).default;
                const userFull = await UserDB.getElementsById(this.db, request.user.id, [
                    'id', 'first_name', 'last_name', 'profile_picture_color', 
                    'profile_picture_font', 'profile_picture_initials', 'profile_picture_path'
                ]);

                EventHub.broadcast('attendance_update', { 
                    eventId, 
                    user: userFull.getData(), 
                    action: 'joined' 
                });
                if (uncanceledEvent) {
                    EventHub.broadcast('event_update', { action: 'updated', eventId });
                }
                
                return reply.status(resultStatus.getStatus()).send({
                    message: resultStatus.getMessage(),
                    uncanceled: uncanceledEvent
                });
            } catch (error: any) {
                Logger.error(error);
                return reply.status(500).send({ message: 'Internal server error' });
            }
        });

        /**
         * Unregister current user from an event.
         */
        this.app.post('/api/event/:id/leave', { preHandler: [check()] }, async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer' });

            if (!(await AttendanceDB.is_user_attending_event(this.db, request.user.id, eventId)).getData()) {
                return reply.status(400).send({ message: 'Not attending' });
            }

            const eventRes = await EventsDB.get_event_by_id(this.db, request.user.id, eventId)
            if (eventRes.isError()) return reply.status(404).send({ message: 'Event not found' });
            const event = eventRes.getData();

            const membershipStatus = await UserDB.getElementsById(this.db, request.user.id, ['is_instructor', 'is_member', 'free_sessions']);
            if (membershipStatus.isError()) return membershipStatus.getResponse(reply);
            const userData = membershipStatus.getData();

            if (event.is_canceled && !userData.is_instructor) {
                return reply.status(400).send({ message: 'Event is canceled' });
            }

            const startDate = new Date(event.start);
            const endDate = new Date(event.end);
            const now = new Date();
            if (now >= endDate) return reply.status(400).send({ message: 'Event ended' });
            else if (now >= startDate) return reply.status(400).send({ message: 'Event started' });

            let canceledEvent = false;
            const requiresCoach = event.requires_coach === undefined || (event.requires_coach !== false && event.requires_coach !== 0);
            if (!event.is_canceled && requiresCoach && !!userData.is_instructor) {
                const coachCount = await AttendanceDB.getCoachesAttendingCount(this.db, eventId);
                if (coachCount === 1) {
                    await EventsDB.setEventCancellation(this.db, eventId, true);
                    canceledEvent = true;
                }
            }

            if (!userData.is_member) {
                const updateStatus = await UserDB.writeElementsById(this.db, request.user.id, { free_sessions: userData.free_sessions + 1 });
                if (updateStatus.isError()) return updateStatus.getResponse(reply);
            }

            const status = await AttendanceDB.leave_event(this.db, request.user.id, eventId);
            if (status.isError()) return status.getResponse(reply);

            const EventHub = (await import('../../misc/EventHub.js')).default;
            EventHub.broadcast('attendance_update', { eventId, userId: request.user.id, action: 'left' });
            if (canceledEvent) {
                EventHub.broadcast('event_update', { action: 'cancelled', eventId });
            }

            let refundReleased = false;
            if (event.upfront_cost > 0) {
                if (!event.upfront_refund_cutoff || (new Date() <= new Date(event.upfront_refund_cutoff))) {
                    const alreadyRefundedOnCancel = event.is_canceled
                        ? await this.db.get(
                            "SELECT 1 FROM transactions WHERE user_id = ? AND event_id = ? AND amount > 0 AND description LIKE 'Refund for canceled event:%'",
                            [request.user.id, eventId]
                        )
                        : null;
                    if (!alreadyRefundedOnCancel) {
                        const txIdStatus = await TransactionsDB.get_transactionid_by_event(this.db, eventId, request.user.id);
                        if (!txIdStatus.isError()) {
                            const refundStatus = await TransactionsDB.delete_transaction(this.db, txIdStatus.getData());
                            if (refundStatus.isError()) return refundStatus.getResponse(reply);
                            refundReleased = true;
                        }
                    }
                }
            }

            await offerNextWaitlistPlace(this.db, eventId, true);

            return reply.send({ message: status.getMessage(), refundReleased, canceled: canceledEvent });
        });

        /**
         * Fetch list of attendees for an event.
         */
        this.app.get('/api/event/:id/attendees', async (request: any, reply: FastifyReply) => {
            const eventId = parseInt(request.params.id, 10);
            if (Number.isNaN(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer' });

            const userId = request.user ? request.user.id : null;
            const eventCheck = await EventsDB.get_event_by_id(this.db, userId, eventId);
            if (eventCheck.isError()) return eventCheck.getResponse(reply);

            const isExec = userId ? await Permissions.hasAnyPermission(this.db, userId) : false;

            let attendees;
            if (isExec) {
                attendees = await AttendanceDB.get_all_event_attendees_history(this.db, eventId);
            } else {
                attendees = await AttendanceDB.get_users_attending_event(this.db, eventId);
            }

            if (attendees.isError()) return attendees.getResponse(reply);
            return reply.send({ attendees: attendees.getData() });
        });
    }
}
