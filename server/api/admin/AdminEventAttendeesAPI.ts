import { FastifyInstance } from 'fastify';
import AdminEventsDB from '../../db/adminEventsDB.js';
import EventsDB from '../../db/eventsDB.js';
import AttendanceDB from '../../db/attendanceDB.js';
import WaitlistDB from '../../db/waitlistDB.js';
import { DatabaseWrapper } from '../../db/db.js';
import check from '../../misc/authentication.js';
import { Permissions } from '../../misc/permissions.js';
import { offerNextWaitlistPlace } from '../../misc/waitlistOffers.js';
import { EmailManager } from '../../emails/EmailManager.js';
import Logger from '../../misc/Logger.js';

export function registerAdminEventAttendeesRoutes(app: FastifyInstance, db: DatabaseWrapper): void {
    app.get<{ Params: { id: string } }>('/api/admin/event/:id/attendees', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        if (!Number.isInteger(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer.' });
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const status = await AttendanceDB.get_admin_event_attendees(db, eventId);
        if (status.isError()) return status.getResponse(reply);
        return reply.send({ attendees: status.getData() });
    });

    app.get<{ Params: { id: string } }>('/api/admin/event/:id/attendee-candidates', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        if (!Number.isInteger(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer.' });
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const status = await AttendanceDB.get_available_admin_attendees(db, eventId);
        if (status.isError()) return status.getResponse(reply);
        return reply.send({ users: status.getData() });
    });

    app.get<{ Params: { id: string } }>('/api/admin/event/:id/waitlist', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        if (!Number.isInteger(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer.' });
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const status = await WaitlistDB.get_waiting_list(db, eventId);
        if (status.isError()) return status.getResponse(reply);
        return reply.send({ waitlist: status.getData() });
    });

    app.get<{ Params: { id: string } }>('/api/admin/event/:id/waitlist-candidates', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        if (!Number.isInteger(eventId)) return reply.status(400).send({ message: 'Event ID must be an integer.' });
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const users = await AdminEventsDB.getWaitlistCandidates(db, eventId);
        return reply.send({ users });
    });

    app.post<{ Params: { id: string }; Body: { userId: number } }>('/api/admin/event/:id/waitlist', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        const userId = Number(request.body?.userId);
        if (!Number.isInteger(eventId) || !Number.isInteger(userId) || userId <= 0) {
            return reply.status(400).send({ message: 'Event and member IDs must be valid integers.' });
        }
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const status = await WaitlistDB.add_user(db, eventId, userId);
        if (!status.isError()) await offerNextWaitlistPlace(db, eventId);
        return status.getResponse(reply);
    });

    app.delete<{ Params: { id: string; userId: string } }>('/api/admin/event/:id/waitlist/:userId', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        const userId = parseInt(request.params.userId, 10);
        if (!Number.isInteger(eventId) || !Number.isInteger(userId)) {
            return reply.status(400).send({ message: 'Event and member IDs must be valid integers.' });
        }
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const status = await WaitlistDB.remove_user(db, eventId, userId);
        if (!status.isError()) await offerNextWaitlistPlace(db, eventId);
        return status.getResponse(reply);
    });

    app.put<{ Params: { id: string }; Body: { userIds: number[] } }>('/api/admin/event/:id/waitlist/order', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        const userIds = request.body?.userIds;
        if (!Number.isInteger(eventId) || !Array.isArray(userIds) || userIds.some(id => !Number.isInteger(id) || id <= 0)) {
            return reply.status(400).send({ message: 'A valid event ID and ordered member IDs are required.' });
        }
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const status = await WaitlistDB.reorder_users(db, eventId, userIds);
        return status.getResponse(reply);
    });

    app.post<{ Params: { id: string }; Body: { userId: number } }>('/api/admin/event/:id/attendees', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        const userId = Number(request.body?.userId);
        if (!Number.isInteger(eventId) || !Number.isInteger(userId) || userId <= 0) {
            return reply.status(400).send({ message: 'Event and member IDs must be valid integers.' });
        }
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const status = await AttendanceDB.admin_add_attendee(db, eventId, userId);
        if (!status.isError()) await WaitlistDB.close_offers_if_full(db, eventId);
        return status.getResponse(reply);
    });

    app.delete<{ Params: { id: string; userId: string } }>('/api/admin/event/:id/attendees/:userId', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        const userId = parseInt(request.params.userId, 10);
        if (!Number.isInteger(eventId) || !Number.isInteger(userId)) {
            return reply.status(400).send({ message: 'Event and member IDs must be valid integers.' });
        }
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        const status = await AttendanceDB.admin_remove_attendee(db, eventId, userId);
        if (!status.isError()) await offerNextWaitlistPlace(db, eventId, true);
        return status.getResponse(reply);
    });

    app.post<{ Params: { id: string }; Body: { subject: string; content: string } }>('/api/admin/event/:id/announcement', { preHandler: [check('perm:event.manage.all | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const eventId = parseInt(request.params.id, 10);
        const { subject, content } = request.body || {};
        if (!Number.isInteger(eventId) || !subject?.trim() || !content?.replace(/<[^>]*>/g, '').trim()) {
            return reply.status(400).send({ message: 'A valid event ID, subject, and message are required.' });
        }
        if (!await Permissions.canManageEvent(db, request.user.id, eventId)) {
            return reply.status(403).send({ message: 'You cannot manage this event.' });
        }

        try {
            const event = await AdminEventsDB.getEventTitle(db, eventId);
            if (!event) return reply.status(404).send({ message: 'Event not found.' });
            const recipients = await AdminEventsDB.getAnnouncementRecipients(db, eventId);
            const finalSubject = subject.trim().endsWith(' - DUCC') ? subject.trim() : `${subject.trim()} - DUCC`;
            const emailManager = EmailManager.getInstance();

            Promise.all(recipients.map(async recipient => {
                try {
                    await emailManager.sendTemplatedEmail(
                        recipient.email,
                        finalSubject,
                        'announcement',
                        { content, eventTitle: event.title }
                    );
                } catch (error) {
                    Logger.error('Failed to send event announcement email', error);
                }
            })).then(() => Logger.info(`Event announcement for ${eventId} sent to ${recipients.length} attendees.`));

            return reply.send({ message: `Announcement sending started for ${recipients.length} current attendees.` });
        } catch (error) {
            Logger.error(`Failed to send event announcement for event ${eventId}`, error);
            return reply.status(500).send({ message: 'Failed to send event announcement.' });
        }
    });

    app.get<{ Params: { id: string } }>('/api/admin/event/:id/attendees/csv', { preHandler: [check('perm:event.read.all | perm:event.manage.all | perm:event.read.scoped | perm:event.manage.scoped')] }, async (request, reply) => {
        try {
            const eventId = parseInt(request.params.id);
            const eventRes = await EventsDB.getEventByIdAdmin(db, eventId);
            if (eventRes.isError()) return eventRes.getResponse(reply);
            // @ts-ignore
            const event = eventRes.getData();

            const attendees = await AdminEventsDB.getAttendeesForExport(db, eventId);
            let csv = 'First Name,Last Name,Email,Status,Joined At\n';
            for (const attendee of attendees) {
                csv += `${attendee.first_name},${attendee.last_name},${attendee.email},${attendee.is_attending ? 'Attending' : 'Left'},${attendee.joined_at}\n`;
            }

            reply.header('Content-Type', 'text/csv');
            reply.header('Content-Disposition', `attachment; filename="attendees_event_${eventId}.csv"`);
            return reply.status(200).send(csv);
        } catch {
            return reply.status(500).send({ message: 'Export failed' });
        }
    });
}
