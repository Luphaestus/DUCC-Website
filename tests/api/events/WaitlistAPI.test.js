/**
 * WaitlistAPI.test.js
 * 
 * Event Waitlist tests.
 */

import TestWorld from '../../utils/TestWorld.js';
import WaitlistAPI from '../../../server/api/events/WaitlistAPI.js';
import AttendanceAPI from '../../../server/api/events/AttendanceAPI.js';
import EventsAPI from '../../../server/api/events/EventsAPI.js';
import AdminEventsAPI from '../../../server/api/admin/AdminEventsAPI.js';
import { EmailManager } from '../../../server/emails/EmailManager.js';
import { WaitlistOfferJob } from '../../../server/misc/WaitlistOfferJob.js';
import { vi } from 'vitest';

describe('api/events/WaitlistAPI', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
        
        world.mockGlobalInt('Unauthorized_max_difficulty', 1);
        world.mockGlobalInt('DebtTimeoutDays', 10);

        new WaitlistAPI(world.app, world.db).registerRoutes();
        new AttendanceAPI(world.app, world.db).registerRoutes();
        new EventsAPI(world.app, world.db).registerRoutes();
        new AdminEventsAPI(world.app, world.db).registerRoutes();
        await world.app.ready();

        await world.createUser('user', { filled_legal_info: 1, difficulty_level: 5 });
    });

    afterEach(async () => {
        await world.tearDown();
    });

    describe('POST /api/event/:id/waitlist/join (Joining Logic)', () => {
        test('Success: user joins waitlist for a full event', async () => {
            // Setup a full event
            await world.createEvent('FullEvent', { max_attendees: 1, enable_waitlist: 1 });
            const eventId = world.data.events['FullEvent'];
            await world.createUser('other', {});
            await world.joinEvent('other', 'FullEvent');

            const res = await world.as('user').post(`/api/event/${eventId}/waitlist/join`);
            expect(res.statusCode).toBe(201);
        });

        test('Blocked: legal info must be complete to join waitlist', async () => {
            await world.createEvent('FullEvent', { max_attendees: 1, enable_waitlist: 1 });
            const eventId = world.data.events['FullEvent'];
            await world.createUser('illegal_user', { filled_legal_info: 0 });
            
            const res = await world.as('illegal_user').post(`/api/event/${eventId}/waitlist/join`);
            expect(res.statusCode).toBe(403);
            expect(JSON.parse(res.body).message).toMatch(/legal/i);
        });

        test('Blocked: cannot join waitlist for events restricted by difficulty', async () => {
            // User cannot see the event, so they shouldn't be able to join its waitlist
            await world.createEvent('HardEvent', { difficulty_level: 5, max_attendees: 1, enable_waitlist: 1 });
            const eventId = world.data.events['HardEvent'];
            await world.createUser('beginner', { difficulty_level: 1, filled_legal_info: 1 });
            
            const res = await world.as('beginner').post(`/api/event/${eventId}/waitlist/join`);
            expect(res.statusCode).toBe(401); 
        });

        test('Blocked: cannot join waitlist for events with disabled waitlist', async () => {
            await world.createEvent('NoWaitlistEvent', { max_attendees: 1, enable_waitlist: 0 });
            const eventId = world.data.events['NoWaitlistEvent'];
            await world.createUser('other', {});
            await world.joinEvent('other', 'NoWaitlistEvent');

            const res = await world.as('user').post(`/api/event/${eventId}/waitlist/join`);
            expect(res.statusCode).toBe(400);
            expect(JSON.parse(res.body).message).toMatch(/disabled/i);
        });
    });

    describe('POST /api/event/:id/waitlist/leave (Exit Logic)', () => {
        test('User successfully removes themselves from the waitlist', async () => {
            await world.createEvent('FullEvent', { max_attendees: 1, enable_waitlist: 1 });
            const eventId = world.data.events['FullEvent'];
            // Manually insert into waitlist
            await world.db.run('INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)', [eventId, world.data.users['user']]);

            const res = await world.as('user').post(`/api/event/${eventId}/waitlist/leave`);
            expect(res.statusCode).toBe(200);
            
            // Verify removal
            const onList = await world.db.get('SELECT 1 FROM event_waiting_list WHERE event_id = ? AND user_id = ?', [eventId, world.data.users['user']]);
            expect(onList).toBeUndefined();
        });
    });

    describe('GET /api/event/:id/waitlist (Visibility)', () => {
        test('Success: count is visible to all authorized viewers', async () => {
            await world.createEvent('PublicEvent', { difficulty_level: 1 });
            const eventId = world.data.events['PublicEvent'];
            await world.db.run(
                'INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)',
                [eventId, world.data.users.user]
            );
            
            const res = await world.request.get(`/api/event/${eventId}/waitlist`);
            expect(res.statusCode).toBe(200);
            const body = JSON.parse(res.body);
            expect(body).toHaveProperty('count');
            expect(body.count).toBe(1);
            // Full list should NOT be visible to public
            expect(body.waitlist).toBeUndefined();

            const memberRes = await world.as('user').get(`/api/event/${eventId}/waitlist`);
            expect(JSON.parse(memberRes.body)).toMatchObject({
                count: 1,
                isOnWaitlist: true,
                position: 1,
                offerPending: false
            });
            expect(JSON.parse(memberRes.body).waitlist).toBeUndefined();
        });

        test('Blocked: guests cannot fetch waitlist data for restricted events', async () => {
            await world.createEvent('HardEvent', { difficulty_level: 5 });
            const eventId = world.data.events['HardEvent'];

            const res = await world.request.get(`/api/event/${eventId}/waitlist`);
            expect(res.statusCode).toBe(401);
        });

        test('Users without event management access cannot see member names', async () => {
            await world.createRole('Publisher', ['exec.publish']);
            await world.createUser('publisher', {}, ['Publisher']);
            await world.createUser('waiting', {});
            await world.createEvent('E1', { difficulty_level: 1 });
            const eventId = world.data.events['E1'];
            await world.db.run('INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)', [eventId, world.data.users.waiting]);

            const res = await world.as('publisher').get(`/api/event/${eventId}/waitlist`);
            expect(res.statusCode).toBe(200);
            expect(JSON.parse(res.body).waitlist).toBeUndefined();
        });

        test('Event managers see ordered waitlist details', async () => {
            await world.createRole('Admin', ['event.manage.all']);
            await world.createUser('admin', {}, ['Admin']);
            await world.createUser('waiting', {});
            
            await world.createEvent('E1', { difficulty_level: 1 });
            const eventId = world.data.events['E1'];
            await world.db.run('INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)', [eventId, world.data.users.waiting]);

            const res = await world.as('admin').get(`/api/event/${eventId}/waitlist`);
            expect(res.statusCode).toBe(200);
            expect(JSON.parse(res.body).waitlist).toBeDefined();
            expect(JSON.parse(res.body).waitlist[0].first_name).toBe('waiting');
        });
    });

    describe('Waitlist offers', () => {
        test('leaving a paid event emails an offer and charges only after the user accepts', async () => {
            await world.createEvent('PaidEvent', {
                max_attendees: 3,
                upfront_cost: 5,
                requires_coach: 1,
                enable_waitlist: 1
            });
            const eventId = world.data.events.PaidEvent;
            await world.createUser('coach', { is_instructor: 1 });
            await world.createUser('leaving');
            await world.createUser('staying');
            await world.createUser('next');
            await world.joinEvent('coach', 'PaidEvent');
            await world.joinEvent('leaving', 'PaidEvent');
            await world.joinEvent('staying', 'PaidEvent');
            await world.db.run(
                'INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)',
                [eventId, world.data.users.next]
            );
            const sendEmail = vi.spyOn(EmailManager.getInstance(), 'sendTemplatedEmail').mockResolvedValue();

            const leaveResponse = await world.as('leaving').post(`/api/event/${eventId}/leave`);
            expect(leaveResponse.statusCode).toBe(200);
            expect(sendEmail).toHaveBeenCalledWith(
                'next@test.com',
                'A place is available for PaidEvent - DUCC',
                'waitlist-offer',
                expect.objectContaining({ eventTitle: 'PaidEvent' })
            );

            const offer = await world.db.get(
                'SELECT offer_token FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.next]
            );
            expect(offer.offer_token).toBeTruthy();
            const directJoin = await world.as('next').post(`/api/event/${eventId}/attend`, {});
            expect(directJoin.statusCode).toBe(409);
            expect(await world.db.get(
                'SELECT 1 FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1',
                [eventId, world.data.users.next]
            )).toBeUndefined();
            expect(await world.db.get(
                'SELECT id FROM transactions WHERE user_id = ? AND event_id = ?',
                [world.data.users.next, eventId]
            )).toBeUndefined();

            const acceptUrl = new URL(sendEmail.mock.calls[0][3].acceptUrl);
            const token = acceptUrl.searchParams.get('waitlistToken');
            const acceptResponse = await world.as('next').post(`/api/event/${eventId}/waitlist/accept`, { token });
            expect(acceptResponse.statusCode).toBe(200);

            const attendee = await world.db.get(
                'SELECT payment_transaction_id FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1',
                [eventId, world.data.users.next]
            );
            expect(attendee.payment_transaction_id).toBeTruthy();
            expect(await world.db.get(
                'SELECT amount FROM transactions WHERE id = ?',
                [attendee.payment_transaction_id]
            )).toMatchObject({ amount: -5 });
            expect((await world.db.get('SELECT free_sessions FROM users WHERE id = ?', [world.data.users.next])).free_sessions).toBe(2);
            expect(await world.db.get(
                'SELECT 1 FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.next]
            )).toBeUndefined();
        });

        test('a member can accept their active offer from the event page without an email token', async () => {
            await world.createEvent('WebsiteOfferEvent', {
                max_attendees: 3,
                upfront_cost: 5,
                requires_coach: 1,
                enable_waitlist: 1
            });
            const eventId = world.data.events.WebsiteOfferEvent;
            await world.createUser('coach', { is_instructor: 1 });
            await world.createUser('leaving');
            await world.createUser('staying');
            await world.createUser('next');
            await world.joinEvent('coach', 'WebsiteOfferEvent');
            await world.joinEvent('leaving', 'WebsiteOfferEvent');
            await world.joinEvent('staying', 'WebsiteOfferEvent');
            await world.db.run(
                'INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)',
                [eventId, world.data.users.next]
            );
            vi.spyOn(EmailManager.getInstance(), 'sendTemplatedEmail').mockResolvedValue();

            await world.as('leaving').post(`/api/event/${eventId}/leave`);
            expect((await world.db.get(
                'SELECT offer_token FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.next]
            )).offer_token).toBeTruthy();

            const otherMemberResponse = await world.as('user').post(`/api/event/${eventId}/waitlist/accept`, {});
            expect(otherMemberResponse.statusCode).toBe(404);
            expect(await world.db.get(
                'SELECT id FROM transactions WHERE user_id = ? AND event_id = ?',
                [world.data.users.user, eventId]
            )).toBeUndefined();

            const acceptResponse = await world.as('next').post(`/api/event/${eventId}/waitlist/accept`, {});
            expect(acceptResponse.statusCode).toBe(200);
            const attendee = await world.db.get(
                'SELECT payment_transaction_id FROM event_attendees WHERE event_id = ? AND user_id = ? AND is_attending = 1',
                [eventId, world.data.users.next]
            );
            expect(attendee.payment_transaction_id).toBeTruthy();
            expect(await world.db.get(
                'SELECT amount FROM transactions WHERE id = ?',
                [attendee.payment_transaction_id]
            )).toMatchObject({ amount: -5 });
            expect(await world.db.get(
                'SELECT id FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.next]
            )).toBeUndefined();
        });

        test('invalid offer tokens do not charge or register a user', async () => {
            await world.createEvent('PaidEvent', { upfront_cost: 5 });
            const eventId = world.data.events.PaidEvent;
            const response = await world.as('user').post(`/api/event/${eventId}/waitlist/accept`, { token: 'a'.repeat(64) });
            expect(response.statusCode).toBe(404);
            expect(await world.db.get('SELECT id FROM transactions WHERE user_id = ?', [world.data.users.user])).toBeUndefined();
        });

        test('an expired offer keeps its queue row and invites the next person', async () => {
            await world.createEvent('ExpiringEvent', {
                max_attendees: 3,
                enable_waitlist: 1,
                upfront_cost: 9
            });
            const eventId = world.data.events.ExpiringEvent;
            await world.createUser('coach', { is_instructor: 1 });
            await world.createUser('leaving');
            await world.createUser('staying');
            await world.createUser('first');
            await world.createUser('second');
            await world.joinEvent('coach', 'ExpiringEvent');
            await world.joinEvent('leaving', 'ExpiringEvent');
            await world.joinEvent('staying', 'ExpiringEvent');
            await world.db.run(
                'INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?), (?, ?)',
                [eventId, world.data.users.first, eventId, world.data.users.second]
            );
            const sendEmail = vi.spyOn(EmailManager.getInstance(), 'sendTemplatedEmail').mockResolvedValue();

            await world.as('leaving').post(`/api/event/${eventId}/leave`);
            const firstOffer = await world.db.get(
                'SELECT id, offer_token FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.first]
            );
            expect(firstOffer.offer_token).toBeTruthy();

            await world.db.run(
                'UPDATE event_waiting_list SET offer_expires_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ?',
                [firstOffer.id]
            );
            const token = new URL(sendEmail.mock.calls[0][3].acceptUrl).searchParams.get('waitlistToken');
            const expiredResponse = await world.as('first').post(`/api/event/${eventId}/waitlist/accept`, { token });

            expect(expiredResponse.statusCode).toBe(410);
            expect(JSON.parse(expiredResponse.body).message).toMatch(/remain on the waitlist/i);
            expect(await world.db.get(
                'SELECT id FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.first]
            )).toBeDefined();
            expect(await world.db.get(
                'SELECT offer_expired_at FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.first]
            )).toMatchObject({ offer_expired_at: expect.anything() });
            expect((await world.db.get(
                'SELECT offer_token FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.second]
            )).offer_token).toBeTruthy();
            expect(sendEmail).toHaveBeenCalledTimes(2);
            expect(await world.db.get(
                'SELECT id FROM transactions WHERE user_id = ? AND event_id = ?',
                [world.data.users.first, eventId]
            )).toBeUndefined();
        });

        test('the expiry worker cascades a timed-out offer without removing its member', async () => {
            await world.createEvent('WorkerEvent', { max_attendees: 3, enable_waitlist: 1 });
            const eventId = world.data.events.WorkerEvent;
            await world.createUser('coach', { is_instructor: 1 });
            await world.createUser('leaving');
            await world.createUser('staying');
            await world.createUser('first');
            await world.createUser('second');
            await world.joinEvent('coach', 'WorkerEvent');
            await world.joinEvent('leaving', 'WorkerEvent');
            await world.joinEvent('staying', 'WorkerEvent');
            await world.db.run(
                'INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?), (?, ?)',
                [eventId, world.data.users.first, eventId, world.data.users.second]
            );
            const sendEmail = vi.spyOn(EmailManager.getInstance(), 'sendTemplatedEmail').mockResolvedValue();

            await world.as('leaving').post(`/api/event/${eventId}/leave`);
            const firstOffer = await world.db.get(
                'SELECT id FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.first]
            );
            await world.db.run(
                'UPDATE event_waiting_list SET offer_expires_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ?',
                [firstOffer.id]
            );

            const job = new WaitlistOfferJob(world.db);
            await job.checkExpiredOffers();

            expect(await world.db.get(
                'SELECT id FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.first]
            )).toBeDefined();
            expect((await world.db.get(
                'SELECT offer_expired_at FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.first]
            )).offer_expired_at).toBeTruthy();
            expect((await world.db.get(
                'SELECT offer_token FROM event_waiting_list WHERE event_id = ? AND user_id = ?',
                [eventId, world.data.users.second]
            )).offer_token).toBeTruthy();
            expect(sendEmail).toHaveBeenCalledTimes(2);
        });
    });

    describe('Admin waitlist controls', () => {
        test('event managers can add, reorder, and remove waitlist members', async () => {
            await world.createRole('Admin', ['event.manage.all']);
            await world.createUser('admin', {}, ['Admin']);
            await world.createUser('first');
            await world.createUser('second');
            await world.createUser('third');
            await world.createEvent('ManagedEvent', { difficulty_level: 1 });
            const eventId = world.data.events.ManagedEvent;
            await world.db.run('INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)', [eventId, world.data.users.first]);
            await world.db.run('INSERT INTO event_waiting_list (event_id, user_id) VALUES (?, ?)', [eventId, world.data.users.second]);

            const unauthorized = await world.as('user').get(`/api/admin/event/${eventId}/waitlist`);
            expect(unauthorized.statusCode).toBe(403);

            const reorder = await world.as('admin').put(`/api/admin/event/${eventId}/waitlist/order`, {
                userIds: [world.data.users.second, world.data.users.first]
            });
            expect(reorder.statusCode).toBe(200);

            const add = await world.as('admin').post(`/api/admin/event/${eventId}/waitlist`, { userId: world.data.users.third });
            expect(add.statusCode).toBe(201);
            const list = await world.as('admin').get(`/api/admin/event/${eventId}/waitlist`);
            expect(JSON.parse(list.body).waitlist.map(member => member.id)).toEqual([
                world.data.users.second,
                world.data.users.first,
                world.data.users.third
            ]);

            const remove = await world.as('admin').delete(`/api/admin/event/${eventId}/waitlist/${world.data.users.third}`);
            expect(remove.statusCode).toBe(200);
        });
    });
});
