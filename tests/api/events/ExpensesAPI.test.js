import TestWorld from '../../utils/TestWorld.js';
import ExpensesAPI from '../../../server/api/ExpensesAPI.js';

describe('api/events/ExpensesAPI settlement access', () => {
    let world;

    beforeEach(async () => {
        world = new TestWorld();
        await world.setUp();
        await world.createUser('attendee');
        await world.createUser('otherAttendee');
        await world.createUser('outsider');
        const eventId = await world.createEvent('Released event');
        world.data.events.released = eventId;
        await world.joinEvent('attendee', 'Released event');
        await world.joinEvent('otherAttendee', 'Released event');
        await world.db.run('UPDATE events SET costs_released = 1 WHERE id = ?', [eventId]);
        await world.db.run(
            'INSERT INTO event_expenses (event_id, user_id, amount, description) VALUES (?, ?, ?, ?)',
            [eventId, world.data.users.attendee, 10, 'Shared supplies']
        );
        new ExpensesAPI(world.app, world.db).registerRoutes();
        await world.app.ready();
    });

    afterEach(async () => {
        await world.tearDown();
    });

    test('attendees see only their own settlement breakdown', async () => {
        const eventId = world.data.events.released;
        const res = await world.as('otherAttendee').get(`/api/events/${eventId}/settlement`);

        expect(res.statusCode).toBe(200);
        const summary = JSON.parse(res.body).data;
        expect(summary.breakdown).toHaveLength(1);
        expect(summary.breakdown[0].user_id).toBe(world.data.users.otherAttendee);
        expect(summary.breakdown[0].items).toEqual([
            expect.objectContaining({ description: 'Shared supplies', charged: 5, reimbursed: 0 })
        ]);
        expect(summary.expenses).toEqual([]);
        expect(summary).not.toHaveProperty('trips');
    });

    test('non-attendees cannot view a settlement', async () => {
        const res = await world.as('outsider').get(`/api/events/${world.data.events.released}/settlement`);
        expect(res.statusCode).toBe(403);
    });
});
