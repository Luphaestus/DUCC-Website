import TestWorld from '../../utils/TestWorld.js';
import DebugScenarioAPI from '../../../server/api/admin/DebugScenarioAPI.js';
import EventsAPI from '../../../server/api/events/EventsAPI.js';
import WaitlistAPI from '../../../server/api/events/WaitlistAPI.js';
import ExecAPI from '../../../server/api/ExecAPI.js';
import { installDebugPreviewAuthHook } from '../../../server/misc/debugPreviewAuth.js';
import DebtRules from '../../../server/rules/DebtRules.js';
import RecapManager from '../../../server/misc/RecapManager.js';
import { EmailManager } from '../../../server/emails/EmailManager.js';

describe('admin debug scenarios', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
        world.mockGlobalInt('DebtTimeoutDays', 10);
        world.mockGlobalFloat('MinMoney', -25);
        const permissions = [
            'user.manage', 'event.manage.all', 'transaction.manage', 'role.manage',
            'globals.manage', 'user.manage.advanced', 'file.manage', 'exec.publish'
        ];
        await world.createRole('Complete Debug Admin', permissions);
        await world.createRole('Partial Debug Admin', permissions.slice(0, -1));
        await world.createUser('debugAdmin', { email: 'admin@durham.ac.uk' }, ['Complete Debug Admin']);
        await world.createUser('otherFullAdmin', { email: 'other-admin@durham.ac.uk' }, ['Complete Debug Admin']);
        await world.createUser('partialAdmin', { email: 'partial-admin@durham.ac.uk' }, ['Partial Debug Admin']);
        await world.createUser('outsider');

        installDebugPreviewAuthHook(world.app, world.db);
        new DebugScenarioAPI(world.app, world.db).registerRoutes();
        new EventsAPI(world.app, world.db).registerRoutes();
        new WaitlistAPI(world.app, world.db).registerRoutes();
        new ExecAPI(world.app, world.db).registerRoutes();
        world.app.get('/api/auth/status', async request => ({
            authenticated: request.isAuthenticated(),
            userId: request.user?.id || null
        }));
        world.app.get('/api/user/elements/:elements', async request => ({
            userId: request.user?.id,
            elements: request.params.elements
        }));
        world.app.get('/api/user/:id/elements/:elements', async request => ({
            userId: request.user?.id,
            requestedUserId: request.params.id
        }));
        for (const path of [
            '/api/user/tags',
            '/api/user/swims/leaderboard',
            '/api/users/me/emails',
            '/api/notifications/settings',
            '/api/auth/passkeys'
        ]) {
            world.app.get(path, async request => ({ userId: request.user?.id }));
        }
        world.app.get('/api/globals/:key', async request => ({
            userId: request.user?.id,
            key: request.params.key
        }));
        world.app.post('/api/user/elements', async () => ({ success: true }));
        await world.app.ready();
    });

    afterEach(async () => {
        await world.tearDown();
    });

    test('requires the designated account and every defined permission', async () => {
        const partial = await world.as('partialAdmin').get('/api/admin/debug/scenarios');
        expect(partial.statusCode).toBe(403);

        const wrongIdentity = await world.as('outsider').get('/api/admin/debug/scenarios');
        expect(wrongIdentity.statusCode).toBe(403);
        const fullyPermittedWrongIdentity = await world.as('otherFullAdmin').get('/api/admin/debug/scenarios');
        expect(fullyPermittedWrongIdentity.statusCode).toBe(403);

        const full = await world.as('debugAdmin').get('/api/admin/debug/scenarios');
        expect(full.statusCode).toBe(200);
    });

    test('creates an isolated debt scenario with real event and synthetic-user records', async () => {
        const unrelatedUserId = await world.createUser('ordinaryMember', { is_member: 1 });
        const response = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'debt-warning' });

        expect(response.statusCode).toBe(201);
        const { scenario } = JSON.parse(response.body);
        const viewer = scenario.users.find(user => user.alias === 'viewer');
        expect(viewer).toBeDefined();
        expect(viewer.last_name).toBe('Member with a debt deadline in 3 days');
        expect((await world.db.get('SELECT email, hashed_password FROM users WHERE id = ?', [viewer.user_id])).email)
            .toMatch(/@scenario\.invalid$/);
        expect((await world.db.get('SELECT hashed_password FROM users WHERE id = ?', [viewer.user_id])).hashed_password)
            .toBeNull();
        expect(Number((await world.db.get(
            'SELECT SUM(amount) AS balance FROM transactions WHERE user_id = ? AND status = ?',
            [viewer.user_id, 'completed']
        )).balance)).toBeLessThan(0);
        const debtStatus = await DebtRules.syncTimeout(world.db, viewer.user_id);
        expect(debtStatus.overLimit).toBe(true);
        expect(debtStatus.restricted).toBe(false);
        expect(debtStatus.daysRemaining).toBe(3);
        expect((await world.db.get('SELECT id FROM events WHERE id = ?', [scenario.event_id])).id).toBe(scenario.event_id);

        const extension = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/debt-timeout`,
            { daysRemaining: 8 }
        );
        expect(extension.statusCode).toBe(200);
        expect((await DebtRules.syncTimeout(world.db, viewer.user_id)).daysRemaining).toBe(8);
        const expired = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/debt-timeout`,
            { daysRemaining: 0 }
        );
        expect(expired.statusCode).toBe(200);
        expect((await DebtRules.syncTimeout(world.db, viewer.user_id)).restricted).toBe(true);

        const visibleEvents = await world.request.get(
            `/api/events/range?start=2020-01-01T00:00:00.000Z&end=2035-01-01T00:00:00.000Z`
        );
        expect(JSON.parse(visibleEvents.body).events).toEqual([]);
        const hiddenEvent = await world.as('outsider').get(`/api/event/${scenario.event_id}`);
        expect(hiddenEvent.statusCode).toBe(404);
        expect((await world.db.get('SELECT id FROM users WHERE id = ?', [unrelatedUserId])).id).toBe(unrelatedUserId);
    });

    test('scopes member preview tokens to one fixture identity and its event', async () => {
        const created = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'upfront' });
        const scenario = JSON.parse(created.body).scenario;
        const previewResponse = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/preview`,
            { alias: 'viewer' }
        );
        expect(previewResponse.statusCode).toBe(200);
        const preview = JSON.parse(previewResponse.body);

        const auth = await world.app.inject({
            method: 'GET',
            url: '/api/auth/status',
            headers: { 'x-ducc-debug-preview': preview.token }
        });
        expect(auth.statusCode).toBe(200);
        expect(JSON.parse(auth.body)).toEqual({
            authenticated: true,
            userId: scenario.users.find(user => user.alias === 'viewer').user_id
        });
        const actualEvent = await world.app.inject({
            method: 'GET',
            url: `/api/event/${scenario.event_id}`,
            headers: { 'x-ducc-debug-preview': preview.token }
        });
        expect(actualEvent.statusCode).toBe(200);
        expect(JSON.parse(actualEvent.body).event.title).toBe(scenario.title);

        const forbidden = await world.app.inject({
            method: 'GET',
            url: '/api/admin/debug/scenarios',
            headers: { 'x-ducc-debug-preview': preview.token }
        });
        expect(forbidden.statusCode).toBe(403);

        const unrelatedEventId = await world.createEvent('Unrelated event');
        const otherEvent = await world.app.inject({
            method: 'GET',
            url: `/api/event/${unrelatedEventId}`,
            headers: { 'x-ducc-debug-preview': preview.token }
        });
        expect(otherEvent.statusCode).toBe(403);

        await world.db.run(
            'UPDATE debug_preview_tokens SET expires_at = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE scenario_id = ?',
            [scenario.id]
        );
        const expired = await world.app.inject({
            method: 'GET',
            url: '/api/auth/status',
            headers: { 'x-ducc-debug-preview': preview.token }
        });
        expect(expired.statusCode).toBe(401);
    });

    test('profile preview allows only synthetic self-scoped read endpoints', async () => {
        const created = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'upfront' });
        const scenario = JSON.parse(created.body).scenario;
        const viewerId = scenario.users.find(user => user.alias === 'viewer').user_id;
        const previewResponse = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/preview`,
            { alias: 'viewer', view: 'profile' }
        );
        expect(previewResponse.statusCode).toBe(200);
        const preview = JSON.parse(previewResponse.body);
        expect(preview.previewPath).toBe('/profile');

        const selfReadPaths = [
            '/api/user/elements/id,permissions,email,first_name,last_name',
            '/api/user/elements/transactions',
            '/api/user/tags',
            '/api/user/swims/leaderboard',
            '/api/users/me/emails',
            '/api/notifications/settings',
            '/api/auth/passkeys',
            '/api/globals/MembershipCost'
        ];
        for (const path of selfReadPaths) {
            const response = await world.app.inject({
                method: 'GET',
                url: path,
                headers: { 'x-ducc-debug-preview': preview.token }
            });
            expect(response.statusCode, path).toBe(200);
            expect(JSON.parse(response.body).userId).toBe(viewerId);
        }

        const crossUser = await world.app.inject({
            method: 'GET',
            url: '/api/user/999/elements/email',
            headers: { 'x-ducc-debug-preview': preview.token }
        });
        expect(crossUser.statusCode).toBe(403);
        const mutation = await world.app.inject({
            method: 'POST',
            url: '/api/user/elements',
            headers: { 'x-ducc-debug-preview': preview.token },
            payload: { first_name: 'Changed' }
        });
        expect(mutation.statusCode).toBe(403);
        const restrictedGlobal = await world.app.inject({
            method: 'GET',
            url: '/api/globals/DatabasePassword',
            headers: { 'x-ducc-debug-preview': preview.token }
        });
        expect(restrictedGlobal.statusCode).toBe(403);
    });

    test('waitlist scenario has a full event and two ordered synthetic members', async () => {
        const created = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'waitlist' });
        expect(created.statusCode).toBe(201);
        const scenario = JSON.parse(created.body).scenario;
        const viewer = scenario.users.find(user => user.alias === 'viewer');
        const next = scenario.users.find(user => user.alias === 'waitlist2');

        const queue = await world.db.all(
            'SELECT user_id, queue_position FROM event_waiting_list WHERE event_id = ? ORDER BY queue_position',
            [scenario.event_id]
        );
        expect(queue).toEqual([
            { user_id: viewer.user_id, queue_position: 1 },
            { user_id: next.user_id, queue_position: 2 }
        ]);
        expect(await world.db.get(
            'SELECT COUNT(*) AS count FROM event_attendees WHERE event_id = ? AND is_attending = 1',
            [scenario.event_id]
        )).toMatchObject({ count: 2 });
    });

    test('synthetic waitlist offer can be accepted through the member website without email token', async () => {
        const created = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'offer-3d' });
        expect(created.statusCode).toBe(201);
        const scenario = JSON.parse(created.body).scenario;
        const viewer = scenario.users.find(user => user.alias === 'viewer');
        const previewResponse = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/preview`,
            { alias: 'viewer' }
        );
        const preview = JSON.parse(previewResponse.body);
        const headers = { 'x-ducc-debug-preview': preview.token };

        const waitingList = await world.app.inject({
            method: 'GET',
            url: `/api/event/${scenario.event_id}/waitlist`,
            headers
        });
        expect(waitingList.statusCode).toBe(200);
        expect(JSON.parse(waitingList.body)).toMatchObject({ offerPending: true, count: 2 });
        expect(await world.db.get(
            'SELECT id FROM transactions WHERE user_id = ? AND event_id = ?',
            [viewer.user_id, scenario.event_id]
        )).toBeUndefined();

        const accepted = await world.app.inject({
            method: 'POST',
            url: `/api/event/${scenario.event_id}/waitlist/accept`,
            headers,
            payload: {}
        });
        expect(accepted.statusCode).toBe(200);
        expect(await world.db.get(
            'SELECT amount FROM transactions WHERE user_id = ? AND event_id = ?',
            [viewer.user_id, scenario.event_id]
        )).toMatchObject({ amount: -18 });
        expect(await world.db.get(
            'SELECT id FROM event_attendees WHERE user_id = ? AND event_id = ? AND is_attending = 1',
            [viewer.user_id, scenario.event_id]
        )).toBeDefined();
    });

    test('configures fixture-only roles and previews the synthetic executive page', async () => {
        const roleId = await world.createRole('Scenario Executive', ['exec.publish']);
        const permission = await world.db.get('SELECT id FROM permissions WHERE slug = ?', ['user.manage']);
        const created = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'upfront' });
        expect(created.statusCode, created.body).toBe(201);
        const scenario = JSON.parse(created.body).scenario;
        const viewer = scenario.users.find(user => user.alias === 'viewer');
        const configured = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/users/viewer/access`,
            { roleIds: [roleId], permissionIds: [permission.id] }
        );

        expect(configured.statusCode).toBe(200);
        expect((await world.db.get(
            'SELECT role_id FROM user_roles WHERE user_id = ?',
            [viewer.user_id]
        )).role_id).toBe(roleId);
        expect((await world.db.get(
            'SELECT permission_id FROM user_permissions WHERE user_id = ?',
            [viewer.user_id]
        )).permission_id).toBe(permission.id);
        expect((await world.db.get(
            'SELECT role_name FROM exec_committee WHERE user_id = ? AND is_current = 1',
            [viewer.user_id]
        )).role_name).toBe('Scenario Executive');
        const hiddenExecUserId = await world.createUser('hiddenExec');
        await world.db.run(
            'INSERT INTO exec_committee (user_id, role_name, is_current, is_hidden) VALUES (?, ?, 1, 1)',
            [hiddenExecUserId, 'Hidden real role']
        );

        const preview = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/preview`,
            { alias: 'viewer', view: 'exec' }
        );
        const previewData = JSON.parse(preview.body);
        expect(previewData.previewPath).toBe('/exec');
        expect(previewData.persona).toBe(`${viewer.first_name} ${viewer.last_name}`);

        const execPageData = await world.app.inject({
            method: 'GET',
            url: '/api/exec',
            headers: { 'x-ducc-debug-preview': previewData.token }
        });
        expect(execPageData.statusCode).toBe(200);
        expect(JSON.parse(execPageData.body).current.map(member => member.role_name)).toContain('Scenario Executive');
        const execAdminData = await world.app.inject({
            method: 'GET',
            url: '/api/exec?admin=true',
            headers: { 'x-ducc-debug-preview': previewData.token }
        });
        expect(JSON.parse(execAdminData.body).current.map(member => member.role_name)).not.toContain('Hidden real role');

        const publicExecData = await world.request.get('/api/exec');
        expect(JSON.parse(publicExecData.body).current.some(member => member.user_id === viewer.user_id)).toBe(false);

        const removed = await world.as('debugAdmin').delete(`/api/admin/debug/scenarios/${scenario.id}`);
        expect(removed.statusCode).toBe(200);
        expect(await world.db.get(
            'SELECT id FROM exec_committee WHERE user_id = ?',
            [viewer.user_id]
        )).toBeUndefined();
    });

    test('creates a live offer with the configured deadline and advances only its own queue', async () => {
        const created = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'offer-3d' });
        expect(created.statusCode).toBe(201);
        const scenario = JSON.parse(created.body).scenario;
        const firstMember = scenario.users.find(user => user.alias === 'viewer');
        const nextMember = scenario.users.find(user => user.alias === 'waitlist2');

        const firstOffer = await world.db.get(
            `SELECT offer_expires_at FROM event_waiting_list
             WHERE event_id = ? AND user_id = ?`,
            [scenario.event_id, firstMember.user_id]
        );
        const remainingMs = new Date(firstOffer.offer_expires_at).getTime() - Date.now();
        expect(remainingMs).toBeGreaterThan(5 * 60 * 60 * 1000);
        expect(remainingMs).toBeLessThanOrEqual(6 * 60 * 60 * 1000);

        const preview = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/preview`,
            { alias: 'viewer' }
        );
        expect(JSON.parse(preview.body).waitlistToken).toMatch(/^[a-f0-9]{64}$/);

        const expired = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/expire-offer`,
            {}
        );
        expect(expired.statusCode).toBe(200);
        const firstEntry = await world.db.get(
            'SELECT offer_token, offer_expired_at FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
            [scenario.event_id, firstMember.user_id]
        );
        const nextEntry = await world.db.get(
            'SELECT offer_token, offer_expires_at FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
            [scenario.event_id, nextMember.user_id]
        );
        expect(firstEntry.offer_token).toBeNull();
        expect(firstEntry.offer_expired_at).not.toBeNull();
        expect(nextEntry.offer_token).toMatch(/^[a-f0-9]{64}$/);
        expect(nextEntry.offer_expires_at).not.toBeNull();

        const otherOffer = await world.as('debugAdmin').post(
            `/api/admin/debug/scenarios/${scenario.id}/preview`,
            { alias: 'waitlist2' }
        );
        expect(JSON.parse(otherOffer.body).waitlistToken).toMatch(/^[a-f0-9]{64}$/);
    });

    test('keeps fixture users and event attendance out of annual recaps', async () => {
        const memberId = await world.createUser('recapMember', { is_member: 1 });
        const response = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'upfront' });
        const scenario = JSON.parse(response.body).scenario;
        const viewerId = scenario.users.find(user => user.alias === 'viewer').user_id;

        await world.db.run(
            'UPDATE events SET start = DATE_SUB(NOW(), INTERVAL 2 HOUR), end = DATE_SUB(NOW(), INTERVAL 1 HOUR) WHERE id = ?',
            [scenario.event_id]
        );
        await world.db.run(
            'INSERT INTO event_attendees (event_id, user_id, is_attending) VALUES (?, ?, 1)',
            [scenario.event_id, memberId]
        );

        const stats = await RecapManager.calculateUserStats(world.db, memberId);
        expect(stats.total_hours).toBe(0);
        expect(stats.most_frequented_title).toBe('N/A');
        expect(stats.top_companion).toBe('N/A');

        const sendEmail = vi.spyOn(EmailManager.getInstance(), 'sendTemplatedEmail').mockResolvedValue();
        await RecapManager.sendRecapEmails(world.db, []);
        expect(sendEmail).toHaveBeenCalledTimes(5);
        expect(sendEmail.mock.calls.map(([email]) => email)).not.toContain(
            `debug-${scenario.id.slice(0, 8)}-viewer@scenario.invalid`
        );
        sendEmail.mockRestore();
    });

    test('removes only the selected scenario and its fixture users', async () => {
        const unrelatedUserId = await world.createUser('ordinaryMember');
        const unrelatedEventId = await world.createEvent('Unrelated event');
        const created = await world.as('debugAdmin').post('/api/admin/debug/scenarios', { type: 'no-coach' });
        const scenario = JSON.parse(created.body).scenario;

        const removed = await world.as('debugAdmin').delete(`/api/admin/debug/scenarios/${scenario.id}`);
        expect(removed.statusCode).toBe(200);
        expect(await world.db.get('SELECT id FROM events WHERE id = ?', [scenario.event_id])).toBeUndefined();
        expect(await world.db.get('SELECT id FROM users WHERE email LIKE ?', [`debug-${scenario.id.slice(0, 8)}-%@scenario.invalid`])).toBeUndefined();
        expect((await world.db.get('SELECT id FROM users WHERE id = ?', [unrelatedUserId])).id).toBe(unrelatedUserId);
        expect((await world.db.get('SELECT id FROM events WHERE id = ?', [unrelatedEventId])).id).toBe(unrelatedEventId);
    });
});
