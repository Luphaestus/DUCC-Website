import { DatabaseWrapper } from './db.js';

export default class AdminEventsDB {
    static async getWaitlistCandidates(db: DatabaseWrapper, eventId: number): Promise<any[]> {
        return db.all(`
            SELECT u.id, u.first_name, u.last_name, u.is_instructor
            FROM users u
            WHERE NOT EXISTS (
                SELECT 1 FROM event_attendees ea
                WHERE ea.event_id = ? AND ea.user_id = u.id AND ea.is_attending = 1
            )
            AND NOT EXISTS (
                SELECT 1 FROM event_waiting_list wl
                WHERE wl.event_id = ? AND wl.user_id = u.id
            )
            ORDER BY u.last_name ASC, u.first_name ASC
            LIMIT 1000
        `, [eventId, eventId]);
    }

    static async getEventTitle(db: DatabaseWrapper, eventId: number): Promise<{ title: string } | undefined> {
        return db.get('SELECT title FROM events WHERE id = ?', [eventId]);
    }

    static async getAnnouncementRecipients(db: DatabaseWrapper, eventId: number): Promise<Array<{ email: string }>> {
        return db.all(`
            SELECT u.email
            FROM users u
            JOIN event_attendees ea ON ea.user_id = u.id
            WHERE ea.event_id = ? AND ea.is_attending = 1
              AND u.email IS NOT NULL AND u.is_verified = 1
        `, [eventId]);
    }

    static async getAttendeesForExport(db: DatabaseWrapper, eventId: number): Promise<any[]> {
        return db.all(`
            SELECT u.first_name, u.last_name, u.email, ea.is_attending, ea.joined_at
            FROM users u
            JOIN event_attendees ea ON u.id = ea.user_id
            WHERE ea.event_id = ?
            ORDER BY u.last_name, u.first_name
        `, [eventId]);
    }

    static async getEventsForWeek(db: DatabaseWrapper, start: Date, end: Date): Promise<any[]> {
        return db.all(`
            SELECT * FROM events e
            WHERE e.start BETWEEN ? AND ? AND e.is_canceled = 0
              AND NOT EXISTS (
                  SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id
              )
        `, [start, end]);
    }

    static async getEventTagIds(db: DatabaseWrapper, eventId: number): Promise<number[]> {
        const rows = await db.all('SELECT tag_id FROM event_tags WHERE event_id = ?', [eventId]);
        return rows.map(row => row.tag_id);
    }

    static async getPendingEvents(db: DatabaseWrapper): Promise<any[]> {
        return db.all("SELECT * FROM events WHERE status = 'pending' AND start >= NOW() ORDER BY start ASC");
    }

    static async publishPendingEvents(db: DatabaseWrapper): Promise<number> {
        const result = await db.run("UPDATE events SET status = 'confirmed' WHERE status = 'pending' AND start >= NOW()");
        return result.changes;
    }

    static async getMemberEmails(db: DatabaseWrapper): Promise<Array<{ email: string }>> {
        return db.all('SELECT email FROM users WHERE is_member = 1 AND email IS NOT NULL');
    }
}
