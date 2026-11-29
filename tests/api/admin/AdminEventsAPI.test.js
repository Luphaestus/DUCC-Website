/**
 * AdminEventsAPI.test.js
 * 
 * Admin Event Management API tests.
 */

import TestWorld from '../../utils/TestWorld.js';
import AdminEventsAPI from '../../../server/api/admin/AdminEventsAPI.js';
import TagsAPI from '../../../server/api/TagsAPI.js';
import { EmailManager } from '../../../server/emails/EmailManager.js';

describe('api/admin/AdminEventsAPI', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
        
        await world.createRole('Admin', ['event.manage.all', 'event.read.all', 'event.write.all', 'event.delete']);
        await world.createRole('ScopedAdmin', ['event.manage.scoped', 'event.read.scoped']);
        await world.createRole('Editor', ['event.write.all', 'event.read.all']); // Creation/Edit but no deletion
        
        await world.createUser('admin', {}, ['Admin']);
        await world.createUser('scoped', {}, ['ScopedAdmin']);
        await world.createUser('editor', {}, ['Editor']);
        await world.createUser('user', {});

        new AdminEventsAPI(world.app, world.db).registerRoutes();
        new TagsAPI(world.app, world.db).registerRoutes();
        await world.app.ready();
    });

    afterEach(async () => {
        await world.tearDown();
    });

    describe('GET /api/admin/events (Administrative Scoping)', () => {
        /** Global admin sees all events. */
        test('Global admin sees all events', async () => {
            await world.createEvent('Event1');
            await world.createEvent('Event2');
            
            const res = await world.as('admin').get('/api/admin/events');
            expect(res.statusCode).toBe(200);
            const body = JSON.parse(res.body);
            expect(body.events).toHaveLength(2);
            expect(body).toHaveProperty('totalPages');
            expect(body).toHaveProperty('currentPage');
        });

        /** Scoped admin sees only events within their managed tags. */
        test('Scoped admin sees only events within their managed tags', async () => {
            await world.createTag('T1');
            await world.assignTag('user_managed', 'scoped', 'T1');

            await world.createEvent('ManagedEvent');
            await world.assignTag('event', 'ManagedEvent', 'T1');
            await world.createEvent('UnmanagedEvent');

            const res = await world.as('scoped').get('/api/admin/events');
            expect(res.statusCode).toBe(200);
            const body = JSON.parse(res.body);
            expect(body.events).toHaveLength(1);
            expect(body.events[0].title).toBe('ManagedEvent');
        });

        test('Standard user is denied access to admin listings', async () => {
            const res = await world.as('user').get('/api/admin/events');
            expect(res.statusCode).toBe(403);
        });
    });

    describe('POST /api/admin/event (Authorization Logic)', () => {
        test('Global admin can create event with any arbitrary tag', async () => {
            await world.createTag('T1');
            const tagId = world.data.tags['T1'];

            const res = await world.as('admin').post('/api/admin/event', {
                title: 'New Event',
                start: '2025-01-01',
                end: '2025-01-01',
                difficulty_level: 1,
                upfront_cost: 0,
                tags: [tagId]
            });
            expect(res.statusCode).toBe(201);
        });

        /** Scoped admin restricted to creating events with tags they manage. */
        test('Scoped admin restricted to creating events with tags they manage', async () => {
            await world.createTag('ManagedTag');
            await world.createTag('SecretTag');
            await world.assignTag('user_managed', 'scoped', 'ManagedTag');

            // Success case: using a managed tag
            const res1 = await world.as('scoped').post('/api/admin/event', {
                title: 'Ok Event', start: '2025-01-01', end: '2025-01-01', difficulty_level: 1, upfront_cost: 0,
                tags: [world.data.tags['ManagedTag']]
            });
            expect(res1.statusCode).toBe(201);

            // Failure case: using an unmanaged tag
            const res2 = await world.as('scoped').post('/api/admin/event', {
                title: 'Bad Event', start: '2025-01-01', end: '2025-01-01', difficulty_level: 1, upfront_cost: 0,
                tags: [world.data.tags['SecretTag']]
            });
            expect(res2.statusCode).toBe(403);
        });

        test('Event inherits highest priority tag image if no image_id provided', async () => {
            const lowFileId = await world.createFile('LowImg');
            const highFileId = await world.createFile('HighImg');
            
            await world.createTag('Low', { priority: 1, image_id: lowFileId });
            await world.createTag('High', { priority: 10, image_id: highFileId });
            const lowId = world.data.tags['Low'];
            const highId = world.data.tags['High'];

            const res = await world.as('admin').post('/api/admin/event', {
                title: 'Default Image Event',
                start: '2025-01-01',
                end: '2025-01-01',
                difficulty_level: 1,
                upfront_cost: 0,
                tags: [lowId, highId]
            });

            expect(res.statusCode).toBe(201);
            const body = JSON.parse(res.body);
            const eventId = body.data.id;
            
            const getRes = await world.as('admin').get(`/api/admin/event/${eventId}`);
            const getBody = JSON.parse(getRes.body);
            expect(getBody.image_url).toBe(`/api/files/${highFileId}/download?view=true`);
        });

        test('POST /api/admin/event/:id/reset-image - Clear event custom image', async () => {
            const fileId = await world.createFile('TestImg');
            const eventId = await world.createEvent('ImageEvent', { image_id: fileId });
            
            const res = await world.as('admin').post(`/api/admin/event/${eventId}/reset-image`);
            expect(res.statusCode).toBe(200);

            const event = await world.db.get('SELECT image_id FROM events WHERE id = ?', [eventId]);
            expect(event.image_id).toBeNull();
        });

        test('Image Fallback Chain: Event -> Tag -> Global Default', async () => {
            const globalDefault = '/images/misc/ducc.png';

            //  Tag with image
            const tagFileId = await world.createFile('TagImg');
            await world.createTag('Nature', { priority: 10, image_id: tagFileId });
            const tagId = world.data.tags['Nature'];
            const tagImageUrl = `/api/files/${tagFileId}/download?view=true`;

            // Event with its own image
            const eventFileId = await world.createFile('EventImg');
            const eventId = await world.createEvent('Hiking', { 
                image_id: eventFileId
            });
            await world.assignTag('event', 'Hiking', 'Nature');

            //  Verify event image
            let res = await world.as('admin').get(`/api/admin/event/${eventId}`);
            let body = JSON.parse(res.body);
            expect(body.image_url).toBe(`/api/files/${eventFileId}/download?view=true`);

            // Remove event image, verify fallback to tag image
            await world.as('admin').post(`/api/admin/event/${eventId}/reset-image`);
            res = await world.as('admin').get(`/api/admin/event/${eventId}`);
            body = JSON.parse(res.body);
            expect(body.image_url).toBe(tagImageUrl);

            // Remove tag image, verify fallback to global default
            await world.as('admin').post(`/api/tags/${tagId}/reset-image`);
            res = await world.as('admin').get(`/api/admin/event/${eventId}`);
            body = JSON.parse(res.body);
            expect(body.image_url).toBe(globalDefault);
        });
    });

    describe('DELETE /api/admin/event/:id (Safety Constraints)', () => {
        test('Editors without explicit delete permission are blocked', async () => {
            await world.createEvent('DeleteMe');
            const eventId = world.data.events['DeleteMe'];

            const res = await world.as('editor').delete(`/api/admin/event/${eventId}`);
            expect(res.statusCode).toBe(403);
        });

        /** Cannot delete events that have already started/happened. */
        test('Cannot delete events that have already started/happened', async () => {
            const past = new Date(Date.now() - 86400000).toISOString();
            await world.createEvent('PastEvent', { start: past });
            const eventId = world.data.events['PastEvent'];

            const res = await world.as('admin').delete(`/api/admin/event/${eventId}`);
            expect(res.statusCode).toBe(400);
            const body = JSON.parse(res.body);
            expect(body.message).toMatch(/past events/i);
        });

        test('Success for full admin on future event deletion', async () => {
            const future = new Date(Date.now() + 86400000).toISOString();
            await world.createEvent('FutureEvent', { start: future });
            const eventId = world.data.events['FutureEvent'];

            const res = await world.as('admin').delete(`/api/admin/event/${eventId}`);
            expect(res.statusCode).toBe(200);
        });
    });

    describe('POST /api/admin/event/:id/cancel (Refund Logic)', () => {
        /** Automatically refunds all active attendees upon administrative cancellation. */
        test('Automatically refunds all active attendees upon administrative cancellation', async () => {
            const eventId = await world.createEvent('PaidEvent', { upfront_cost: 15 });
            
            // Non-member guest
            await world.createUser('guest_user', { is_member: 0, free_sessions: 3 });
            const guestId = world.data.users['guest_user'];
            await world.db.run('UPDATE users SET free_sessions = 2 WHERE id = ?', [guestId]);
            await world.db.run('INSERT INTO event_attendees (event_id, user_id, is_attending) VALUES (?, ?, 1)', [eventId, guestId]);

            // Member with upfront payment
            await world.createUser('member_user', { is_member: 1 });
            const memberId = world.data.users['member_user'];
            const txRes = await world.db.run('INSERT INTO transactions (user_id, amount, description, event_id) VALUES (?, ?, ?, ?)', 
                [memberId, -15, 'Payment', eventId]);
            const txId = txRes.lastID;
            await world.db.run('INSERT INTO event_attendees (event_id, user_id, is_attending, payment_transaction_id) VALUES (?, ?, 1, ?)', 
                [eventId, memberId, txId]);

            // Admin cancellation
            const res = await world.as('admin').post(`/api/admin/event/${eventId}/cancel`);
            expect(res.statusCode).toBe(200);

            // Guest session restored
            const guest = await world.db.get('SELECT free_sessions FROM users WHERE id = ?', [guestId]);
            expect(guest.free_sessions).toBe(3);

            // Member balance restored
            const balance = await world.db.get('SELECT SUM(amount) as b FROM transactions WHERE user_id = ?', [memberId]);
            expect(balance.b).toBe(0);
            
            // Refund record exists
            const refundTx = await world.db.get('SELECT * FROM transactions WHERE user_id = ? AND amount = 15', [memberId]);
            expect(refundTx).toBeDefined();
            expect(refundTx.description).toMatch(/refund/i);
        });
    });

    describe('Event attendee management', () => {
        test('event managers can view current attendee health and dietary details', async () => {
            const eventId = await world.createEvent('Safety Details');
            const userId = await world.createUser('attendee', {
                has_medical_conditions: 1,
                medical_conditions_details: 'Peanut allergy',
                takes_medication: 1,
                medication_details: 'Inhaler',
                has_dietary_info: 1,
                dietary_info_details: 'Vegetarian'
            });
            await world.db.run(
                'INSERT INTO event_attendees (event_id, user_id, is_attending) VALUES (?, ?, 1)',
                [eventId, userId]
            );

            const response = await world.as('admin').get(`/api/admin/event/${eventId}/attendees`);
            expect(response.statusCode).toBe(200);
            const attendee = JSON.parse(response.body).attendees[0];
            expect(attendee.medical_conditions_details).toBe('Peanut allergy');
            expect(attendee.medication_details).toBe('Inhaler');
            expect(attendee.dietary_info_details).toBe('Vegetarian');

            const denied = await world.as('editor').get(`/api/admin/event/${eventId}/attendees`);
            expect(denied.statusCode).toBe(403);
        });

        test('manual roster changes do not create transactions and are blocked after release', async () => {
            const eventId = await world.createEvent('Manual Roster');
            const userId = await world.createUser('manual_attendee');

            const added = await world.as('admin').post(`/api/admin/event/${eventId}/attendees`, { userId });
            expect(added.statusCode).toBe(200);
            expect(await world.db.get(
                'SELECT is_attending FROM event_attendees WHERE event_id = ? AND user_id = ?',
                [eventId, userId]
            )).toMatchObject({ is_attending: 1 });
            expect(await world.db.get('SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?', [userId])).toMatchObject({ count: 0 });

            const removed = await world.as('admin').delete(`/api/admin/event/${eventId}/attendees/${userId}`);
            expect(removed.statusCode).toBe(200);
            expect(await world.db.get(
                'SELECT is_attending FROM event_attendees WHERE event_id = ? AND user_id = ?',
                [eventId, userId]
            )).toMatchObject({ is_attending: 0 });

            await world.db.run('UPDATE events SET costs_released = 1 WHERE id = ?', [eventId]);
            const locked = await world.as('admin').post(`/api/admin/event/${eventId}/attendees`, { userId });
            expect(locked.statusCode).toBe(400);
        });

        test('event announcement is sent only to verified current attendees', async () => {
            const eventId = await world.createEvent('Announcement Event');
            const currentUserId = await world.createUser('current_attendee', { email: 'current@example.com' });
            const formerUserId = await world.createUser('former_attendee', { email: 'former@example.com' });
            const unverifiedUserId = await world.createUser('unverified_attendee', { email: 'unverified@example.com', is_verified: 0 });
            await world.db.run(
                'INSERT INTO event_attendees (event_id, user_id, is_attending) VALUES (?, ?, 1), (?, ?, 0), (?, ?, 1)',
                [eventId, currentUserId, eventId, formerUserId, eventId, unverifiedUserId]
            );
            const sendSpy = vi.spyOn(EmailManager.getInstance(), 'sendTemplatedEmail').mockResolvedValue();

            const response = await world.as('admin').post(`/api/admin/event/${eventId}/announcement`, {
                subject: 'Meeting update',
                content: '<p>Meet at the boathouse.</p>'
            });
            expect(response.statusCode).toBe(200);
            expect(JSON.parse(response.body).message).toContain('1 current attendees');
            expect(sendSpy).toHaveBeenCalledTimes(1);
            expect(sendSpy.mock.calls[0][0]).toBe('current@example.com');

            sendSpy.mockRestore();
        });
    });
});
