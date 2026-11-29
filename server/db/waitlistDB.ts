/**
 * waitlistDB.ts
 *
 * This module manages event waitlists and pending place offers.
 */

import { createHash, randomBytes } from 'node:crypto';
import { statusObject } from '../misc/status.js';
import EventRules from '../rules/EventRules.js';
import { getWaitlistOfferExpiry } from '../rules/WaitlistOfferRules.js';
import Logger from '../misc/Logger.js';
import { DatabaseWrapper } from './db.js';

const queueOrder = 'COALESCE(wl.queue_position, wl.id)';

export default class WaitlistDB {
    static async is_user_on_waiting_list(db: DatabaseWrapper, userId: number, eventId: number): Promise<statusObject> {
        const result = await db.get('SELECT 1 FROM event_waiting_list WHERE event_id = ? AND user_id = ?', [eventId, userId]);
        return new statusObject(200, null, !!result);
    }

    static async join_waiting_list(db: DatabaseWrapper, userId: number, eventId: number): Promise<statusObject> {
        const onList = await this.is_user_on_waiting_list(db, userId, eventId);
        if (onList.getData()) return new statusObject(409, 'Already on waiting list');

        await db.run(
            `INSERT INTO event_waiting_list (event_id, user_id, queue_position)
             SELECT ?, ?, COALESCE(MAX(${queueOrder}), 0) + 1
             FROM event_waiting_list wl WHERE wl.event_id = ?`,
            [eventId, userId, eventId]
        );
        return new statusObject(201, 'Joined waiting list');
    }

    static async leave_waiting_list(db: DatabaseWrapper, userId: number, eventId: number): Promise<statusObject> {
        await db.run('DELETE FROM event_waiting_list WHERE event_id = ? AND user_id = ?', [eventId, userId]);
        return new statusObject(200, 'Left waiting list');
    }

    static async get_next_on_waiting_list(db: DatabaseWrapper, eventId: number): Promise<statusObject> {
        const user = await db.get(
            `SELECT wl.user_id FROM event_waiting_list wl
             WHERE wl.event_id = ? AND wl.offer_token IS NULL AND wl.offer_expired_at IS NULL
             ORDER BY ${queueOrder}, wl.joined_at, wl.id LIMIT 1`,
            [eventId]
        );
        return new statusObject(200, null, user ? user.user_id : null);
    }

    static async remove_user_from_waiting_list(db: DatabaseWrapper, eventId: number, userId: number): Promise<void> {
        await db.run('DELETE FROM event_waiting_list WHERE event_id = ? AND user_id = ?', [eventId, userId]);
    }

    static async get_waiting_list(db: DatabaseWrapper, eventId: number): Promise<statusObject> {
        try {
            const users = await db.all(
                `SELECT u.id, u.first_name, u.last_name, wl.joined_at,
                        wl.offered_at, wl.offer_expires_at,
                        (wl.offer_token IS NOT NULL AND wl.offer_expires_at > NOW()) AS offer_pending,
                        (wl.offer_expired_at IS NOT NULL OR
                         (wl.offer_token IS NOT NULL AND wl.offer_expires_at <= NOW())) AS offer_expired
                 FROM event_waiting_list wl
                 JOIN users u ON wl.user_id = u.id
                 WHERE wl.event_id = ?
                 ORDER BY ${queueOrder}, wl.joined_at, wl.id`,
                [eventId]
            );
            return new statusObject(200, null, users);
        } catch (error) {
            Logger.error('Database error loading event waitlist:', error);
            return new statusObject(500, 'Database error');
        }
    }

    static async get_waiting_list_count(db: DatabaseWrapper, eventId: number): Promise<statusObject> {
        try {
            const result = await db.get('SELECT COUNT(*) AS count FROM event_waiting_list WHERE event_id = ?', [eventId]);
            return new statusObject(200, null, result ? result.count : 0);
        } catch (error) {
            Logger.error('Database error counting event waitlist:', error);
            return new statusObject(500, 'Database error');
        }
    }

    static async get_waiting_list_position(db: DatabaseWrapper, eventId: number, userId: number): Promise<statusObject> {
        try {
            const userEntry = await db.get(
                `SELECT id, queue_position, joined_at FROM event_waiting_list WHERE event_id = ? AND user_id = ?`,
                [eventId, userId]
            );
            if (!userEntry) return new statusObject(404, 'User not on waiting list');

            const position = await db.get(
                `SELECT COUNT(*) AS count FROM event_waiting_list wl
                 WHERE wl.event_id = ? AND (${queueOrder} < COALESCE(?, ?) OR
                       (${queueOrder} = COALESCE(?, ?) AND wl.joined_at < ?))`,
                [eventId, userEntry.queue_position, userEntry.id, userEntry.queue_position, userEntry.id, userEntry.joined_at]
            );
            return new statusObject(200, null, Number(position?.count || 0) + 1);
        } catch (error) {
            Logger.error('Database error finding waitlist position:', error);
            return new statusObject(500, 'Database error');
        }
    }

    static async add_user(db: DatabaseWrapper, eventId: number, userId: number): Promise<statusObject> {
        const exists = await this.is_user_on_waiting_list(db, userId, eventId);
        if (exists.getData()) return new statusObject(409, 'Member is already on the waitlist');
        const attending = await db.get(
            'SELECT 1 FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1',
            [eventId, userId]
        );
        if (attending) return new statusObject(409, 'Member is already attending this event');
        return this.join_waiting_list(db, userId, eventId);
    }

    static async remove_user(db: DatabaseWrapper, eventId: number, userId: number): Promise<statusObject> {
        const result = await db.run('DELETE FROM event_waiting_list WHERE event_id = ? AND user_id = ?', [eventId, userId]);
        if (!result.changes) return new statusObject(404, 'Member is not on the waitlist');
        return new statusObject(200, 'Removed from waitlist');
    }

    static async reorder_users(db: DatabaseWrapper, eventId: number, userIds: number[]): Promise<statusObject> {
        return db.transaction(async trx => {
            await trx.get('SELECT id FROM events WHERE id = ? FOR UPDATE', [eventId]);
            const current = await trx.all(
                `SELECT wl.user_id FROM event_waiting_list wl WHERE wl.event_id = ? ORDER BY ${queueOrder}, wl.joined_at, wl.id FOR UPDATE`,
                [eventId]
            );
            if (current.length !== userIds.length || new Set(userIds).size !== userIds.length ||
                current.some(({ user_id }) => !userIds.includes(Number(user_id)))) {
                return new statusObject(409, 'Waitlist changed. Refresh and try again.');
            }

            for (const [index, userId] of userIds.entries()) {
                await trx.run('UPDATE event_waiting_list SET queue_position = ? WHERE event_id = ? AND user_id = ?', [index + 1, eventId, userId]);
            }
            return new statusObject(200, 'Waitlist order updated');
        });
    }

    static async offer_next(db: DatabaseWrapper, eventId: number, newVacancy = false): Promise<statusObject> {
        return db.transaction(async trx => {
            const event = await trx.get('SELECT * FROM events WHERE id = ? FOR UPDATE', [eventId]);
            if (!event || event.is_canceled || !event.enable_waitlist) return new statusObject(200, null, null);

            const activeCount = await trx.get(
                'SELECT COUNT(*) AS count FROM event_attendees WHERE event_id = ? AND is_attending = 1',
                [eventId]
            );
            if (Number(event.max_attendees) > 0) {
                const openPlaces = Number(event.max_attendees) - Number(activeCount?.count || 0);
                if (openPlaces <= 0) return new statusObject(200, null, null);
                const pendingOffers = await trx.get(
                    `SELECT COUNT(*) AS count FROM event_waiting_list
                     WHERE event_id = ? AND offer_token IS NOT NULL AND offer_expires_at > NOW()`,
                    [eventId]
                );
                if (Number(pendingOffers?.count || 0) >= openPlaces) return new statusObject(200, null, null);
            }

            if (newVacancy) {
                await trx.run(
                    'UPDATE event_waiting_list SET offer_expired_at = NULL WHERE event_id = ? AND offer_expired_at IS NOT NULL',
                    [eventId]
                );
            }

            const candidates = await trx.all(
                `SELECT wl.id, wl.user_id, u.email, u.first_name
                 FROM event_waiting_list wl
                 JOIN users u ON u.id = wl.user_id
                 WHERE wl.event_id = ? AND wl.offer_token IS NULL AND wl.offer_expired_at IS NULL
                 ORDER BY ${queueOrder}, wl.joined_at, wl.id`,
                [eventId]
            );

            for (const candidate of candidates) {
                const user = await trx.get(
                    `SELECT id, is_instructor, filled_legal_info, is_member, free_sessions, difficulty_level
                     FROM users WHERE id = ?`,
                    [candidate.user_id]
                );
                const canJoin = await EventRules.canJoinEvent(trx, event, user);
                if (canJoin.isError()) continue;

                const expiresAt = getWaitlistOfferExpiry(event.start);
                if (!expiresAt) continue;

                const token = randomBytes(32).toString('hex');
                const tokenHash = createHash('sha256').update(token).digest('hex');
                const update = await trx.run(
                    `UPDATE event_waiting_list
                     SET offer_token = ?, offered_at = NOW(), offer_expires_at = ?
                     WHERE id = ? AND offer_token IS NULL AND offer_expired_at IS NULL`,
                    [tokenHash, expiresAt, candidate.id]
                );
                if (!update.changes) continue;
                return new statusObject(200, null, {
                    eventId,
                    eventTitle: event.title,
                    firstName: candidate.first_name,
                    email: candidate.email,
                    token,
                    expiresAt
                });
            }
            return new statusObject(200, null, null);
        });
    }

    static async expire_offer(db: DatabaseWrapper, entryId: number): Promise<statusObject> {
        return db.transaction(async trx => {
            const entry = await trx.get('SELECT event_id FROM event_waiting_list WHERE id = ?', [entryId]);
            if (!entry) return new statusObject(200, null, null);

            await trx.get('SELECT id FROM events WHERE id = ? FOR UPDATE', [entry.event_id]);
            const result = await trx.run(
                `UPDATE event_waiting_list
                 SET offer_token = NULL, offered_at = NULL, offer_expires_at = NULL, offer_expired_at = NOW()
                 WHERE id = ? AND offer_token IS NOT NULL AND offer_expires_at <= NOW()`,
                [entryId]
            );
            return new statusObject(200, null, result.changes ? Number(entry.event_id) : null);
        });
    }

    static async close_offers_if_full(db: DatabaseWrapper, eventId: number): Promise<void> {
        await db.transaction(async trx => {
            const event = await trx.get('SELECT id, max_attendees FROM events WHERE id = ? FOR UPDATE', [eventId]);
            if (!event || Number(event.max_attendees) <= 0) return;

            const activeCount = await trx.get(
                'SELECT COUNT(*) AS count FROM event_attendees WHERE event_id = ? AND is_attending = 1',
                [eventId]
            );
            if (Number(activeCount?.count || 0) < Number(event.max_attendees)) return;

            await trx.run(
                `UPDATE event_waiting_list
                 SET offer_token = NULL, offered_at = NULL, offer_expires_at = NULL, offer_expired_at = NOW()
                 WHERE event_id = ? AND offer_token IS NOT NULL`,
                [eventId]
            );
        });
    }

    static hash_offer_token(token: string): string {
        return createHash('sha256').update(token).digest('hex');
    }
}
