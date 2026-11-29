/**
 * attendanceDB.ts
 * 
 * This module handles database operations related to event attendance.
 */

import { statusObject } from '../misc/status.js';
import TransactionsDB from './transactionDB.js';
import EventsDB from './eventsDB.js';
import Logger from '../misc/Logger.js';
import { DatabaseWrapper } from './db.js';

export default class AttendanceDB {
    /**
     * Check if a specific user is currently marked as attending an event.
     */
    static async is_user_attending_event(db: DatabaseWrapper, userId: number, eventId: number): Promise<statusObject> {
        const isAttending = await db.get(
            'SELECT 1 FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1',
            [eventId, userId]
        );

        return new statusObject(200, null, !!isAttending);
    }

    /**
     * Register a user for an event.
     */
    static async attend_event(db: DatabaseWrapper, userId: number, eventId: number, transactionId: number | null = null): Promise<statusObject> {
        const isAttending = await this.is_user_attending_event(db, userId, eventId);
        if (isAttending.isError()) return isAttending;
        if (isAttending.data) return new statusObject(409, 'User already attending');

        await db.run(
            'INSERT INTO event_attendees (event_id, user_id, joined_at, payment_transaction_id) VALUES (?, ?, ?, ?)',
            [eventId, userId, new Date().toISOString(), transactionId]
        );

        return new statusObject(201, 'Joined successfully');
    }

    /**
     * Mark a user as no longer attending an event.
     */
    static async leave_event(db: DatabaseWrapper, userId: number, eventId: number): Promise<statusObject> {
        const isAttending = await this.is_user_attending_event(db, userId, eventId);
        if (isAttending.isError()) return isAttending;
        if (!isAttending.data) return new statusObject(409, 'User not attending');

        await db.run(
            'UPDATE event_attendees SET is_attending = 0, left_at = ? WHERE event_id = ? AND user_id = ?',
            [new Date().toISOString(), eventId, userId]
        );

        return new statusObject(200, 'Left successfully');
    }

    /**
     * Fetch the full attendance history for an event, including users who have left.
     * Uses a Window Function to identify the most recent record for each user.
     */
    static async get_all_event_attendees_history(db: DatabaseWrapper, eventId: number): Promise<statusObject> {
        try {
            // We use a Common Table Expression (CTE) and ROW_NUMBER() to get the current/latest status for each user
            const sql = `
                WITH LatestAttendance AS (
                    SELECT 
                        u.id, u.first_name, u.last_name, u.email, u.is_instructor,
                        u.has_dietary_info, u.dietary_info_details,
                        u.profile_picture_color, u.profile_picture_font, u.profile_picture_initials,
                        (SELECT CONCAT("/api/files/", f.id, "/download", CHAR(63 USING utf8mb4), "view=true") FROM files f WHERE f.id = u.profile_picture_id) as profile_picture_path,
                        ea.is_attending, ea.joined_at, ea.left_at, 
                        ea.payment_transaction_id, ea.upfront_refunded,
                        ROW_NUMBER() OVER (PARTITION BY u.id ORDER BY ea.joined_at DESC, ea.id DESC) as rn
                    FROM users u
                    JOIN event_attendees ea ON u.id = ea.user_id
                    WHERE ea.event_id = ?
                )
                SELECT * FROM LatestAttendance 
                WHERE rn = 1
                ORDER BY is_attending DESC, last_name ASC, first_name ASC
            `;

            const rows = await db.all(sql, [eventId]);
            return new statusObject(200, null, rows);
        } catch (error) {
            Logger.error('Database error in get_all_event_attendees_history:', error);
            return new statusObject(500, 'Database error');
        }
    }

    /**
     * Fetch a list of all users currently attending an event.
     */
    static async get_users_attending_event(db: DatabaseWrapper, eventId: number): Promise<statusObject> {
        const sql = `
            SELECT u.id, u.first_name, u.last_name, u.email, u.is_instructor,
                   u.profile_picture_color, u.profile_picture_font, u.profile_picture_initials,
                   (SELECT CONCAT("/api/files/", f.id, "/download", CHAR(63 USING utf8mb4), "view=true") FROM files f WHERE f.id = u.profile_picture_id) as profile_picture_path
            FROM users u
            JOIN event_attendees ea ON u.id = ea.user_id
            WHERE ea.event_id = ? AND ea.is_attending = 1
            ORDER BY u.last_name ASC, u.first_name ASC
        `;
        const attendees = await db.all(sql, [eventId]);
        return new statusObject(200, null, attendees);
    }

    static async get_admin_event_attendees(db: DatabaseWrapper, eventId: number): Promise<statusObject> {
        try {
            const rows = await db.all(`
                WITH LatestAttendance AS (
                    SELECT
                        u.id, u.first_name, u.last_name, u.is_instructor,
                        u.has_medical_conditions, u.medical_conditions_details,
                        u.takes_medication, u.medication_details,
                        u.has_dietary_info, u.dietary_info_details,
                        ea.is_attending, ea.joined_at, ea.left_at, ea.payment_transaction_id,
                        ROW_NUMBER() OVER (PARTITION BY u.id ORDER BY ea.joined_at DESC, ea.id DESC) AS rn
                    FROM users u
                    JOIN event_attendees ea ON ea.user_id = u.id
                    WHERE ea.event_id = ?
                )
                SELECT * FROM LatestAttendance
                WHERE rn = 1
                ORDER BY is_attending DESC, last_name ASC, first_name ASC
            `, [eventId]);
            return new statusObject(200, null, rows);
        } catch (error) {
            Logger.error('Database error in get_admin_event_attendees:', error);
            return new statusObject(500, 'Database error');
        }
    }

    static async get_available_admin_attendees(db: DatabaseWrapper, eventId: number): Promise<statusObject> {
        try {
            const rows = await db.all(`
                SELECT u.id, u.first_name, u.last_name, u.is_instructor
                FROM users u
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM event_attendees ea
                    WHERE ea.event_id = ? AND ea.user_id = u.id AND ea.is_attending = 1
                )
                ORDER BY u.last_name ASC, u.first_name ASC
                LIMIT 1000
            `, [eventId]);
            return new statusObject(200, null, rows);
        } catch (error) {
            Logger.error('Database error in get_available_admin_attendees:', error);
            return new statusObject(500, 'Database error');
        }
    }

    static async admin_add_attendee(db: DatabaseWrapper, eventId: number, userId: number): Promise<statusObject> {
        try {
            return await db.transaction(async tx => {
                const event = await tx.get('SELECT costs_released FROM events WHERE id = ?', [eventId]);
                if (!event) return new statusObject(404, 'Event not found.');
                if (event.costs_released) return new statusObject(400, 'Cannot add attendees after costs are released.');

                const user = await tx.get('SELECT id FROM users WHERE id = ?', [userId]);
                if (!user) return new statusObject(404, 'Member not found.');

                const record = await tx.get(
                    'SELECT id FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1 ORDER BY id DESC LIMIT 1 FOR UPDATE',
                    [eventId, userId]
                );
                if (record) return new statusObject(400, 'Member is already attending this event.');

                await tx.run('INSERT INTO event_attendees (event_id, user_id, is_attending) VALUES (?, ?, 1)', [eventId, userId]);
                return new statusObject(200, 'Member added to the attendee list.');
            });
        } catch (error) {
            Logger.error('Database error in admin_add_attendee:', error);
            return new statusObject(500, 'Database error');
        }
    }

    static async admin_remove_attendee(db: DatabaseWrapper, eventId: number, userId: number): Promise<statusObject> {
        try {
            return await db.transaction(async tx => {
                const event = await tx.get('SELECT costs_released FROM events WHERE id = ?', [eventId]);
                if (!event) return new statusObject(404, 'Event not found.');
                if (event.costs_released) return new statusObject(400, 'Cannot remove attendees after costs are released.');

                const record = await tx.get(
                    'SELECT id FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1 ORDER BY id DESC LIMIT 1 FOR UPDATE',
                    [eventId, userId]
                );
                if (!record) return new statusObject(404, 'Member is not attending this event.');

                await tx.run('UPDATE event_attendees SET is_attending = 0, left_at = CURRENT_TIMESTAMP WHERE id = ?', [record.id]);
                return new statusObject(200, 'Member removed from the attendee list.');
            });
        } catch (error) {
            Logger.error('Database error in admin_remove_attendee:', error);
            return new statusObject(500, 'Database error');
        }
    }

    /**
     * Get the total count of active attendees for an event.
     */
    static async get_event_attendance_count(db: DatabaseWrapper, eventId: number): Promise<statusObject> {
        const sql = 'SELECT COUNT(*) AS count FROM event_attendees WHERE event_id = ? AND is_attending = 1';
        const result = await db.get(sql, [eventId]);
        return new statusObject(200, null, result?.count || 0);
    }

    /**
     * Find a refundable transaction for an event spot.
     */
    static async get_event_refund_id(db: DatabaseWrapper, userId: number, eventId: number): Promise<statusObject> {
        // Prioritize the user's own record, then fallback to any other record available for refund
        const sql = `
            SELECT payment_transaction_id, user_id 
            FROM event_attendees 
            WHERE event_id = ? 
              AND is_attending = 0 
              AND payment_transaction_id IS NOT NULL 
            ORDER BY (user_id = ?) DESC, left_at ASC 
            LIMIT 1
        `;
        const refundRecord = await db.get(sql, [eventId, userId]);
        if (refundRecord) return new statusObject(200, null, refundRecord);

        return new statusObject(404, 'No refundable transaction found');
    }

    /**
     * Process a refund for a user who left an event.
     */
    static async refundEvent(db: DatabaseWrapper, eventId: number, user_id: number): Promise<statusObject> {
        const eventRes = await EventsDB.getEventByIdAdmin(db, eventId);
        if (eventRes.isError()) return eventRes;
        const event = eventRes.getData();

        await TransactionsDB.add_transaction(db, user_id, event.upfront_cost, `Refund for ${event.title}`);

        await db.run(
            `UPDATE event_attendees SET payment_transaction_id = NULL 
             WHERE event_id = ? AND user_id = ? AND is_attending = 0 AND payment_transaction_id IS NOT NULL`,
            [eventId, user_id]
        );

        return new statusObject(200, 'Refund processed');
    }

    /**
     * Check if a user has a linked payment transaction for a specific event.
     */
    static async isUserPayingForEvent(db: DatabaseWrapper, userId: number, eventId: number): Promise<statusObject> {
        const paying = await db.get(
            `SELECT payment_transaction_id FROM event_attendees 
             WHERE event_id = ? AND user_id = ? AND payment_transaction_id IS NOT NULL`,
            [eventId, userId]
        );
        return new statusObject(200, null, !!paying);
    }

    /**
     * Count how many instructors are currently attending an event.
     */
    static async getCoachesAttendingCount(db: DatabaseWrapper, eventId: number): Promise<number> {
        const result = await db.get(
            `SELECT COUNT(*) as count FROM event_attendees ea JOIN users u ON ea.user_id = u.id
             WHERE ea.event_id = ? AND ea.is_attending = 1 AND u.is_instructor = 1`, [eventId]
        );
        return result ? result.count : 0;
    }

    /**
     * Mark all attendees as having left an event.
     */
    static async removeAllAttendees(db: DatabaseWrapper, eventId: number): Promise<void> {
        await db.run(`UPDATE event_attendees SET is_attending = 0, left_at = ? WHERE event_id = ? AND is_attending = 1`, [new Date().toISOString(), eventId]);
    }
}
