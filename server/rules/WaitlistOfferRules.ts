const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

export function getWaitlistOfferExpiry(eventStart: Date | string, now = new Date()): Date | null {
    const start = eventStart instanceof Date ? eventStart : new Date(eventStart);
    const timeUntilStart = start.getTime() - now.getTime();
    if (!Number.isFinite(timeUntilStart) || timeUntilStart <= 0) return null;

    const offerWindow = timeUntilStart > 4 * DAY
        ? 24 * HOUR
        : timeUntilStart > DAY
            ? 6 * HOUR
            : 30 * MINUTE;

    return new Date(Math.min(now.getTime() + offerWindow, start.getTime()));
}
