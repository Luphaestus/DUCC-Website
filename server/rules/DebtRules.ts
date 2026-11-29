import Globals from '../misc/globals.js';
import { DatabaseWrapper } from '../db/db.js';

export interface DebtTimeoutStatus {
    overLimit: boolean;
    restricted: boolean;
    startedAt: string | null;
    deadline: string | null;
    daysRemaining: number | null;
}

export default class DebtRules {
    static async syncTimeout(db: DatabaseWrapper, userId: number, balanceDelta = 0): Promise<DebtTimeoutStatus> {
        const user = await db.get(
            'SELECT debt_limit, debt_limit_expires_at, debt_timeout_started_at FROM users WHERE id = ?',
            [userId]
        );
        if (!user) throw new Error('Cannot determine debt status for a missing user.');

        const balance = Number((await db.get(
            "SELECT COALESCE(SUM(amount), 0) AS balance FROM transactions WHERE user_id = ? AND status = 'completed'",
            [userId]
        ))?.balance || 0);
        const now = new Date();
        const debtLimitActive = Number(user.debt_limit) > 0
            && (!user.debt_limit_expires_at || new Date(user.debt_limit_expires_at) > now);
        const effectiveBalance = balance + balanceDelta + (debtLimitActive ? Number(user.debt_limit) : 0);
        const overLimit = effectiveBalance < new Globals().getFloat('MinMoney');
        let startedAt: string | null = user.debt_timeout_started_at || null;

        if (overLimit && !startedAt) {
            await db.run(
                'UPDATE users SET debt_timeout_started_at = CURRENT_TIMESTAMP WHERE id = ? AND debt_timeout_started_at IS NULL',
                [userId]
            );
            const refreshed = await db.get('SELECT debt_timeout_started_at FROM users WHERE id = ?', [userId]);
            startedAt = refreshed?.debt_timeout_started_at || null;
        } else if (!overLimit && startedAt) {
            await db.run('UPDATE users SET debt_timeout_started_at = NULL WHERE id = ?', [userId]);
            startedAt = null;
        }

        if (!overLimit || !startedAt) {
            return { overLimit, restricted: false, startedAt, deadline: null, daysRemaining: null };
        }

        const timeoutDays = Math.max(0, new Globals().getInt('DebtTimeoutDays'));
        const startDate = new Date(startedAt);
        if (!Number.isFinite(startDate.getTime())) {
            throw new Error('Invalid debt timeout start date stored for user.');
        }
        const deadlineDate = new Date(startDate.getTime() + timeoutDays * 24 * 60 * 60 * 1000);
        const millisecondsRemaining = deadlineDate.getTime() - now.getTime();
        return {
            overLimit: true,
            restricted: millisecondsRemaining <= 0,
            startedAt,
            deadline: deadlineDate.toISOString(),
            daysRemaining: Math.max(0, Math.ceil(millisecondsRemaining / (24 * 60 * 60 * 1000)))
        };
    }
}
