import { FastifyInstance } from 'fastify';
import EventsDB from '../../db/eventsDB.js';
import AdminEventsDB from '../../db/adminEventsDB.js';
import { DatabaseWrapper } from '../../db/db.js';
import check from '../../misc/authentication.js';
import { Permissions } from '../../misc/permissions.js';
import { EmailManager } from '../../emails/EmailManager.js';
import Logger from '../../misc/Logger.js';

export function registerAdminEventBulkRoutes(app: FastifyInstance, db: DatabaseWrapper): void {
    app.post<{ Params: { id: string }; Body: { start?: string; end?: string } }>('/api/admin/event/:id/duplicate', { preHandler: [check('perm:event.write.all | perm:event.manage.all | perm:event.write.scoped | perm:event.manage.scoped')] }, async (request: any, reply) => {
        const id = parseInt(request.params.id);
        if (!await Permissions.canManageEvent(db, request.user.id, id)) {
            return reply.status(403).send({ message: 'Not authorized for this event' });
        }

        try {
            const originalRes = await EventsDB.getEventByIdAdmin(db, id);
            if (originalRes.isError()) return originalRes.getResponse(reply);
            const original = originalRes.getData();
            const rawOriginal = await EventsDB.getEventById(db, id);

            const newData = {
                ...original,
                title: `Copy of ${original.title}`,
                status: 'pending',
                visible_at: null,
                start: request.body?.start || rawOriginal.start,
                end: request.body?.end || rawOriginal.end,
                image_id: rawOriginal.image_id,
                tags: original.tags.map((tag: any) => tag.id)
            };
            delete newData.id;
            delete newData.image_url;
            delete newData.attendee_count;
            delete newData.is_attending;
            delete newData.can_attend;

            const createRes = await EventsDB.createEvent(db, newData);
            return createRes.getResponse(reply);
        } catch (error: any) {
            return reply.status(500).send({ message: error.message });
        }
    });

    app.post<{ Body: { sourceDate: string; targetDate: string } }>('/api/admin/events/duplicate-week', { preHandler: [check('perm:event.write.all | perm:event.manage.all')] }, async (request: any, reply) => {
        const { sourceDate, targetDate } = request.body;
        if (!sourceDate || !targetDate) return reply.status(400).send({ message: 'Missing dates' });

        try {
            const source = new Date(sourceDate);
            const target = new Date(targetDate);
            const sourceMonday = new Date(source);
            sourceMonday.setDate(source.getDate() - (source.getDay() === 0 ? 6 : source.getDay() - 1));
            sourceMonday.setHours(0, 0, 0, 0);

            const targetMonday = new Date(target);
            targetMonday.setDate(target.getDate() - (target.getDay() === 0 ? 6 : target.getDay() - 1));
            targetMonday.setHours(0, 0, 0, 0);

            const sourceSunday = new Date(sourceMonday);
            sourceSunday.setDate(sourceMonday.getDate() + 6);
            sourceSunday.setHours(23, 59, 59, 999);

            const eventsToCopy = await AdminEventsDB.getEventsForWeek(db, sourceMonday, sourceSunday);
            const weekOffset = targetMonday.getTime() - sourceMonday.getTime();
            let copiedCount = 0;

            for (const event of eventsToCopy) {
                const newStart = new Date(new Date(event.start).getTime() + weekOffset);
                const newEnd = new Date(new Date(event.end).getTime() + weekOffset);
                const newRefundCutoff = event.upfront_refund_cutoff
                    ? new Date(new Date(event.upfront_refund_cutoff).getTime() + weekOffset)
                    : null;

                const newData = {
                    ...event,
                    start: newStart,
                    end: newEnd,
                    upfront_refund_cutoff: newRefundCutoff,
                    status: 'pending',
                    visible_at: null,
                    costs_released: 0
                };
                delete newData.id;
                delete newData.created_at;
                delete newData.updated_at;

                const tags = await AdminEventsDB.getEventTagIds(db, event.id);
                const result = await EventsDB.createEvent(db, { ...newData, tags });
                if (!result.isError()) copiedCount++;
            }

            return reply.send({ message: `Staged ${copiedCount} events for the week of ${targetMonday.toLocaleDateString()}.` });
        } catch (error: any) {
            return reply.status(500).send({ message: error.message });
        }
    });

    app.post('/api/admin/events/publish-staged', { preHandler: [check('perm:event.write.all | perm:event.manage.all')] }, async (_request: any, reply) => {
        try {
            const pendingEvents = await AdminEventsDB.getPendingEvents(db);
            const publishedCount = await AdminEventsDB.publishPendingEvents(db);

            if (publishedCount > 0 && pendingEvents.length > 0) {
                const EventHub = (await import('../../misc/EventHub.js')).default;
                EventHub.broadcast('event_update', { action: 'bulk_published' });

                let eventListHtml = '';
                for (const event of pendingEvents) {
                    const date = new Date(event.start);
                    const dayName = date.toLocaleDateString('en-GB', { weekday: 'long' });
                    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
                    const location = event.location || 'TBA';

                    eventListHtml += `
                        <tr>
                            <td style="padding: 16px; border-bottom: 1px solid #e5e7eb;">
                                <strong style="color: #7E317B; display: block; font-size: 18px; margin-bottom: 4px;">${dayName} - ${event.title}</strong>
                                <span style="color: #6b7280; font-size: 14px;">${time} - ${location}</span>
                            </td>
                        </tr>
                    `;
                }

                const users = await AdminEventsDB.getMemberEmails(db);
                const emailManager = EmailManager.getInstance();

                Promise.all(users.map(async user => {
                    try {
                        await emailManager.sendTemplatedEmail(
                            user.email,
                            'Weekly Update - DUCC',
                            'weekly_update',
                            { event_list: eventListHtml }
                        );
                    } catch (error) {
                        Logger.error(`Failed to send weekly update to ${user.email}`, error);
                    }
                })).then(() => Logger.info(`Sent weekly update to ${users.length} members.`));
            }

            return reply.send({ message: `${publishedCount} events published.` });
        } catch (error: any) {
            return reply.status(500).send({ message: error.message });
        }
    });
}
