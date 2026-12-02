/**
 * expensesDB.ts
 * 
 * This module handles database operations for event expenses and settlements.
 */

import { statusObject } from '../misc/status.js';
import TransactionsDB from './transactionDB.js';
import Logger from '../misc/Logger.js';
import BaseDB from './BaseDB.js';
import { DatabaseWrapper } from './db.js';

interface ExpenseData {
    eventId: number | string;
    userId: number | string | null;
    amount: number;
    shareType?: 'shared' | 'per_person';
    clubPaidAmount?: number | null;
    description: string;
    receiptFileId: number | string | null;
}

function splitAmount(amount: number, count: number): number[] {
    if (count === 0) return [];
    const cents = Math.round(amount * 100);
    const baseCents = Math.floor(cents / count);
    const remainderCents = cents % count;
    return Array.from({ length: count }, (_, index) => (baseCents + (index < remainderCents ? 1 : 0)) / 100);
}

export default class ExpensesDB extends BaseDB {
    static async getExpenseById(db: DatabaseWrapper, id: number | string): Promise<any | undefined> {
        return db.get('SELECT * FROM event_expenses WHERE id = ?', [id]);
    }

    /**
     * Create a new expense.
     */
    static async createExpense(db: DatabaseWrapper, { eventId, userId, amount, shareType = 'shared', clubPaidAmount, description, receiptFileId }: ExpenseData): Promise<statusObject> {
        return this.wrap(async () => {
            const event = await db.get('SELECT start, costs_released FROM events WHERE id = ?', [eventId]);
            if (!event) return new statusObject(404, 'Event not found.');
            if (event.costs_released) return new statusObject(403, 'Cannot add expenses to a finalized event.');

            const result = await db.run(
                'INSERT INTO event_expenses (event_id, user_id, amount, share_type, club_paid_amount, description, receipt_file_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [eventId, userId, amount, shareType, userId === null ? (clubPaidAmount ?? amount) : null, description, receiptFileId ?? null]
            );
            return new statusObject(201, 'Expense added.', { id: result.lastID });
        });
    }

    /**
     * Fetch expenses for an event.
     */
    static async getExpenses(db: DatabaseWrapper, eventId: number | string): Promise<statusObject> {
        return this.wrap(async () => {
            const rows = await db.all(`
                SELECT ee.*, u.first_name, u.last_name,
                    CASE WHEN ee.user_id IS NULL THEN 'Club' ELSE CONCAT(u.first_name, ' ', u.last_name) END AS payer_name
                FROM event_expenses ee
                LEFT JOIN users u ON ee.user_id = u.id
                WHERE ee.event_id = ?
            `, [eventId]);
            return new statusObject(200, null, rows);
        });
    }

    /**
     * Update an expense.
     */
    static async updateExpense(db: DatabaseWrapper, id: number | string, { amount, userId: payerUserId, shareType, clubPaidAmount, description, receiptFileId }: Partial<ExpenseData>, userId: number | string | null = null): Promise<statusObject> {
        return this.wrap(async () => {
            const event = await db.get(`
                SELECT e.costs_released
                FROM events e
                JOIN event_expenses ee ON e.id = ee.event_id
                WHERE ee.id = ?
            `, [id]);

            if (!event) return new statusObject(404, 'Expense/Event not found.');
            if (event.costs_released) return new statusObject(403, 'Cannot update expenses for a finalized event.');

            const updates: string[] = [];
            const params: any[] = [];
            if (amount !== undefined) {
                updates.push('amount = ?');
                params.push(amount);
            }
            if (payerUserId !== undefined) {
                updates.push('user_id = ?');
                params.push(payerUserId);
            }
            if (shareType !== undefined) {
                updates.push('share_type = ?');
                params.push(shareType);
            }
            if (clubPaidAmount !== undefined) {
                updates.push('club_paid_amount = ?');
                params.push(clubPaidAmount);
            }
            if (description !== undefined) {
                updates.push('description = ?');
                params.push(description);
            }
            if (receiptFileId !== undefined) {
                updates.push('receipt_file_id = ?');
                params.push(receiptFileId);
            }
            if (updates.length === 0) return new statusObject(400, 'No expense details provided.');
            let query = `UPDATE event_expenses SET ${updates.join(', ')} WHERE id = ?`;
            params.push(id);
            if (userId) {
                query += ' AND user_id = ?';
                params.push(userId);
            }
            const result = await db.run(query, params);
            if (result.changes === 0) return new statusObject(404, 'Expense not found or unauthorized.');
            return new statusObject(200, 'Expense updated.');
        });
    }

    /**
     * Delete an expense.
     */
    static async deleteExpense(db: DatabaseWrapper, id: number | string, userId: number | string | null = null): Promise<statusObject> {
        return this.wrap(async () => {
            const event = await db.get(`
                SELECT e.costs_released 
                FROM events e
                JOIN event_expenses ee ON e.id = ee.event_id
                WHERE ee.id = ?
            `, [id]);

            if (event && event.costs_released) return new statusObject(403, 'Cannot delete expenses from a finalized event.');

            let query = 'DELETE FROM event_expenses WHERE id = ?';
            const params: any[] = [id];
            if (userId) {
                query += ' AND user_id = ?';
                params.push(userId);
            }
            const result = await db.run(query, params);
            if (result.changes === 0) return new statusObject(404, 'Expense not found or unauthorized.');
            return new statusObject(200, 'Expense deleted.');
        });
    }

    /**
     * Set exclusions for an expense.
     */
    static async setExclusions(db: DatabaseWrapper, id: number | string, userIds: (number | string)[]): Promise<statusObject> {
        return db.transaction(async (tx) => {
            const event = await tx.get('SELECT costs_released FROM events e JOIN event_expenses ee ON e.id = ee.event_id WHERE ee.id = ?', [id]);
            
            if (event && event.costs_released) return new statusObject(403, 'Cannot update exclusions for a finalized event.');

            await tx.run('DELETE FROM expense_exclusions WHERE expense_id = ?', [id]);
            for (const userId of userIds) {
                await tx.run('INSERT INTO expense_exclusions (expense_id, user_id) VALUES (?, ?)', [id, userId]);
            }
            return new statusObject(200, 'Exclusions updated.');
        }).catch((error: any) => {
            Logger.error(error);
            return new statusObject(500, 'Database error');
        });
    }

    /**
     * Get exclusions for an expense.
     */
    static async getExclusions(db: DatabaseWrapper, id: number | string): Promise<statusObject> {
        return this.wrap(async () => {
            const rows = await db.all('SELECT user_id FROM expense_exclusions WHERE expense_id = ?', [id]);
            return new statusObject(200, null, rows.map(r => r.user_id));
        });
    }

    /**
     * Calculate and release costs for an event.
     */
    static async releaseEventCosts(db: DatabaseWrapper, eventId: number | string): Promise<statusObject> {
        return db.transaction(async (tx) => {
            const event = await tx.get('SELECT * FROM events WHERE id = ?', [eventId]);
            if (!event) return new statusObject(404, 'Event not found.');
            if (event.costs_released) return new statusObject(400, 'Costs already released.');

            const attendees = await tx.all('SELECT user_id FROM event_attendees WHERE event_id = ? AND is_attending = 1', [eventId]);
            const attendeeIds = attendees.map(a => a.user_id);
            if (attendeeIds.length === 0) return new statusObject(400, 'No attendees to charge.');

            const expenses = await tx.all('SELECT id, user_id, amount, share_type FROM event_expenses WHERE event_id = ?', [eventId]);
            // Batch fetch exclusions to avoid N+1
            const expenseExclusions = await tx.all(`
                SELECT expense_id, user_id FROM expense_exclusions 
                WHERE expense_id IN (SELECT id FROM event_expenses WHERE event_id = ?)
            `, [eventId]);

            const expenseExclusionMap: Record<number | string, any[]> = {};
            expenseExclusions.forEach(e => {
                if (!expenseExclusionMap[e.expense_id]) expenseExclusionMap[e.expense_id] = [];
                expenseExclusionMap[e.expense_id].push(e.user_id);
            });
            const userCostSheet: Record<number | string, number> = {};
            attendeeIds.forEach(id => userCostSheet[id] = 0);

            // Process Expenses
            for (const expense of expenses) {
                const exclusions = (expenseExclusionMap[expense.id] || []).map(Number);
                const eligibleAttendees = attendeeIds.filter(id => !exclusions.includes(id));
                
                if (eligibleAttendees.length > 0) {
                    const shares = expense.share_type === 'per_person'
                        ? eligibleAttendees.map(() => Number(expense.amount))
                        : splitAmount(Number(expense.amount), eligibleAttendees.length);
                    eligibleAttendees.forEach((id, index) => userCostSheet[id] += shares[index]);
                }

                if (expense.user_id !== null) {
                    const payerCredit = expense.share_type === 'per_person'
                        ? Number(expense.amount) * eligibleAttendees.length
                        : Number(expense.amount);
                    userCostSheet[expense.user_id] = (userCostSheet[expense.user_id] || 0) - payerCredit;
                }
            }

            for (const [userId, amount] of Object.entries(userCostSheet)) {
                const roundedAmount = Number(amount.toFixed(2));
                if (Math.abs(roundedAmount) > 0.001) {
                    await TransactionsDB._add_transaction_internal(tx, Number(userId), -roundedAmount, `Event Costs: ${event.title}`, Number(eventId));
                }
            }

            await tx.run('UPDATE events SET costs_released = 1, costs_released_at = CURRENT_TIMESTAMP WHERE id = ?', [eventId]);
            return new statusObject(200, 'Costs calculated and released.');
        }).catch((error: any) => {
            Logger.error('Database error during cost release:', error);
            return new statusObject(500, 'Database error during cost release');
        });
    }

    /**
     * Refund upfront fee for a specific user.
     */
    static async refundUpfrontFee(db: DatabaseWrapper, eventId: number | string, userId: number | string): Promise<statusObject> {
        return db.transaction(async (tx) => {
            const record = await tx.get('SELECT * FROM event_attendees WHERE event_id = ? AND user_id = ?', [eventId, userId]);
            if (!record) return new statusObject(404, 'Attendance record not found.');
            if (record.upfront_refunded) return new statusObject(400, 'Fee already refunded.');
            if (!record.payment_transaction_id) return new statusObject(400, 'No payment found.');

            const transaction = await tx.get('SELECT amount FROM transactions WHERE id = ?', [record.payment_transaction_id]);
            if (!transaction) return new statusObject(404, 'Payment transaction not found.');

            const event = await tx.get('SELECT title FROM events WHERE id = ?', [eventId]);
            const refundAmount = Math.abs(transaction.amount);

            await (TransactionsDB as any)._add_transaction_internal(tx, userId, refundAmount, `Upfront Fee Refund: ${event.title}`, eventId);
            await tx.run('UPDATE event_attendees SET upfront_refunded = 1 WHERE event_id = ? AND user_id = ?', [eventId, userId]);

            return new statusObject(200, 'Upfront fee refunded.');
        }).catch((error: any) => {
            Logger.error(error);
            return new statusObject(500, 'Database error');
        });
    }

    /**
     * Calculate projected financial summary for an event.
     */
    static async getFinanceSummary(db: DatabaseWrapper, eventId: number | string): Promise<statusObject> {
        return this.wrap(async () => {
            const event = await db.get('SELECT * FROM events WHERE id = ?', [eventId]);
            if (!event) return new statusObject(404, 'Event not found.');

            const income = await db.get(`
                SELECT COALESCE(SUM(ABS(t.amount)), 0) AS total
                FROM event_attendees ea
                JOIN transactions t ON t.id = ea.payment_transaction_id
                WHERE ea.event_id = ? AND ea.upfront_refunded = 0 AND t.status = 'completed'
            `, [eventId]);

            const attendees = await db.all(`
                SELECT u.id, u.first_name, u.last_name 
                FROM users u 
                JOIN event_attendees ea ON u.id = ea.user_id 
                WHERE ea.event_id = ? AND ea.is_attending = 1
            `, [eventId]);
            
            const attendeeIds = attendees.map(a => a.id);
            const expenses = await db.all(`
                SELECT ee.*, u.first_name, u.last_name,
                    CASE WHEN ee.user_id IS NULL THEN 'Club' ELSE CONCAT(u.first_name, ' ', u.last_name) END AS payer_name
                FROM event_expenses ee
                LEFT JOIN users u ON ee.user_id = u.id
                WHERE ee.event_id = ?
            `, [eventId]);
            
            // Batch fetch exclusions
            const expenseExclusions = await db.all(`
                SELECT expense_id, user_id FROM expense_exclusions 
                WHERE expense_id IN (SELECT id FROM event_expenses WHERE event_id = ?)
            `, [eventId]);
            const expenseExclusionMap: Record<number | string, any[]> = {};
            expenseExclusions.forEach(e => {
                if (!expenseExclusionMap[e.expense_id]) expenseExclusionMap[e.expense_id] = [];
                expenseExclusionMap[e.expense_id].push(e.user_id);
            });
            const breakdown: Record<number | string, any> = {};
            attendees.forEach(a => {
                breakdown[a.id] = {
                    user_id: a.id,
                    name: `${a.first_name} ${a.last_name}`,
                    spent: 0,
                    shared_cost_share: 0,
                    net: 0,
                    items: []
                };
            });

            const expenseDetails: any[] = [];
            // Process Expenses
            for (const expense of expenses) {
                const exclusions = (expenseExclusionMap[expense.id] || []).map(Number);
                const eligibleAttendees = attendeeIds.filter(id => !exclusions.includes(id));
                const shares = expense.share_type === 'per_person'
                    ? eligibleAttendees.map(() => Number(expense.amount))
                    : splitAmount(Number(expense.amount), eligibleAttendees.length);
                const totalShare = shares.reduce((sum, share) => sum + share, 0);
                const chargeTotal = totalShare;
                const clubPaidAmount = expense.user_id === null
                    ? Number(expense.club_paid_amount ?? expense.amount)
                    : 0;
                const actualCost = expense.user_id === null
                    ? clubPaidAmount
                    : expense.share_type === 'per_person'
                        ? Number(expense.amount) * eligibleAttendees.length
                        : Number(expense.amount);
                
                expenseDetails.push({
                    id: expense.id,
                    description: expense.description,
                    amount: Number(expense.amount),
                    share_type: expense.share_type || 'shared',
                    charge_total: chargeTotal,
                    club_paid_amount: expense.user_id === null ? clubPaidAmount : null,
                    actual_cost: actualCost,
                    payer_name: expense.payer_name,
                    payer_id: expense.user_id,
                    eligible_count: eligibleAttendees.length,
                    share: eligibleAttendees.length > 0 ? totalShare / eligibleAttendees.length : 0,
                    excluded_ids: exclusions
                });

                eligibleAttendees.forEach((id, index) => {
                    if (!breakdown[id]) return;
                    breakdown[id].shared_cost_share += shares[index];
                    breakdown[id].items.push({
                        id: expense.id,
                        type: 'Expense',
                        description: expense.description,
                        charged: shares[index],
                        reimbursed: 0,
                        receipt_file_id: expense.receipt_file_id
                    });
                });

                if (expense.user_id !== null && breakdown[expense.user_id]) {
                    const payer = breakdown[expense.user_id];
                    const payerCredit = expense.share_type === 'per_person'
                        ? Number(expense.amount) * eligibleAttendees.length
                        : Number(expense.amount);
                    payer.spent += payerCredit;
                    const item = payer.items.find((detail: any) => detail.type === 'Expense' && detail.id === expense.id);
                    if (item) {
                        item.reimbursed += payerCredit;
                    } else {
                        payer.items.push({
                            id: expense.id,
                            type: 'Expense',
                            description: expense.description,
                            charged: 0,
                            reimbursed: payerCredit,
                            receipt_file_id: expense.receipt_file_id
                        });
                    }
                }
            }

            Object.values(breakdown).forEach(row => {
                row.net = row.spent - row.shared_cost_share;
            });

            const clubChargeIncome = expenseDetails
                .filter(expense => expense.payer_id === null)
                .reduce((total, expense) => total + Number(expense.charge_total), 0);
            const clubOutflow = expenseDetails
                .filter(expense => expense.payer_id === null)
                .reduce((total, expense) => total + Number(expense.club_paid_amount), 0);
            const clubIncome = Number(income?.total || 0) + clubChargeIncome;
            return new statusObject(200, null, {
                breakdown: Object.values(breakdown),
                expenses: expenseDetails,
                total_income: Number(income?.total || 0),
                club_charge_income: clubChargeIncome,
                club_income: clubIncome,
                total_expenses: expenseDetails.reduce((total, expense) => total + Number(expense.actual_cost), 0),
                club_outflow: clubOutflow,
                profit_loss: clubIncome - clubOutflow,
                is_released: !!event.costs_released,
                released_at: event.costs_released_at
            });
        });
    }

    /**
     * Return the released settlement details visible to one attendee.
     */
    static async getMemberFinanceSummary(db: DatabaseWrapper, eventId: number | string, userId: number): Promise<statusObject> {
        const status = await this.getFinanceSummary(db, eventId);
        if (status.isError()) return status;

        const summary = status.getData();
        const member = summary.breakdown.find((row: any) => Number(row.user_id) === Number(userId));
        if (!member) return new statusObject(404, 'No settlement details found for this member.');

        return new statusObject(200, null, {
            ...summary,
            breakdown: [member],
            expenses: [],
        });
    }

    /**
     * Remove an attendee from an event (Admin action).
     */
    static async removeAttendee(db: DatabaseWrapper, eventId: number | string, userId: number | string): Promise<statusObject> {
        return this.wrap(async () => {
            const event = await db.get('SELECT costs_released FROM events WHERE id = ?', [eventId]);
            if (!event) return new statusObject(404, 'Event not found.');
            if (event.costs_released) return new statusObject(400, 'Cannot remove attendees after costs are released.');

            const record = await db.get('SELECT * FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1', [eventId, userId]);
            if (!record) return new statusObject(404, 'User is not an active attendee.');

            await db.run(
                'UPDATE event_attendees SET is_attending = 0, left_at = CURRENT_TIMESTAMP WHERE event_id = ? AND user_id = ?',
                [eventId, userId]
            );

            return new statusObject(200, 'Attendee removed from event.');
        });
    }

    /**
     * Manually add an attendee to an event (Admin action).
     */
    static async addAttendee(db: DatabaseWrapper, eventId: number | string, userId: number | string): Promise<statusObject> {
        return this.wrap(async () => {
            const event = await db.get('SELECT costs_released FROM events WHERE id = ?', [eventId]);
            if (!event) return new statusObject(404, 'Event not found.');
            if (event.costs_released) return new statusObject(400, 'Cannot add attendees after costs are released.');

            const existing = await db.get('SELECT 1 FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1', [eventId, userId]);
            if (existing) return new statusObject(400, 'User is already attending this event.');

            const record = await db.get('SELECT 1 FROM event_attendees WHERE event_id = ? AND user_id = ?', [eventId, userId]);
            if (record) {
                await db.run(
                    'UPDATE event_attendees SET is_attending = 1, joined_at = CURRENT_TIMESTAMP, left_at = NULL WHERE event_id = ? AND user_id = ?',
                    [eventId, userId]
                );
            } else {
                await db.run(
                    'INSERT INTO event_attendees (event_id, user_id, joined_at, is_attending) VALUES (?, ?, CURRENT_TIMESTAMP, 1)',
                    [eventId, userId]
                );
            }

            return new statusObject(201, 'Attendee added to event.');
        });
    }
}
