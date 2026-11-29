import { DatabaseWrapper } from '../db/db.js';
import DebugScenarioDB from '../db/debugScenarioDB.js';
import Logger from './Logger.js';

export class DebugScenarioCleanupJob {
    private interval: NodeJS.Timeout | null = null;

    constructor(private db: DatabaseWrapper) {}

    start(): void {
        if (this.interval) return;
        this.interval = setInterval(() => {
            DebugScenarioDB.deleteExpired(this.db)
                .catch(error => Logger.error('[DebugScenarioCleanupJob] Cleanup failed:', error));
        }, 60 * 60 * 1000);
        DebugScenarioDB.deleteExpired(this.db)
            .catch(error => Logger.error('[DebugScenarioCleanupJob] Initial cleanup failed:', error));
    }

    stop(): void {
        if (!this.interval) return;
        clearInterval(this.interval);
        this.interval = null;
    }
}
