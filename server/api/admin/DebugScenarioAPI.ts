import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { DatabaseWrapper } from '../../db/db.js';
import DebugScenarioDB, { DebugScenarioType } from '../../db/debugScenarioDB.js';
import { Permissions } from '../../misc/permissions.js';

const DEBUG_ADMIN_EMAIL = 'admin@durham.ac.uk';

async function hasFullPermissions(db: DatabaseWrapper, userId: number): Promise<boolean> {
    const [allPermissions, grantedPermissions] = await Promise.all([
        db.all('SELECT slug FROM permissions'),
        db.all(
            `SELECT DISTINCT p.slug
             FROM (
                 SELECT permission_id FROM user_roles ur
                 JOIN role_permissions rp ON rp.role_id = ur.role_id
                 WHERE ur.user_id = ?
                 UNION
                 SELECT permission_id FROM user_permissions WHERE user_id = ?
             ) granted
             JOIN permissions p ON p.id = granted.permission_id`,
            [userId, userId]
        )
    ]);
    if (allPermissions.length === 0) return false;

    const effectivePermissions = new Set<string>();
    for (const { slug } of grantedPermissions) {
        for (const implied of Permissions.getImplyingPermissions(slug)) {
            effectivePermissions.add(implied);
        }
    }

    return allPermissions.every(({ slug }: { slug: string }) => effectivePermissions.has(slug));
}

async function requireDebugAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const authRequest = request as any;
    if (!authRequest.isAuthenticated?.() || !authRequest.user) {
        await reply.status(401).send({ message: 'Authentication required.' });
        return;
    }
    if (String(authRequest.user.email).trim().toLowerCase() !== DEBUG_ADMIN_EMAIL ||
        !await hasFullPermissions(authRequest.db, Number(authRequest.user.id))) {
        await reply.status(403).send({ message: 'Scenario tools require the designated account and full permissions.' });
    }
}

export default class DebugScenarioAPI {
    constructor(private app: FastifyInstance, private db: DatabaseWrapper) {}

    registerRoutes(): void {
        this.app.get('/api/admin/debug/scenarios', { preHandler: [requireDebugAdmin] }, async (request: any) => {
            return { scenarios: await DebugScenarioDB.list(this.db, Number(request.user.id)) };
        });

        this.app.post<{ Body: { type?: unknown } }>(
            '/api/admin/debug/scenarios',
            { preHandler: [requireDebugAdmin] },
            async (request, reply) => {
                if (!DebugScenarioDB.hasScenarioType(request.body?.type)) {
                    return reply.status(400).send({ message: 'Choose a supported scenario type.' });
                }
                const scenario = await DebugScenarioDB.create(
                    this.db,
                    Number((request as any).user.id),
                    request.body.type as DebugScenarioType
                );
                return reply.status(201).send({ scenario });
            }
        );

        this.app.post<{ Params: { id: string }; Body: { alias?: string; view?: string } }>(
            '/api/admin/debug/scenarios/:id/preview',
            { preHandler: [requireDebugAdmin] },
            async (request: any, reply) => {
                const alias = typeof request.body?.alias === 'string' ? request.body.alias : 'viewer';
                const view = request.body?.view === 'exec' || request.body?.view === 'profile'
                    ? request.body.view
                    : 'event';
                const preview = await DebugScenarioDB.issuePreviewToken(
                    this.db,
                    request.params.id,
                    Number(request.user.id),
                    alias,
                    view
                );
                if (!preview) return reply.status(404).send({ message: 'Scenario or fixture member not found.' });
                return reply.send(preview);
            }
        );

        this.app.post<{
            Params: { id: string; alias: string };
            Body: { roleIds?: unknown; permissionIds?: unknown };
        }>(
            '/api/admin/debug/scenarios/:id/users/:alias/access',
            { preHandler: [requireDebugAdmin] },
            async (request: any, reply) => {
                const roleIds = normalizeIds(request.body?.roleIds);
                const permissionIds = normalizeIds(request.body?.permissionIds);
                if (!roleIds || !permissionIds) {
                    return reply.status(400).send({ message: 'Role and permission IDs must be arrays of positive integers.' });
                }
                try {
                    const updated = await DebugScenarioDB.configureUserAccess(
                        this.db,
                        request.params.id,
                        Number(request.user.id),
                        request.params.alias,
                        roleIds,
                        permissionIds
                    );
                    if (!updated) return reply.status(404).send({ message: 'Scenario or fixture member not found.' });
                    return reply.send({ message: 'Synthetic member access updated.' });
                } catch (error) {
                    return reply.status(400).send({
                        message: error instanceof Error ? error.message : 'Could not update synthetic member access.'
                    });
                }
            }
        );

        this.app.post<{ Params: { id: string }; Body: { daysRemaining?: unknown } }>(
            '/api/admin/debug/scenarios/:id/debt-timeout',
            { preHandler: [requireDebugAdmin] },
            async (request: any, reply) => {
                const daysRemaining = request.body?.daysRemaining;
                if (!Number.isInteger(daysRemaining) || Number(daysRemaining) < 0 || Number(daysRemaining) > 30) {
                    return reply.status(400).send({ message: 'daysRemaining must be a whole number from 0 to 30.' });
                }
                const updated = await DebugScenarioDB.setDebtDaysRemaining(
                    this.db,
                    request.params.id,
                    Number(request.user.id),
                    Number(daysRemaining)
                );
                if (!updated) return reply.status(404).send({ message: 'Debt scenario not found.' });
                return reply.send({ message: 'Synthetic member deadline updated.' });
            }
        );

        this.app.post<{ Params: { id: string } }>(
            '/api/admin/debug/scenarios/:id/expire-offer',
            { preHandler: [requireDebugAdmin] },
            async (request: any, reply) => {
                const expired = await DebugScenarioDB.expireNextOffer(
                    this.db,
                    request.params.id,
                    Number(request.user.id)
                );
                if (!expired) return reply.status(409).send({ message: 'There is no active offer to expire.' });
                return reply.send({ message: 'Offer expired and the next eligible fixture member was offered a place.' });
            }
        );

        this.app.delete<{ Params: { id: string } }>(
            '/api/admin/debug/scenarios/:id',
            { preHandler: [requireDebugAdmin] },
            async (request: any, reply) => {
                const deleted = await DebugScenarioDB.delete(
                    this.db,
                    request.params.id,
                    Number(request.user.id)
                );
                if (!deleted) return reply.status(404).send({ message: 'Scenario not found.' });
                return reply.send({ message: 'Scenario fixtures removed.' });
            }
        );
    }
}

function normalizeIds(value: unknown): number[] | null {
    if (!Array.isArray(value) || value.some(id => !Number.isInteger(id) || Number(id) <= 0)) return null;
    return [...new Set(value as number[])];
}
