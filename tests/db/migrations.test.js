import { describe, expect, it, vi } from 'vitest';
import { migrateDebtTimeout, migrateEventExpenseAccounting, migrateNullableExpensePayer, migrateSchema, migrateWaitlistOffers } from '../../server/db/init/migrations.js';
import { ensureSchema } from '../../server/db/init/tables.js';

describe('database migrations', () => {
    it('makes event expense payers nullable for club-paid expenses', async () => {
        const db = {
            all: vi.fn()
                .mockResolvedValueOnce([{ Field: 'user_id', Null: 'NO' }])
                .mockResolvedValueOnce([{ Field: 'user_id', Null: 'YES' }]),
            run: vi.fn().mockResolvedValue({})
        };

        await migrateNullableExpensePayer(db);

        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_expenses MODIFY user_id INT NULL');
    });

    it('adds separate member charge and club outlay columns and migrates existing club costs', async () => {
        const db = {
            all: vi.fn().mockResolvedValue([{ Field: 'user_id' }, { Field: 'amount' }]),
            run: vi.fn().mockResolvedValue({})
        };

        await migrateEventExpenseAccounting(db);

        expect(db.run).toHaveBeenCalledWith(
            "ALTER TABLE event_expenses ADD COLUMN share_type ENUM('shared', 'per_person') NOT NULL DEFAULT 'shared'"
        );
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_expenses ADD COLUMN club_paid_amount DECIMAL(10, 2) NULL');
        expect(db.run).toHaveBeenCalledWith('UPDATE event_expenses SET club_paid_amount = amount WHERE user_id IS NULL');
    });

    it('adds the debt grace-period start timestamp when missing', async () => {
        const db = {
            all: vi.fn().mockResolvedValue([{ Field: 'debt_limit' }]),
            run: vi.fn().mockResolvedValue({})
        };

        await migrateDebtTimeout(db);

        expect(db.run).toHaveBeenCalledWith('ALTER TABLE users ADD COLUMN debt_timeout_started_at DATETIME NULL');
    });

    it('adds persistent queue order and secure offer fields to existing waitlists', async () => {
        const db = {
            all: vi.fn()
                .mockResolvedValueOnce([{ Field: 'id' }, { Field: 'event_id' }, { Field: 'user_id' }, { Field: 'joined_at' }])
                .mockResolvedValueOnce([]),
            run: vi.fn().mockResolvedValue({})
        };

        await migrateWaitlistOffers(db);

        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_waiting_list ADD COLUMN queue_position INT NULL');
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_waiting_list ADD COLUMN offer_token CHAR(64) NULL');
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_waiting_list ADD COLUMN offered_at DATETIME NULL');
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_waiting_list ADD COLUMN offer_expires_at DATETIME NULL');
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_waiting_list ADD COLUMN offer_expired_at DATETIME NULL');
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_waiting_list ADD INDEX idx_waitlist_queue (event_id, queue_position, id)');
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_waiting_list ADD INDEX idx_waitlist_offer (offer_token)');
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_waiting_list ADD INDEX idx_waitlist_expiry (offer_expires_at, event_id)');
        expect(db.run).toHaveBeenCalledWith(
            expect.stringContaining('WHERE offer_token IS NOT NULL AND offer_expires_at IS NULL')
        );
    });

    it('applies all compatibility migrations when starting against an existing schema', async () => {
        const db = {
            all: vi.fn()
                .mockResolvedValueOnce([{ Field: 'user_id', Null: 'NO' }])
                .mockResolvedValueOnce([{ Field: 'user_id', Null: 'YES' }])
                .mockResolvedValueOnce([{ Field: 'user_id' }, { Field: 'amount' }])
                .mockResolvedValueOnce([{ Field: 'debt_limit' }])
                .mockResolvedValueOnce([{ Field: 'id' }, { Field: 'user_id' }])
                .mockResolvedValueOnce([]),
            run: vi.fn().mockResolvedValue({})
        };

        await migrateSchema(db);

        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_expenses MODIFY user_id INT NULL');
        expect(db.run).toHaveBeenCalledWith(
            "ALTER TABLE event_expenses ADD COLUMN share_type ENUM('shared', 'per_person') NOT NULL DEFAULT 'shared'"
        );
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE event_expenses ADD COLUMN club_paid_amount DECIMAL(10, 2) NULL');
        expect(db.run).toHaveBeenCalledWith('ALTER TABLE users ADD COLUMN debt_timeout_started_at DATETIME NULL');
    });

    it('creates missing shared-finance tables before querying them at runtime', async () => {
        const db = {
            get: vi.fn(async (_query, [tableName]) => (
                ['shared_finance_records', 'shared_finance_members'].includes(tableName)
                    ? undefined
                    : { TABLE_NAME: tableName }
            )),
            exec: vi.fn().mockResolvedValue({}),
            all: vi.fn()
                .mockResolvedValueOnce([{ Field: 'user_id', Null: 'YES' }])
                .mockResolvedValueOnce([{ Field: 'user_id', Null: 'YES' }])
                .mockResolvedValueOnce([{ Field: 'user_id' }, { Field: 'share_type' }, { Field: 'club_paid_amount' }])
                .mockResolvedValueOnce([{ Field: 'debt_timeout_started_at' }])
                .mockResolvedValueOnce([{ Field: 'queue_position' }, { Field: 'offer_token' }, { Field: 'offered_at' }])
                .mockResolvedValueOnce([{ Key_name: 'idx_waitlist_queue' }, { Key_name: 'idx_waitlist_offer' }]),
            run: vi.fn().mockResolvedValue({})
        };

        await ensureSchema(db);

        const createdStatements = db.exec.mock.calls.map(([statement]) => statement).join('\n');
        expect(createdStatements).toContain('CREATE TABLE IF NOT EXISTS shared_finance_records');
        expect(createdStatements).toContain('CREATE TABLE IF NOT EXISTS shared_finance_members');
    });
});
