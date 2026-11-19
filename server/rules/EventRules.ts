/**
 * EventRules.ts
 * 
 * Defines the core business logic for event interaction.
 */

import { statusObject } from '../misc/status.js';
import Globals from '../misc/globals.js';
import AttendanceDB from '../db/attendanceDB.js';
import TagsDB from '../db/tagsDB.js';
import RolesDB from '../db/rolesDB.js';
import TransactionsDB from '../db/transactionDB.js';
import UserDB from '../db/userDB.js';
import { DatabaseWrapper } from '../db/db.js';

export default class EventRules {
    /**
     * Determine if a user is authorized to view an event.
     */
    static async canViewEvent(db: DatabaseWrapper, event: any, user: any): Promise<boolean> {
        const userDiff = user ? user.difficulty_level : new Globals().getInt("Unauthorized_max_difficulty");
        
        if (event.difficulty_level > userDiff) return false;

        if (event.tags) {
            for (const tag of event.tags) {
                if (tag.min_difficulty && tag.min_difficulty > userDiff) return false;

                if (tag.view_policy === 'whitelist') {
                    if (!user) return false;
                    const whitelisted = await TagsDB.isWhitelisted(db, tag.id, user.id);
                    if (!whitelisted) return false;
                }
            }
        }

        return true;
    }

    /**
     * Determine if a user satisfies all requirements to join an event.
     */
    static async canJoinEvent(db: DatabaseWrapper, event: any, user: any): Promise<statusObject> {
        if (!user) return new statusObject(401, 'User not authenticated');

        if (!event.signup_required) {
            return new statusObject(400, 'Signup is not required for this event');
        }

        if (event.is_canceled) return new statusObject(400, 'Event is canceled');

        const now = new Date();
        if (now >= new Date(event.end)) return new statusObject(400, 'Event has ended');
        if (now >= new Date(event.start)) return new statusObject(400, 'Event has started');

        if (event.tags) {
            for (const tag of event.tags) {
                if (tag.join_policy === 'whitelist') {
                    const whitelisted = await TagsDB.isWhitelisted(db, tag.id, user.id);
                    if (!whitelisted) return new statusObject(403, `Restricted access (${tag.name})`);
                } else if (tag.join_policy === 'role') {
                    const hasRole = await RolesDB.hasRoleForTag(db, user.id, tag.id);
                    if (!hasRole) return new statusObject(403, `Role required for (${tag.name})`);
                }
            }
        }

        const currentCountRes = await AttendanceDB.get_event_attendance_count(db, event.id);
        if (currentCountRes.isError()) return currentCountRes;
        const currentCount = currentCountRes.getData();

        if (event.max_attendees > 0 && currentCount >= event.max_attendees) {
            return new statusObject(400, 'Event is full');
        }

        const requiresCoach = event.requires_coach === undefined || (event.requires_coach !== false && event.requires_coach !== 0);
        if (requiresCoach && !user.is_instructor) {
            const coachCount = await AttendanceDB.getCoachesAttendingCount(db, event.id);
            if (coachCount === 0) return new statusObject(403, 'No coach attending');
        }

        if (!user.filled_legal_info) return new statusObject(403, 'Legal info incomplete');

        const balanceRes = await TransactionsDB.get_balance(db, user.id);
        const balance = balanceRes.getData();
        const minMoney = new Globals().getFloat('MinMoney');
        
        // Account for payment plans (debt limits)
        let effectiveBalance = balance;
        if (user.debt_limit && (!user.debt_limit_expires_at || new Date(user.debt_limit_expires_at) > new Date())) {
            effectiveBalance += Number(user.debt_limit);
        }

        if (effectiveBalance < minMoney) {
            const allowFree = new Globals().getInt('AllowFreeSignupsInDebt') === 1;
            if (!(allowFree && Number(event.upfront_cost) === 0)) {
                return new statusObject(403, 'Outstanding debts');
            }
        }

        if (!user.is_member) {
            if (user.free_sessions <= 0) return new statusObject(403, 'No free sessions remaining');
        }

        const attendingRes = await AttendanceDB.is_user_attending_event(db, user.id, event.id);
        if (attendingRes.getData()) return new statusObject(400, 'Already attending');

        return new statusObject(200, 'Allowed');
    }

    /**
     * Check if a user is authorized to see an image based on its usage in events/tags.
     */
    static async canViewImage(db: DatabaseWrapper, imageId: number | string, user: any): Promise<boolean> {
        const events = await db.all(`
            SELECT DISTINCT e.* FROM events e
            LEFT JOIN event_tags et ON e.id = et.event_id
            LEFT JOIN tags t ON et.tag_id = t.id
            WHERE e.image_id = ? OR t.image_id = ?
        `, [imageId, imageId]);

        if (events.length === 0) return false;

        let userObj = user;
        if (user && user.id && user.difficulty_level === undefined) {
            const userRes = await UserDB.getElementsById(db, user.id, ['difficulty_level', 'id']);
            if (!userRes.isError()) userObj = userRes.getData();
        }

        for (const event of events) {
            event.tags = await TagsDB.getTagsForEvent(db, event.id);
            if (await this.canViewEvent(db, event, userObj)) return true;
        }

        return false;
    }
}
