import TestWorld from '../../utils/TestWorld.js';
import AdminEmailsAPI from '../../../server/api/admin/EmailsAPI.js';
import { EmailManager } from '../../../server/emails/EmailManager.js';
import { getAcademicMembershipCutoff } from '../../../server/db/userDB.js';

describe('api/admin/EmailsAPI', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
        await world.createRole('Email Admin', ['email.send']);
        const cutoff = new Date(`${getAcademicMembershipCutoff().slice(0, 10)}T00:00:00Z`);
        cutoff.setUTCDate(cutoff.getUTCDate() - 1);
        await world.createUser('admin', {
            created_at: cutoff.toISOString().slice(0, 19).replace('T', ' ')
        }, ['Email Admin']);
        new AdminEmailsAPI(world.app, world.db).registerRoutes();
        await world.app.ready();
    });

    afterEach(async () => {
        await world.tearDown();
    });

    test('recent non-member audience uses current academic membership year', async () => {
        const cutoff = getAcademicMembershipCutoff();
        const beforeCutoff = new Date(`${cutoff.slice(0, 10)}T00:00:00Z`);
        beforeCutoff.setUTCDate(beforeCutoff.getUTCDate() - 1);
        const oldDate = beforeCutoff.toISOString().slice(0, 19).replace('T', ' ');

        await world.createUser('recent_guest', { email: 'recent@example.com', created_at: cutoff });
        await world.createUser('old_guest', { email: 'old@example.com', created_at: oldDate });
        await world.createUser('current_member', { email: 'member@example.com', is_member: 1 });
        await world.createUser('lifetime_member', { email: 'lifetime@example.com', is_permanent_member: 1 });

        const statsResponse = await world.as('admin').get('/api/admin/emails/stats');
        expect(statsResponse.statusCode).toBe(200);
        const stats = JSON.parse(statsResponse.body);
        expect(stats.recent_non_members).toBe(1);
        expect(stats.members).toBe(2);

        const sendSpy = vi.spyOn(EmailManager.getInstance(), 'sendTemplatedEmail').mockResolvedValue();
        const sendResponse = await world.as('admin').post('/api/admin/emails/send', {
            subject: 'Club update',
            content: '<p>Hello</p>',
            target: 'recent_non_members'
        });
        expect(sendResponse.statusCode).toBe(200);
        expect(sendSpy).toHaveBeenCalledTimes(1);
        expect(sendSpy.mock.calls[0][0]).toBe('recent@example.com');
        sendSpy.mockRestore();
    });

    test('rejects unknown audience instead of treating it as everyone', async () => {
        const response = await world.as('admin').post('/api/admin/emails/send', {
            subject: 'Club update',
            content: '<p>Hello</p>',
            target: 'guests'
        });
        expect(response.statusCode).toBe(400);
    });
});
