import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import TestWorld from '../../utils/TestWorld.js';
import AdminStatsAPI from '../../../server/api/admin/AdminStatsAPI.js';
import AdminTransactionsAPI from '../../../server/api/admin/AdminTransactionsAPI.js';
import { ensureSchema } from '../../../server/db/init/tables.js';

describe('api/admin/AdminStatsAPI', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
        
        new AdminStatsAPI(world.app, world.db).registerRoutes();
        new AdminTransactionsAPI(world.app, world.db).registerRoutes();
        await world.app.ready();

        // Setup initial data for stats
        await world.createRole('Admin', ['user.manage', 'event.manage.all', 'transaction.manage']);
        await world.createUser('admin', {}, ['Admin']);
        await world.createUser('user', {}, []);
        
        await world.createEvent('Past Event', { start: '2023-01-01 12:00:00', end: '2023-01-01 14:00:00', upfront_cost: 10 });
        await world.createEvent('Future Event', { start: '2026-01-01 12:00:00', end: '2026-01-01 14:00:00' });
        
        await world.addTransaction('user', -10, 'Trip Payment', 1);
        await world.addTransaction('user', 50, 'Top Up');
        
        await world.joinEvent('user', 'Past Event');
    });

    afterEach(async () => {
        await world.tearDown();
    });

    it('GET /api/admin/stats/summary - Returns summary metrics', async () => {
        const res = await world.as('admin').get('/api/admin/stats/summary');
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body).toHaveProperty('members');
        expect(body).toHaveProperty('club_balance');
        expect(body.club_balance).toBe(40); // 50 - 10
    });

    it('GET /api/admin/stats/finance - Returns finance data', async () => {
        const eventId = world.data.events['Past Event'];
        const userId = world.data.users.user;
        const fee = await world.db.run(
            "INSERT INTO transactions (user_id, amount, description, status) VALUES (?, ?, ?, 'completed')",
            [userId, -10, 'Upfront event fee']
        );
        await world.db.run(
            'UPDATE event_attendees SET payment_transaction_id = ? WHERE event_id = ? AND user_id = ?',
            [fee.lastID, eventId, userId]
        );
        await world.db.run(
            'INSERT INTO event_expenses (event_id, user_id, amount, description) VALUES (?, NULL, ?, ?)',
            [eventId, 5, 'Food']
        );
        await world.db.run(
            'INSERT INTO event_expenses (event_id, user_id, amount, description) VALUES (?, ?, ?, ?)',
            [eventId, userId, 9, 'Food reimbursement']
        );
        const sharedRecord = await world.db.run(
            "INSERT INTO shared_finance_records (title, description, amount, share_type, created_by) VALUES ('Dry bags', '', 4, 'shared', ?)",
            [world.data.users.admin]
        );
        const sharedCharge = await world.db.run(
            "INSERT INTO transactions (user_id, amount, description, status) VALUES (?, -4, 'Shared finance: Dry bags', 'completed')",
            [userId]
        );
        await world.db.run(
            'INSERT INTO shared_finance_members (finance_record_id, user_id, share_amount, transaction_id) VALUES (?, ?, 4, ?)',
            [sharedRecord.lastID, userId, sharedCharge.lastID]
        );

        const res = await world.as('admin').get('/api/admin/stats/finance');
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body).toHaveProperty('monthly');
        expect(body).toHaveProperty('categories');
        expect(Array.isArray(body.monthly)).toBe(true);
        const currentMonth = new Date().toISOString().slice(0, 7);
        expect(body.monthly.find(month => month.month === currentMonth)).toMatchObject({
            income: 19,
            expense: 9
        });
        const foodCategory = body.categories.find(category => category.category === 'Food');
        expect(Number(foodCategory?.total)).toBe(5);
        const otherCategory = body.categories.find(category => category.category === 'Other');
        expect(Number(otherCategory?.total)).toBe(4);
    });

    it('recreates missing shared-finance tables before finance endpoints query them', async () => {
        await world.db.run('DROP TABLE shared_finance_members');
        await world.db.run('DROP TABLE shared_finance_records');

        await ensureSchema(world.db);

        const statsResponse = await world.as('admin').get('/api/admin/stats/finance');
        expect(statsResponse.statusCode).toBe(200);
        const sharedFinanceResponse = await world.as('admin').get('/api/admin/finance/shared');
        expect(sharedFinanceResponse.statusCode).toBe(200);
        expect(JSON.parse(sharedFinanceResponse.body).data).toEqual([]);
    });

    it('GET /api/admin/stats/attendance - Returns attendance data', async () => {
        const res = await world.as('admin').get('/api/admin/stats/attendance');
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body).toHaveProperty('monthly');
        expect(body).toHaveProperty('types');
    });

    it('GET /api/admin/stats/user/:id - Returns user stats', async () => {
        const userId = world.data.users['user'];
        const res = await world.as('admin').get(`/api/admin/stats/user/${userId}`);
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body).toHaveProperty('finance');
        expect(body.finance.total_spent).toBe(10);
        expect(body.finance.avg_cost_per_event).toBe(10);
        expect(body.attendance.total_events).toBe(1);
        expect(body.attendance.attendance_rate).toBe(100);
        expect(body.attendance.late_unsigns).toBe(0);
    });

    it('GET /api/admin/stats/summary - Forbidden for standard user', async () => {
        const res = await world.as('user').get('/api/admin/stats/summary');
        expect(res.statusCode).toBe(403);
    });
});
