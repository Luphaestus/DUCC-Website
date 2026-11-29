import { EmailManager } from '../emails/EmailManager.js';
import WaitlistDB from '../db/waitlistDB.js';
import { DatabaseWrapper } from '../db/db.js';
import { buildTrustedPublicUrl } from './publicOrigin.js';

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]!);
}

export async function offerNextWaitlistPlace(db: DatabaseWrapper, eventId: number, newVacancy = false): Promise<void> {
    const result = await WaitlistDB.offer_next(db, eventId, newVacancy);
    if (result.isError() || !result.getData()) return;

    const offer = result.getData();
    const isDebugScenario = await db.get('SELECT 1 FROM debug_scenarios WHERE event_id = ?', [eventId]);
    if (isDebugScenario) return;

    const acceptUrl = buildTrustedPublicUrl(`/event/${eventId}?waitlistToken=${encodeURIComponent(offer.token)}`);
    await EmailManager.getInstance().sendTemplatedEmail(
        offer.email,
        `A place is available for ${offer.eventTitle} - DUCC`,
        'waitlist-offer',
        {
            firstName: escapeHtml(offer.firstName),
            eventTitle: escapeHtml(offer.eventTitle),
            expiresAt: escapeHtml(new Date(offer.expiresAt).toLocaleString('en-GB', {
                dateStyle: 'medium',
                timeStyle: 'short',
                timeZone: 'Europe/London'
            })),
            acceptUrl
        }
    );
}
