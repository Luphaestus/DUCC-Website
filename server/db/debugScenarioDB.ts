import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseWrapper } from './db.js';
import Globals from '../misc/globals.js';
import WaitlistDB from './waitlistDB.js';
import ExecDB from './execDB.js';
import { Permissions } from '../misc/permissions.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_TOKEN_LIFETIME_MS = 60 * 60 * 1000;

const definitions = {
    finished: { title: 'Just finished', startHours: -2, durationHours: 1, capacity: 8, viewerAttending: true },
    ongoing: { title: 'In progress', startHours: -0.5, durationHours: 2, capacity: 8, viewerAttending: true },
    'no-coach': { title: 'No coach', startDays: 4, capacity: 8, coach: false },
    full: { title: 'Full event', startDays: 5, capacity: 2, full: true, waitlistEnabled: true },
    unlimited: { title: 'No capacity limit', startDays: 5, capacity: 0 },
    upfront: { title: 'Upfront fee', startDays: 3, capacity: 8, upfrontCost: 15 },
    waitlist: { title: 'Waitlist is active', startDays: 3, capacity: 2, full: true, waitlist: true },
    'offer-10d': { title: 'Offer · 10 days out', startDays: 10, capacity: 3, waitlist: true, offer: true, upfrontCost: 18 },
    'offer-3d': { title: 'Offer · 3 days out', startDays: 3, capacity: 3, waitlist: true, offer: true, upfrontCost: 18 },
    'offer-1d': { title: 'Offer · 1 day out', startDays: 1, capacity: 3, waitlist: true, offer: true, upfrontCost: 18 },
    'debt-warning': { title: 'Debt warning', startDays: 3, capacity: 8, debtDaysRemaining: 3 },
    'debt-extension': { title: 'Debt deadline extension', startDays: 3, capacity: 8, debtDaysRemaining: 8 },
    'debt-blocked': { title: 'Debt restriction', startDays: 3, capacity: 8, debtDaysRemaining: 0 },
    'incomplete-info': { title: 'Incomplete member information', startDays: 3, capacity: 8, incompleteInfo: true },
    'no-free-sessions': { title: 'No free sessions', startDays: 3, capacity: 8, noFreeSessions: true },
    cancelled: { title: 'Cancelled event', startDays: 3, capacity: 8, cancelled: true }
} as const;

export type DebugScenarioType = keyof typeof definitions;

function personaName(type: DebugScenarioType, alias: string): { first_name: string; last_name: string } {
    if (alias === 'coach') return { first_name: 'Casey', last_name: 'Event coach' };
    if (alias === 'attendee') return { first_name: 'Jordan', last_name: 'Event attendee' };
    if (alias === 'waitlist2') return { first_name: 'Taylor', last_name: 'Next waitlisted member' };

    const personas: Record<DebugScenarioType, string> = {
        finished: 'Member at a finished event',
        ongoing: 'Member at an ongoing event',
        'no-coach': 'Member at an event without a coach',
        full: 'Member viewing a full event',
        unlimited: 'Member at an event without a capacity limit',
        upfront: 'Member viewing an event with an upfront fee',
        waitlist: 'Member on the waitlist',
        'offer-10d': 'Member offered a place with 10 days to respond',
        'offer-3d': 'Member offered a place with 6 hours to respond',
        'offer-1d': 'Member offered a place with 30 minutes to respond',
        'debt-warning': 'Member with a debt deadline in 3 days',
        'debt-extension': 'Member with an extended debt deadline (8 days)',
        'debt-blocked': 'Member whose debt deadline has expired',
        'incomplete-info': 'Member with incomplete safety information',
        'no-free-sessions': 'Non-member with no free sessions remaining',
        cancelled: 'Member viewing a cancelled event'
    };

    return { first_name: 'Alex', last_name: personas[type] };
}

function sqlDate(date: Date): string {
    return date.toISOString().slice(0, 19).replace('T', ' ');
}

function addDays(date: Date, days: number): Date {
    return new Date(date.getTime() + days * DAY_MS);
}

export default class DebugScenarioDB {
    static hasScenarioType(value: unknown): value is DebugScenarioType {
        return typeof value === 'string' && value in definitions;
    }

    static async create(db: DatabaseWrapper, creatorId: number, type: DebugScenarioType) {
        const definition = definitions[type];
        const id = randomUUID();
        const now = new Date();
        const start = new Date(now.getTime() + ('startHours' in definition
            ? definition.startHours * 60 * 60 * 1000
            : definition.startDays * DAY_MS));
        const end = new Date(start.getTime() + (('durationHours' in definition ? definition.durationHours : 2) * 60 * 60 * 1000));
        const expiresAt = addDays(now, 7);
        const title = `DEBUG ${id.slice(0, 8)} | ${definition.title}`;

        await db.transaction(async trx => {
            await trx.run(
                `INSERT INTO debug_scenarios (id, created_by, scenario_type, title, expires_at)
                 VALUES (?, ?, ?, ?, ?)`,
                [id, creatorId, type, title, sqlDate(expiresAt)]
            );

            const viewerId = await this.createUser(trx, id, type, 'viewer', {
                is_member: type !== 'no-free-sessions' ? 1 : 0,
                free_sessions: type === 'no-free-sessions' ? 0 : 3,
                filled_legal_info: type === 'incomplete-info' ? 0 : 1,
                debt_timeout_started_at: null
            });

            if (type.startsWith('debt-')) {
                const minMoney = new Globals().getFloat('MinMoney');
                const timeoutDays = Math.max(0, new Globals().getInt('DebtTimeoutDays'));
                const daysRemaining = 'debtDaysRemaining' in definition ? definition.debtDaysRemaining : 0;
                const startedAt = addDays(now, -(timeoutDays - daysRemaining));
                const amount = Math.min(minMoney - 50, -50);
                await trx.run(
                    `INSERT INTO transactions (user_id, amount, description, status, created_at)
                     VALUES (?, ?, ?, 'completed', ?)`,
                    [viewerId, amount, `DEBUG scenario: ${definition.title}`, sqlDate(now)]
                );
                await trx.run('UPDATE users SET debt_timeout_started_at = ? WHERE id = ?', [sqlDate(startedAt), viewerId]);
            }

            const coachId = 'coach' in definition && definition.coach === false
                ? null
                : await this.createUser(trx, id, type, 'coach', { is_instructor: 1 });
            const attendeeId = await this.createUser(trx, id, type, 'attendee');
            const secondWaitlistId = 'waitlist' in definition && definition.waitlist
                ? await this.createUser(trx, id, type, 'waitlist2')
                : null;

            const eventResult = await trx.run(
                `INSERT INTO events
                    (title, description, location, start, end, difficulty_level, max_attendees,
                     upfront_cost, enable_waitlist, signup_required, requires_coach, is_canceled, status)
                 VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 1, 1, ?, 'confirmed')`,
                [
                    title,
                    `Temporary database fixture for the ${definition.title} member-view scenario.`,
                    'Debug scenario',
                    sqlDate(start),
                    sqlDate(end),
                    definition.capacity,
                    'upfrontCost' in definition ? definition.upfrontCost : 0,
                    (('waitlistEnabled' in definition && definition.waitlistEnabled) ||
                        ('waitlist' in definition && definition.waitlist)) ? 1 : 0,
                    'cancelled' in definition && definition.cancelled ? 1 : 0
                ]
            );
            const eventId = eventResult.lastID;

            await trx.run('UPDATE debug_scenarios SET event_id = ? WHERE id = ?', [eventId, id]);

            if (coachId) await this.addAttendee(trx, eventId, coachId);
            if (('full' in definition && definition.full) || ('offer' in definition && definition.offer)) {
                await this.addAttendee(trx, eventId, attendeeId);
            }
            if ('viewerAttending' in definition && definition.viewerAttending) await this.addAttendee(trx, eventId, viewerId);
            if (!('full' in definition) && !('viewerAttending' in definition) && !('offer' in definition)) {
                await this.addAttendee(trx, eventId, attendeeId);
            }

            if ('waitlist' in definition && definition.waitlist) {
                await trx.run(
                    `INSERT INTO event_waiting_list (event_id, user_id, queue_position)
                     VALUES (?, ?, 1), (?, ?, 2)`,
                    [eventId, viewerId, eventId, secondWaitlistId]
                );
            }
        });

        if ('offer' in definition && definition.offer) {
            const { offerNextWaitlistPlace } = await import('../misc/waitlistOffers.js');
            await offerNextWaitlistPlace(db, Number((await db.get('SELECT event_id FROM debug_scenarios WHERE id = ?', [id])).event_id));
        }

        return this.get(db, id, creatorId);
    }

    private static async createUser(
        db: DatabaseWrapper,
        scenarioId: string,
        type: DebugScenarioType,
        alias: string,
        overrides: Record<string, unknown> = {}
    ): Promise<number> {
        const suffix = `${scenarioId.slice(0, 8)}-${alias}`;
        const identity = personaName(type, alias);
        const user = {
            email: `debug-${suffix}@scenario.invalid`,
            ...identity,
            is_member: 1,
            free_sessions: 3,
            filled_legal_info: 1,
            is_verified: 1,
            difficulty_level: 5,
            is_instructor: 0,
            ...overrides
        };
        const columns = Object.keys(user);
        const result = await db.run(
            `INSERT INTO users (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
            Object.values(user)
        );
        await db.run(
            'INSERT INTO debug_scenario_users (scenario_id, user_id, alias) VALUES (?, ?, ?)',
            [scenarioId, result.lastID, alias]
        );
        return result.lastID;
    }

    private static async addAttendee(db: DatabaseWrapper, eventId: number, userId: number): Promise<void> {
        await db.run(
            'INSERT INTO event_attendees (event_id, user_id, is_attending) VALUES (?, ?, 1)',
            [eventId, userId]
        );
    }

    static async list(db: DatabaseWrapper, creatorId: number) {
        const scenarios = await db.all(
            `SELECT id, scenario_type, title, event_id, created_at, expires_at
             FROM debug_scenarios
             WHERE created_by = ? AND expires_at > NOW()
             ORDER BY created_at DESC`,
            [creatorId]
        );
        for (const scenario of scenarios) {
            scenario.users = await db.all(
                `SELECT su.alias, su.user_id, u.first_name, u.last_name
                 FROM debug_scenario_users su JOIN users u ON u.id = su.user_id
                 WHERE su.scenario_id = ? ORDER BY su.alias`,
                [scenario.id]
            );
            for (const user of scenario.users) {
                user.role_ids = (await db.all(
                    'SELECT role_id FROM user_roles WHERE user_id = ? ORDER BY role_id',
                    [user.user_id]
                )).map(({ role_id }: { role_id: number }) => Number(role_id));
                user.permission_ids = (await db.all(
                    'SELECT permission_id FROM user_permissions WHERE user_id = ? ORDER BY permission_id',
                    [user.user_id]
                )).map(({ permission_id }: { permission_id: number }) => Number(permission_id));
            }
        }
        return scenarios;
    }

    static async get(db: DatabaseWrapper, id: string, creatorId: number) {
        const scenario = await db.get(
            `SELECT id, scenario_type, title, event_id, created_at, expires_at
             FROM debug_scenarios WHERE id = ? AND created_by = ? AND expires_at > NOW()`,
            [id, creatorId]
        );
        if (!scenario) return null;
        scenario.users = await db.all(
            `SELECT su.alias, su.user_id, u.first_name, u.last_name
             FROM debug_scenario_users su JOIN users u ON u.id = su.user_id
             WHERE su.scenario_id = ? ORDER BY su.alias`,
            [id]
        );
        for (const user of scenario.users) {
            user.role_ids = (await db.all(
                'SELECT role_id FROM user_roles WHERE user_id = ? ORDER BY role_id',
                [user.user_id]
            )).map(({ role_id }: { role_id: number }) => Number(role_id));
            user.permission_ids = (await db.all(
                'SELECT permission_id FROM user_permissions WHERE user_id = ? ORDER BY permission_id',
                [user.user_id]
            )).map(({ permission_id }: { permission_id: number }) => Number(permission_id));
        }
        return scenario;
    }

    static async configureUserAccess(
        db: DatabaseWrapper,
        scenarioId: string,
        creatorId: number,
        alias: string,
        roleIds: number[],
        permissionIds: number[]
    ): Promise<boolean> {
        const scenario = await this.get(db, scenarioId, creatorId);
        const fixture = scenario?.users.find((user: any) => user.alias === alias);
        if (!fixture) return false;

        const roles = roleIds.length
            ? await db.all(`SELECT id FROM roles WHERE id IN (${roleIds.map(() => '?').join(',')})`, roleIds)
            : [];
        const permissions = permissionIds.length
            ? await db.all(`SELECT id, slug FROM permissions WHERE id IN (${permissionIds.map(() => '?').join(',')})`, permissionIds)
            : [];
        if (roles.length !== roleIds.length ||
            permissions.length !== permissionIds.length ||
            Permissions.filterScopedPerms(permissions.map(({ slug }: { slug: string }) => slug)).length !== permissions.length) {
            throw new Error('Choose only existing roles and non-scoped permissions.');
        }

        await db.transaction(async trx => {
            await trx.run('DELETE FROM user_roles WHERE user_id = ?', [fixture.user_id]);
            for (const roleId of roleIds) {
                await trx.run('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [fixture.user_id, roleId]);
            }
            await trx.run('DELETE FROM user_permissions WHERE user_id = ?', [fixture.user_id]);
            for (const permissionId of permissionIds) {
                await trx.run('INSERT INTO user_permissions (user_id, permission_id) VALUES (?, ?)', [fixture.user_id, permissionId]);
            }
            await ExecDB.syncExecMember(trx, Number(fixture.user_id));
        });
        return true;
    }

    static async delete(db: DatabaseWrapper, id: string, creatorId?: number): Promise<boolean> {
        const scenario = await db.get(
            `SELECT id, event_id FROM debug_scenarios
             WHERE id = ? AND (? IS NULL OR created_by = ?)`,
            [id, creatorId ?? null, creatorId ?? null]
        );
        if (!scenario) return false;

        await db.transaction(async trx => {
            if (scenario.event_id) await trx.run('DELETE FROM events WHERE id = ?', [scenario.event_id]);
            await trx.run(
                `DELETE FROM exec_committee
                 WHERE user_id IN (SELECT user_id FROM debug_scenario_users WHERE scenario_id = ?)`,
                [id]
            );
            await trx.run(
                `DELETE FROM users
                 WHERE id IN (SELECT user_id FROM debug_scenario_users WHERE scenario_id = ?)`,
                [id]
            );
            await trx.run('DELETE FROM debug_scenarios WHERE id = ?', [id]);
        });
        return true;
    }

    static async issuePreviewToken(
        db: DatabaseWrapper,
        scenarioId: string,
        creatorId: number,
        alias: string,
        view: 'event' | 'exec' | 'profile' = 'event'
    ) {
        const scenario = await this.get(db, scenarioId, creatorId);
        if (!scenario) return null;
        const target = scenario.users.find((user: any) => user.alias === alias);
        if (!target) return null;

        const token = randomBytes(32).toString('hex');
        const tokenHash = createHash('sha256').update(token).digest('hex');
        const expiresAt = new Date(Date.now() + PREVIEW_TOKEN_LIFETIME_MS);
        await db.run(
            'DELETE FROM debug_preview_tokens WHERE scenario_id = ? AND user_id = ?',
            [scenarioId, target.user_id]
        );
        await db.run(
            'INSERT INTO debug_preview_tokens (token_hash, scenario_id, user_id, expires_at) VALUES (?, ?, ?, ?)',
            [tokenHash, scenarioId, target.user_id, sqlDate(expiresAt)]
        );

        let waitlistToken: string | null = null;
        const activeOffer = await db.get(
            `SELECT id FROM event_waiting_list
             WHERE event_id = ? AND user_id = ? AND offer_token IS NOT NULL AND offer_expires_at > NOW()`,
            [scenario.event_id, target.user_id]
        );
        if (activeOffer) {
            waitlistToken = randomBytes(32).toString('hex');
            await db.run(
                'UPDATE event_waiting_list SET offer_token = ? WHERE id = ?',
                [WaitlistDB.hash_offer_token(waitlistToken), activeOffer.id]
            );
        }

        return {
            token,
            eventId: Number(scenario.event_id),
            scenarioTitle: scenario.title,
            userName: `${target.first_name} ${target.last_name}`,
            persona: `${target.first_name} ${target.last_name}`,
            previewPath: view === 'exec'
                ? '/exec'
                : view === 'profile'
                    ? '/profile'
                    : `/event/${scenario.event_id}`,
            waitlistToken
        };
    }

    static async setDebtDaysRemaining(db: DatabaseWrapper, scenarioId: string, creatorId: number, daysRemaining: number) {
        const scenario = await this.get(db, scenarioId, creatorId);
        if (!scenario || !scenario.scenario_type.startsWith('debt-')) return false;
        const viewer = scenario.users.find((user: any) => user.alias === 'viewer');
        if (!viewer) return false;

        const timeoutDays = Math.max(0, new Globals().getInt('DebtTimeoutDays'));
        const startedAt = addDays(new Date(), -(timeoutDays - daysRemaining));
        await db.run(
            'UPDATE users SET debt_timeout_started_at = ? WHERE id = ?',
            [sqlDate(startedAt), viewer.user_id]
        );
        return true;
    }

    static async expireNextOffer(db: DatabaseWrapper, scenarioId: string, creatorId: number) {
        const scenario = await this.get(db, scenarioId, creatorId);
        if (!scenario || !scenario.event_id) return false;
        const activeOffer = await db.get(
            `SELECT id FROM event_waiting_list
             WHERE event_id = ? AND offer_token IS NOT NULL AND offer_expires_at > NOW()
             ORDER BY queue_position, id LIMIT 1`,
            [scenario.event_id]
        );
        if (!activeOffer) return false;
        await db.run(
            'UPDATE event_waiting_list SET offer_expires_at = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE id = ?',
            [activeOffer.id]
        );
        const expired = await WaitlistDB.expire_offer(db, Number(activeOffer.id));
        if (expired.getData()) {
            const { offerNextWaitlistPlace } = await import('../misc/waitlistOffers.js');
            await offerNextWaitlistPlace(db, Number(expired.getData()));
        }
        return true;
    }

    static async deleteExpired(db: DatabaseWrapper): Promise<void> {
        const expired = await db.all('SELECT id FROM debug_scenarios WHERE expires_at <= NOW()');
        for (const { id } of expired) await this.delete(db, id);
    }
}
