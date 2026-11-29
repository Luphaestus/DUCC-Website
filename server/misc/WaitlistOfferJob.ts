import { DatabaseWrapper } from '../db/db.js';
import WaitlistDB from '../db/waitlistDB.js';
import Logger from './Logger.js';
import { offerNextWaitlistPlace } from './waitlistOffers.js';

export class WaitlistOfferJob {
    private db: DatabaseWrapper;
    private interval: NodeJS.Timeout | null = null;
    private checking = false;

    constructor(db: DatabaseWrapper) {
        this.db = db;
    }

    start() {
        if (this.interval) return;
        this.interval = setInterval(() => {
            this.checkExpiredOffers().catch(error => Logger.error('[WaitlistOfferJob] Expiry check failed:', error));
        }, 30 * 1000);
        this.checkExpiredOffers().catch(error => Logger.error('[WaitlistOfferJob] Initial expiry check failed:', error));
        Logger.info('[WaitlistOfferJob] Background job started (30s interval)');
    }

    stop() {
        if (!this.interval) return;
        clearInterval(this.interval);
        this.interval = null;
    }

    async checkExpiredOffers() {
        if (this.checking) return;
        this.checking = true;
        try {
            const expired = await this.db.all(
                `SELECT id FROM event_waiting_list
                 WHERE offer_token IS NOT NULL AND offer_expires_at <= NOW()
                 ORDER BY offer_expires_at, id
                 LIMIT 100`
            );

            for (const offer of expired) {
                const result = await WaitlistDB.expire_offer(this.db, Number(offer.id));
                const eventId = result.getData();
                if (eventId) await offerNextWaitlistPlace(this.db, eventId);
            }
        } finally {
            this.checking = false;
        }
    }
}
