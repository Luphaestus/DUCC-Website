/**
 * eventsDB.test.js
 * 
 * Event DB tests.
 */

import TestWorld from '../utils/TestWorld.js';
import EventsDB from '../../server/db/eventsDB.js';
import TransactionsDB from '../../server/db/transactionDB.js';
import EventRules from '../../server/rules/EventRules.js';

describe('db/eventsDB', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
    });

    afterEach(async () => {
        await world.tearDown();
    });

    test('createEvent and getEventByIdAdmin lifecycle', async () => {
        const eventData = {
            title: 'Test Event',
            start: new Date().toISOString(),
            end: new Date().toISOString(),
            difficulty_level: 1,
            upfront_cost: 0
        };
        const result = await EventsDB.createEvent(world.db, eventData);
        expect(result.getStatus()).toBe(201);

        const eventRes = await EventsDB.getEventByIdAdmin(world.db, result.getData().id);
        expect(eventRes.getData().title).toBe('Test Event');
    });

    test('createEvent and updateEvent support custom status strings and visibility', async () => {
        const start = new Date(Date.now() + 3600000).toISOString();
        const end = new Date(Date.now() + 7200000).toISOString();
        const createRes = await EventsDB.createEvent(world.db, {
            title: 'Custom Status Event',
            start,
            end,
            difficulty_level: 1,
            upfront_cost: 0,
            status: 'High Water'
        });
        expect(createRes.getStatus()).toBe(201);
        const eventId = createRes.getData().id;

        const updateRes = await EventsDB.updateEvent(world.db, eventId, { status: 'Tentative', is_canceled: true });
        expect(updateRes.getStatus()).toBe(200);

        const updated = (await EventsDB.getEventByIdAdmin(world.db, eventId)).getData();
        expect(updated.status).toBe('Tentative');
        expect(updated.is_canceled).toBe(1);

        const rangeRes = await EventsDB.get_events_in_range(world.db, new Date(Date.now() - 3600000), new Date(Date.now() + 86400000), null);
        expect(rangeRes.getData().some((e) => e.id === eventId)).toBe(true);
    });

    /** Test cancelEvent refunds. */
    test('cancelEvent automatically refunds transactions and restores free sessions', async () => {
        await world.createUser('user', { is_member: 0, free_sessions: 1 });
        const userId = world.data.users['user'];

        const eventRes = await EventsDB.createEvent(world.db, {
            title: 'Paid Event',
            start: new Date().toISOString(),
            end: new Date().toISOString(),
            difficulty_level: 1,
            upfront_cost: 10.00
        });
        const eventId = eventRes.getData().id;

        // Simulate user enrollment and payment
        const txRes = await TransactionsDB.add_transaction(world.db, userId, -10.00, 'Payment', eventId);
        const transactionId = txRes.getData();
        await world.db.run('INSERT INTO event_attendees (event_id, user_id, payment_transaction_id) VALUES (?, ?, ?)', [eventId, userId, transactionId]);

        // Cancel the event
        const result = await EventsDB.cancelEvent(world.db, eventId);
        expect(result.getStatus()).toBe(200);

        // Refund transaction exists and balance is back to zero
        const balanceRes = await TransactionsDB.get_balance(world.db, userId);
        expect(balanceRes.getData()).toBe(0);

        // Consumed session credit is restored to the non-member
        const user = await world.db.get('SELECT free_sessions FROM users WHERE id = ?', [userId]);
        expect(user.free_sessions).toBe(2);
    });

    describe('Business Logic: signup_required vs max_attendees', () => {
        /** Test invalid capacity with no signup. */
        test('cannot create event with max_attendees > 0 if signup_required is false', async () => {
            const eventData = {
                title: 'Invalid Logic Event',
                start: new Date().toISOString(),
                end: new Date().toISOString(),
                difficulty_level: 1,
                max_attendees: 10,
                signup_required: false,
                upfront_cost: 0
            };
            const result = await EventsDB.createEvent(world.db, eventData);
            expect(result.getStatus()).toBe(400);
            expect(result.getMessage()).toBe('Max attendees cannot be set if signup is not required');
        });

        test('can create event with max_attendees = 0 if signup_required is false', async () => {
            const eventData = {
                title: 'Public Drop-in Event',
                start: new Date().toISOString(),
                end: new Date().toISOString(),
                difficulty_level: 1,
                max_attendees: 0,
                signup_required: false,
                upfront_cost: 0
            };
            const result = await EventsDB.createEvent(world.db, eventData);
            expect(result.getStatus()).toBe(201);
        });

        test('cannot update existing event to state with max_attendees > 0 and no signup', async () => {
            const eventData = {
                title: 'Initial Event',
                start: new Date().toISOString(),
                end: new Date().toISOString(),
                difficulty_level: 1,
                max_attendees: 0,
                signup_required: true,
                upfront_cost: 0
            };
            const createRes = await EventsDB.createEvent(world.db, eventData);
            const eventId = createRes.getData().id;

            const updateData = {
                ...eventData,
                max_attendees: 10,
                signup_required: false
            };
            const result = await EventsDB.updateEvent(world.db, eventId, updateData);
            expect(result.getStatus()).toBe(400);
        });

        /** Test signup requirement logic. */
        test('EventRules.canJoinEvent correctly blocks joining if signup_required is false', async () => {
            const eventData = {
                title: 'No Signup Event',
                start: new Date(Date.now() + 10000).toISOString(),
                end: new Date(Date.now() + 20000).toISOString(),
                difficulty_level: 1,
                max_attendees: 0,
                signup_required: false,
                upfront_cost: 0
            };
            const createRes = await EventsDB.createEvent(world.db, eventData);
            const eventId = createRes.getData().id;
            const event = (await EventsDB.getEventByIdAdmin(world.db, eventId)).getData();

            await world.createUser('user', { filled_legal_info: 1 });
            const user = (await world.db.get('SELECT * FROM users WHERE id = ?', [world.data.users['user']]));

            const result = await EventRules.canJoinEvent(world.db, event, user);
            expect(result.getStatus()).toBe(400);
            expect(result.getMessage()).toBe('Signup is not required for this event');
        });
    });
});