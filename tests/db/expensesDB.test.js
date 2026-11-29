import TestWorld from '../utils/TestWorld.js';
import ExpensesDB from '../../server/db/expensesDB.js';

describe('db/expensesDB', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
    });

    afterEach(async () => {
        await world.tearDown();
    });

    test('releases club-paid costs, reimbursements, and exclusions consistently', async () => {
        const eventId = await world.createEvent('Finance Event');
        await world.createUser('payer');
        await world.createUser('other');
        const payerId = world.data.users.payer;
        const otherId = world.data.users.other;
        await world.joinEvent('payer', 'Finance Event');
        await world.joinEvent('other', 'Finance Event');

        const clubExpense = await ExpensesDB.createExpense(world.db, {
            eventId,
            userId: null,
            amount: 10,
            description: 'Club supplies',
            receiptFileId: null
        });
        const memberExpense = await ExpensesDB.createExpense(world.db, {
            eventId,
            userId: payerId,
            amount: 6.01,
            description: 'Shared fuel',
            receiptFileId: null
        });

        expect(clubExpense.isError()).toBe(false);
        expect(memberExpense.isError()).toBe(false);
        expect((await ExpensesDB.getExpenses(world.db, eventId)).getData().find(expense => expense.user_id === null).payer_name).toBe('Club');
        await ExpensesDB.setExclusions(world.db, clubExpense.getData().id, [otherId]);

        const released = await ExpensesDB.releaseEventCosts(world.db, eventId);
        expect(released.isError()).toBe(false);

        const payerTransaction = await world.db.get(
            'SELECT amount FROM transactions WHERE user_id = ? AND event_id = ?',
            [payerId, eventId]
        );
        const otherTransaction = await world.db.get(
            'SELECT amount FROM transactions WHERE user_id = ? AND event_id = ?',
            [otherId, eventId]
        );
        expect(Number(payerTransaction.amount)).toBe(-7);
        expect(Number(otherTransaction.amount)).toBe(-3);

        const summary = (await ExpensesDB.getFinanceSummary(world.db, eventId)).getData();
        expect(summary.total_expenses).toBeCloseTo(16.01, 2);
        expect(summary.club_outflow).toBe(10);
        expect(summary.profit_loss).toBe(0);
        const payerBreakdown = summary.breakdown.find(row => row.user_id === payerId);
        expect(payerBreakdown.net).toBe(-7);
        expect(payerBreakdown.items).toEqual(expect.arrayContaining([
            expect.objectContaining({ description: 'Club supplies', charged: 10, reimbursed: 0 }),
            expect.objectContaining({ description: 'Shared fuel', charged: 3.01, reimbursed: 6.01 })
        ]));
    });

    test('includes completed, non-refunded upfront fees in event income', async () => {
        const eventId = await world.createEvent('Paid Event');
        const userId = await world.createUser('member');
        const transaction = await world.db.run(
            "INSERT INTO transactions (user_id, amount, description, status) VALUES (?, ?, ?, 'completed')",
            [userId, -12, 'Upfront event fee']
        );
        await world.db.run(
            'INSERT INTO event_attendees (event_id, user_id, payment_transaction_id) VALUES (?, ?, ?)',
            [eventId, userId, transaction.lastID]
        );
        await ExpensesDB.createExpense(world.db, {
            eventId,
            userId: null,
            amount: 5,
            description: 'Club-paid expense',
            receiptFileId: null
        });

        const summary = (await ExpensesDB.getFinanceSummary(world.db, eventId)).getData();
        expect(summary.total_income).toBe(12);
        expect(summary.total_expenses).toBe(5);
        expect(summary.club_outflow).toBe(5);
        expect(summary.profit_loss).toBe(12);
    });

    test('charges a per-person amount and calculates club profit after actual outlay', async () => {
        const eventId = await world.createEvent('Per-person Charge');
        const firstUserId = await world.createUser('first');
        const secondUserId = await world.createUser('second');
        await world.joinEvent('first', 'Per-person Charge');
        await world.joinEvent('second', 'Per-person Charge');

        await ExpensesDB.createExpense(world.db, {
            eventId,
            userId: null,
            amount: 3,
            shareType: 'per_person',
            clubPaidAmount: 4,
            description: 'Club fee',
            receiptFileId: null
        });

        const summary = (await ExpensesDB.getFinanceSummary(world.db, eventId)).getData();
        expect(summary.club_charge_income).toBe(6);
        expect(summary.club_outflow).toBe(4);
        expect(summary.profit_loss).toBe(2);
        expect(summary.expenses[0]).toMatchObject({
            amount: 3,
            share_type: 'per_person',
            charge_total: 6,
            club_paid_amount: 4
        });

        await ExpensesDB.releaseEventCosts(world.db, eventId);
        const transactions = await world.db.all(
            'SELECT user_id, amount FROM transactions WHERE event_id = ?',
            [eventId]
        );
        expect(transactions).toHaveLength(2);
        expect(transactions.every(transaction => Number(transaction.amount) === -3)).toBe(true);
        expect(transactions.map(transaction => Number(transaction.user_id)).sort()).toEqual([firstUserId, secondUserId].sort());
    });

    test('allows creating and editing expenses well before an event starts', async () => {
        const eventId = await world.createEvent('Early Expense', {
            start: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
        });
        const userId = await world.createUser('payer');

        const created = await ExpensesDB.createExpense(world.db, {
            eventId,
            userId,
            amount: 10,
            description: 'Early booking',
            receiptFileId: null
        });
        expect(created.isError()).toBe(false);

        const updated = await ExpensesDB.updateExpense(world.db, created.getData().id, {
            amount: 12,
            description: 'Updated early booking'
        }, userId);
        expect(updated.isError()).toBe(false);
    });
});
