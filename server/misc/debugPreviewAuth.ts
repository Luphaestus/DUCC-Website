import { createHash } from 'node:crypto';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { DatabaseWrapper } from '../db/db.js';

const EVENT_READ_ROUTES = new Set([
    '',
    '/attendees',
    '/canJoin',
    '/coachCount',
    '/isAttending',
    '/isOnWaitlist',
    '/isPaying',
    '/waitlist'
]);

function isAllowedPreviewRequest(method: string, pathname: string, eventId: number): boolean {
    if (method === 'GET') {
        if (pathname === '/api/exec' ||
            pathname === '/api/auth/status' ||
            pathname === '/api/user/debt-status' ||
            pathname === '/api/user/debt-contact' ||
            pathname === '/api/elections/current' ||
            pathname === '/api/forms' ||
            pathname === '/api/keys/me' ||
            pathname === '/api/quotes/random' ||
            pathname === '/api/notifications/vapid-key' ||
            pathname === '/api/user/tags' ||
            pathname === '/api/user/swims/leaderboard' ||
            pathname === '/api/users/me/emails' ||
            pathname === '/api/notifications/settings' ||
            pathname === '/api/auth/passkeys' ||
            /^\/api\/user\/elements\/[a-zA-Z0-9_,]+$/.test(pathname) ||
            /^\/api\/globals\/(ClubLogo|MinMoney|DebtTimeoutDays|AllowFreeSignupsInDebt|MembershipCost)$/.test(pathname)) {
            return true;
        }

        const eventRoute = pathname.match(/^\/api\/event\/(\d+)(.*)$/);
        return !!eventRoute &&
            Number(eventRoute[1]) === eventId &&
            EVENT_READ_ROUTES.has(eventRoute[2]);
    }

    if (method === 'POST') {
        const eventRoute = pathname.match(/^\/api\/event\/(\d+)(\/.*)$/);
        return !!eventRoute &&
            Number(eventRoute[1]) === eventId &&
            new Set(['/attend', '/leave', '/waitlist/accept', '/waitlist/join', '/waitlist/leave']).has(eventRoute[2]);
    }

    return false;
}

export function installDebugPreviewAuthHook(app: FastifyInstance, db: DatabaseWrapper): void {
    app.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
        if (!request.url.startsWith('/api')) return;
        const tokenHeader = request.headers['x-ducc-debug-preview'];
        if (tokenHeader === undefined) return;
        if (typeof tokenHeader !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHeader)) {
            return reply.status(401).send({ message: 'Invalid debug preview token.' });
        }

        const pathname = request.url.split('?')[0];
        const tokenHash = createHash('sha256').update(tokenHeader).digest('hex');
        const preview = await db.get(
            `SELECT t.scenario_id, t.user_id, s.event_id,
                    u.id, u.email, u.first_name, u.last_name, u.is_member, u.is_instructor
             FROM debug_preview_tokens t
             JOIN debug_scenarios s ON s.id = t.scenario_id
             JOIN debug_scenario_users su ON su.scenario_id = s.id AND su.user_id = t.user_id
             JOIN users u ON u.id = t.user_id
             WHERE t.token_hash = ? AND t.expires_at > NOW() AND s.expires_at > NOW()`,
            [tokenHash]
        );
        if (!preview) return reply.status(401).send({ message: 'Debug preview token has expired.' });
        if (!preview.event_id || !isAllowedPreviewRequest(request.method, pathname, Number(preview.event_id))) {
            return reply.status(403).send({ message: 'This action is not available in a debug member preview.' });
        }

        const authRequest = request as any;
        authRequest.user = {
            id: Number(preview.user_id),
            email: preview.email,
            first_name: preview.first_name,
            last_name: preview.last_name,
            is_member: preview.is_member,
            is_instructor: preview.is_instructor
        };
        authRequest.debugPreview = {
            scenarioId: preview.scenario_id,
            eventId: Number(preview.event_id),
            userId: Number(preview.user_id)
        };
        authRequest.isAuthenticated = () => true;
    });
}
