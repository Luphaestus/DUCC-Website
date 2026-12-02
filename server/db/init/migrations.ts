import Logger from '../../misc/Logger.js';
import { DatabaseWrapper } from '../db.js';

export async function migrateNullableExpensePayer(db: DatabaseWrapper): Promise<void> {
    const columns = await db.all('SHOW COLUMNS FROM event_expenses');
    const payerColumn = columns.find(column => column.Field === 'user_id');
    if (!payerColumn) {
        throw new Error('event_expenses.user_id column is missing.');
    }

    if (payerColumn.Null !== 'YES') {
        await db.run('ALTER TABLE event_expenses MODIFY user_id INT NULL');
    }

    const updatedColumns = await db.all('SHOW COLUMNS FROM event_expenses');
    const updatedPayerColumn = updatedColumns.find(column => column.Field === 'user_id');
    if (updatedPayerColumn?.Null !== 'YES') {
        throw new Error('Failed to enable club-paid event expenses: event_expenses.user_id is still NOT NULL.');
    }

    if (payerColumn.Null !== 'YES') {
        Logger.info('Updated event expenses to support club-paid expenses.');
    }
}

export async function migrateEventExpenseAccounting(db: DatabaseWrapper): Promise<void> {
    const columns = await db.all('SHOW COLUMNS FROM event_expenses');
    const names = new Set(columns.map(column => column.Field));
    const addClubPaidAmount = !names.has('club_paid_amount');

    if (!names.has('share_type')) {
        await db.run("ALTER TABLE event_expenses ADD COLUMN share_type ENUM('shared', 'per_person') NOT NULL DEFAULT 'shared'");
    }

    if (addClubPaidAmount) {
        await db.run('ALTER TABLE event_expenses ADD COLUMN club_paid_amount DECIMAL(10, 2) NULL');
        await db.run('UPDATE event_expenses SET club_paid_amount = amount WHERE user_id IS NULL');
        Logger.info('Migrated existing club-paid expenses to the club outlay field.');
    }
}

export async function migrateDebtTimeout(db: DatabaseWrapper): Promise<void> {
    const columns = await db.all('SHOW COLUMNS FROM users');
    if (!columns.some(column => column.Field === 'debt_timeout_started_at')) {
        await db.run('ALTER TABLE users ADD COLUMN debt_timeout_started_at DATETIME NULL');
    }
}

export async function migrateWaitlistOffers(db: DatabaseWrapper): Promise<void> {
    const columns = await db.all('SHOW COLUMNS FROM event_waiting_list');
    const names = new Set(columns.map(column => column.Field));

    if (!names.has('queue_position')) {
        await db.run('ALTER TABLE event_waiting_list ADD COLUMN queue_position INT NULL');
    }
    if (!names.has('offer_token')) {
        await db.run('ALTER TABLE event_waiting_list ADD COLUMN offer_token CHAR(64) NULL');
    }
    if (!names.has('offered_at')) {
        await db.run('ALTER TABLE event_waiting_list ADD COLUMN offered_at DATETIME NULL');
    }
    if (!names.has('offer_expires_at')) {
        await db.run('ALTER TABLE event_waiting_list ADD COLUMN offer_expires_at DATETIME NULL');
    }
    if (!names.has('offer_expired_at')) {
        await db.run('ALTER TABLE event_waiting_list ADD COLUMN offer_expired_at DATETIME NULL');
    }

    const indexes = await db.all('SHOW INDEX FROM event_waiting_list');
    const indexNames = new Set(indexes.map(index => index.Key_name));
    if (!indexNames.has('idx_waitlist_queue')) {
        await db.run('ALTER TABLE event_waiting_list ADD INDEX idx_waitlist_queue (event_id, queue_position, id)');
    }
    if (!indexNames.has('idx_waitlist_offer')) {
        await db.run('ALTER TABLE event_waiting_list ADD INDEX idx_waitlist_offer (offer_token)');
    }
    if (!indexNames.has('idx_waitlist_expiry')) {
        await db.run('ALTER TABLE event_waiting_list ADD INDEX idx_waitlist_expiry (offer_expires_at, event_id)');
    }

    await db.run(
        `UPDATE event_waiting_list
         SET offer_token = NULL, offered_at = NULL, offer_expired_at = NOW()
         WHERE offer_token IS NOT NULL AND offer_expires_at IS NULL`
    );
}

export async function migrateEventStatus(db: DatabaseWrapper): Promise<void> {
    const columns = await db.all('SHOW COLUMNS FROM events');
    const statusColumn = columns.find(column => column.Field === 'status');
    if (statusColumn && /^enum\(/i.test(String(statusColumn.Type || ''))) {
        await db.run("ALTER TABLE events MODIFY COLUMN status VARCHAR(100) NOT NULL DEFAULT 'confirmed'");
        Logger.info('Updated events.status column to VARCHAR(100) to support custom statuses.');
    }
}

export async function migrateSchema(db: DatabaseWrapper): Promise<void> {
    await migrateNullableExpensePayer(db);
    await migrateEventExpenseAccounting(db);
    await migrateDebtTimeout(db);
    await migrateWaitlistOffers(db);
    await migrateEventStatus(db);
}
