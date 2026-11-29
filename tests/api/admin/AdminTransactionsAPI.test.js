/**
 * AdminTransactionsAPI.test.js
 * 
 * Admin Transaction Management API tests.
 */

import TestWorld from '../../utils/TestWorld.js';
import AdminTransactionsAPI from '../../../server/api/admin/AdminTransactionsAPI.js';

describe('api/admin/AdminTransactionsAPI', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
        
        await world.createRole('Admin', ['transaction.read', 'transaction.manage', 'transaction.write']);
        await world.createUser('admin', {}, ['Admin']);
        await world.createUser('user', {});

        new AdminTransactionsAPI(world.app, world.db).registerRoutes();
        await world.app.ready();
    });

    afterEach(async () => {
        await world.tearDown();
    });

    describe('Administrative Transaction Workflow', () => {
        /** Full CRUD cycle for user transactions. */
        test('Full CRUD cycle for user transactions', async () => {
            const userId = world.data.users['user'];

            // Create a transaction
            const res1 = await world.as('admin').post(`/api/admin/user/${userId}/transaction`, {
                amount: 50, description: 'Initial adjustment'
            });
            expect(res1.statusCode).toBe(201);
            const standaloneTransaction = await world.db.get(
                'SELECT event_id FROM transactions WHERE user_id = ?',
                [userId]
            );
            expect(standaloneTransaction.event_id).toBeNull();

            // Fetch and verify
            const res2 = await world.as('admin').get(`/api/admin/user/${userId}/transactions`);
            expect(res2.statusCode).toBe(200);
            const body2 = JSON.parse(res2.body);
            expect(body2).toHaveLength(1);
            const txId = body2[0].id;

            // Edit existing transaction
            const res3 = await world.as('admin').put(`/api/admin/transaction/${txId}`, {
                amount: 100, description: 'Corrected adjustment'
            });
            expect(res3.statusCode).toBe(200);

            // Delete the transaction
            const res4 = await world.as('admin').delete(`/api/admin/transaction/${txId}`);
            expect(res4.statusCode).toBe(200);

            // Final balance verification
            const balance = await world.db.get('SELECT COALESCE(SUM(amount), 0) as b FROM transactions WHERE user_id = ?', [userId]);
            expect(balance.b).toBe(0);
        });

        test('Transaction endpoints are forbidden for standard users', async () => {
            const res = await world.as('user').get(`/api/admin/user/${world.data.users['admin']}/transactions`);
            expect(res.statusCode).toBe(403);
        });

        test('creates an event-free shared cost for selected members only', async () => {
            const firstUserId = world.data.users['user'];
            const secondUserId = await world.createUser('second-user', {});
            const thirdUserId = await world.createUser('third-user', {});

            const response = await world.as('admin').post('/api/admin/finance/shared', {
                title: 'Equipment delivery',
                amount: 10,
                shareType: 'shared',
                userIds: [firstUserId, secondUserId, thirdUserId]
            });

            expect(response.statusCode).toBe(201);
            const rows = await world.db.all(
                `SELECT m.user_id, m.share_amount, t.amount, t.event_id
                 FROM shared_finance_members m
                 JOIN transactions t ON t.id = m.transaction_id
                 ORDER BY m.user_id`
            );
            expect(rows).toHaveLength(3);
            expect(rows.map(row => Number(row.share_amount))).toEqual([3.34, 3.33, 3.33]);
            expect(rows.every(row => Number(row.amount) < 0 && row.event_id === null)).toBe(true);

            const listResponse = await world.as('admin').get('/api/admin/finance/shared');
            expect(listResponse.statusCode).toBe(200);
            expect(JSON.parse(listResponse.body).data[0]).toMatchObject({
                title: 'Equipment delivery',
                share_type: 'shared',
                member_count: 3
            });
        });
    });
});
