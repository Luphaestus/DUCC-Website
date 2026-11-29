import { describe, expect, it } from "vitest";
import { getWaitlistOfferExpiry } from "../../server/rules/WaitlistOfferRules.js";

describe("waitlist offer deadlines", () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    const day = 24 * 60 * 60 * 1000;

    it.each([
        ["more than four days away", 5 * day, 24 * 60 * 60 * 1000],
        ["exactly four days away", 4 * day, 6 * 60 * 60 * 1000],
        ["between one and four days away", 3 * day, 6 * 60 * 60 * 1000],
        ["exactly one day away", day, 30 * 60 * 1000],
        ["less than one day away", 12 * 60 * 60 * 1000, 30 * 60 * 1000]
    ] as const)("uses the correct response window when the event is %s", (_label, timeUntilStart, responseWindow) => {
        const eventStart = new Date(now.getTime() + timeUntilStart);
        expect(getWaitlistOfferExpiry(eventStart, now)?.getTime()).toBe(now.getTime() + responseWindow);
    });

    it("never sets a deadline after the event starts", () => {
        const eventStart = new Date(now.getTime() + 10 * 60 * 1000);
        expect(getWaitlistOfferExpiry(eventStart, now)?.getTime()).toBe(eventStart.getTime());
    });

    it("does not create an offer for an event that has already started", () => {
        expect(getWaitlistOfferExpiry(new Date(now.getTime() - 1), now)).toBeNull();
    });
});
