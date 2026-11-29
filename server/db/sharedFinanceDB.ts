import { statusObject } from '../misc/status.js';
import Logger from '../misc/Logger.js';
import NotificationsAPI from '../api/NotificationsAPI.js';
import { NotificationType } from '../types/notifications.js';
import BaseDB from './BaseDB.js';
import { DatabaseWrapper } from './db.js';
import DebtRules from '../rules/DebtRules.js';

interface SharedFinanceInput {
    title: string;
    description?: string;
    amount: number;
    shareType: 'shared' | 'per_person';
    userIds: number[];
    createdBy: number;
}

export default class SharedFinanceDB extends BaseDB {
    static async create(db: DatabaseWrapper, input: SharedFinanceInput): Promise<statusObject> {
        const users = [...new Set(input.userIds)].sort((a, b) => a - b);
        if (users.length === 0) return new statusObject(400, 'Select at least one member.');

        const result = await db.transaction(async tx => {
            const placeholders = users.map(() => '?').join(', ');
            const found = await tx.all(`SELECT id FROM users WHERE id IN (${placeholders})`, users);
            if (found.length !== users.length) return new statusObject(400, 'One or more selected members could not be found.');

            const recordResult = await tx.run(
                'INSERT INTO shared_finance_records (title, description, amount, share_type, created_by) VALUES (?, ?, ?, ?, ?)',
                [input.title, input.description || null, input.amount, input.shareType, input.createdBy]
            );
            const financeRecordId = recordResult.lastID;
            const totalPence = Math.round(input.amount * 100);
            const baseShare = input.shareType === 'shared' ? Math.floor(totalPence / users.length) : totalPence;
            const remainder = input.shareType === 'shared' ? totalPence % users.length : 0;
            const memberShares: Array<{ userId: number; amount: number }> = [];

            for (const [index, userId] of users.entries()) {
                const shareAmount = (baseShare + (index < remainder ? 1 : 0)) / 100;
                const description = `Shared finance: ${input.title}`;
                const transactionResult = await tx.run(
                    'INSERT INTO transactions (user_id, amount, description, created_at, event_id, status) VALUES (?, ?, ?, ?, NULL, ?)',
                    [userId, -shareAmount, description, new Date().toISOString(), 'completed']
                );
                await tx.run(
                    'INSERT INTO shared_finance_members (finance_record_id, user_id, share_amount, transaction_id) VALUES (?, ?, ?, ?)',
                    [financeRecordId, userId, shareAmount, transactionResult.lastID]
                );
                await DebtRules.syncTimeout(tx, userId);
                memberShares.push({ userId, amount: shareAmount });
            }

            return new statusObject(201, 'Shared finance item created.', { id: financeRecordId, memberShares });
        });

        if (result.isError()) return result;
        const data = result.getData();
        if (!data) return new statusObject(500, 'Shared finance item was created without returning its details.');
        const { id, memberShares } = data;
        const description = `Shared finance: ${input.title}`;
        for (const { userId, amount } of memberShares) {
            NotificationsAPI.sendNotificationToUser(
                db,
                userId,
                `New Payment Added: ${description} - DUCC`,
                `A payment of £${amount.toFixed(2)} has been added to your account for ${description}.`,
                '/profile/balance',
                NotificationType.PAYMENTS,
                'payment_notification',
                { amount: amount.toFixed(2), description }
            ).catch(error => Logger.error('Failed to send shared finance notification', error));
        }

        return new statusObject(201, 'Shared finance item created.', { id });
    }

    static async getAll(db: DatabaseWrapper): Promise<statusObject> {
        try {
            const records = await db.all(`
                SELECT r.id, r.title, r.description, r.amount, r.share_type, r.created_at,
                       u.first_name AS created_by_first_name, u.last_name AS created_by_last_name,
                       COUNT(m.user_id) AS member_count,
                       GROUP_CONCAT(CONCAT(member.first_name, ' ', member.last_name) ORDER BY member.last_name, member.first_name SEPARATOR ', ') AS members
                FROM shared_finance_records r
                LEFT JOIN users u ON u.id = r.created_by
                LEFT JOIN shared_finance_members m ON m.finance_record_id = r.id
                LEFT JOIN users member ON member.id = m.user_id
                GROUP BY r.id
                ORDER BY r.created_at DESC, r.id DESC
            `);
            return new statusObject(200, null, records);
        } catch (error) {
            Logger.error('Database error in getAll shared finance records:', error);
            return new statusObject(500, 'Database error');
        }
    }
}
