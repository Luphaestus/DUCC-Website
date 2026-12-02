/**
 * AdminStatsAPI.ts
 * 
 * Provides statistical data for the admin dashboard.
 */

import os from 'os';
import { FastifyInstance, FastifyReply } from 'fastify';
import { DatabaseWrapper } from '../../db/db.js';
import check from '../../misc/authentication.js';
import Logger from '../../misc/Logger.js';

export default class AdminStats {
    app: FastifyInstance;
    db: DatabaseWrapper;

    constructor(app: FastifyInstance, db: DatabaseWrapper) {
        this.app = app;
        this.db = db;
    }

    private parseYear(rawYear: unknown): number {
        const parsed = parseInt(String(rawYear || ''), 10);
        return Number.isFinite(parsed) && parsed >= 2000 && parsed <= 2100
            ? parsed
            : new Date().getFullYear();
    }

    private getLiveSystemSample() {
        const cpus = os.cpus() || [];
        const cpuCount = cpus.length || 1;
        const load1m = os.loadavg()[0] || 0;
        const cpuPercent = Math.min(100, Math.round((load1m / cpuCount) * 1000) / 10);

        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const memPercent = totalMem > 0
            ? Math.min(100, Math.round(((totalMem - freeMem) / totalMem) * 1000) / 10)
            : 0;

        return {
            cpu_usage: cpuPercent,
            memory_usage: memPercent
        };
    }

    registerRoutes() {
        /**
         * GET /api/admin/stats/years
         * Returns distinct years that have either events or transactions.
         */
        this.app.get('/api/admin/stats/years', { preHandler: [check('perm:user.manage | perm:event.manage.all | perm:transaction.manage')] }, async (request: any, reply: FastifyReply) => {
            try {
                const rows = await this.db.all(`
                    SELECT DISTINCT yr FROM (
                        SELECT YEAR(start) AS yr FROM events
                        UNION
                        SELECT YEAR(created_at) AS yr FROM transactions
                        UNION
                        SELECT YEAR(created_at) AS yr FROM swim_history
                    ) years
                    WHERE yr IS NOT NULL
                    ORDER BY yr DESC
                `);

                const currentYear = new Date().getFullYear();
                const yearList = rows.map((r: any) => Number(r.yr));
                if (!yearList.includes(currentYear)) {
                    yearList.unshift(currentYear);
                }

                return reply.send({ years: yearList });
            } catch (e: any) {
                Logger.error('Stats Years Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        /**
         * GET /api/admin/stats/summary
         * Returns high-level metrics for dashboard cards.
         */
        this.app.get('/api/admin/stats/summary', { preHandler: [check('perm:user.manage | perm:event.manage.all | perm:transaction.manage')] }, async (request: any, reply: FastifyReply) => {
            try {
                const [
                    memberCount,
                    totalBalance,
                    activeEvents
                ] = await Promise.all([
                    this.db.get(`SELECT COUNT(*) as count FROM users u
                                 WHERE u.is_member = 1
                                   AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = u.id)`),
                    this.db.get(`SELECT SUM(amount) as total FROM transactions t
                                 WHERE NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = t.user_id)`),
                    this.db.get(`SELECT COUNT(*) as count FROM events e
                                 WHERE e.start >= NOW() AND e.is_canceled = 0
                                   AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)`)
                ]);

                return reply.send({
                    members: memberCount?.count || 0,
                    club_balance: totalBalance?.total || 0,
                    upcoming_events: activeEvents?.count || 0
                });
            } catch (e: any) {
                Logger.error('Stats Summary Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        /**
         * GET /api/admin/stats/finance?year=2026
         * Yearly view: grouped by month (YYYY-MM) with top contributing events per month.
         * All-Time view: grouped by year (YYYY) so it's smooth and readable, with top events per year.
         */
        this.app.get('/api/admin/stats/finance', { preHandler: [check('perm:transaction.manage')] }, async (request: any, reply: FastifyReply) => {
            try {
                const year = this.parseYear(request.query?.year);

                const buildFinanceQueries = async (isYearly: boolean) => {
                    const txDateFilter = isYearly ? `AND YEAR(t.created_at) = ${year}` : '';
                    const periodExpr = isYearly
                        ? `DATE_FORMAT(t.created_at, '%Y-%m')`
                        : `CAST(YEAR(t.created_at) AS CHAR)`;

                    const [seriesRows, breakdownRows, eventContribRows] = await Promise.all([
                        this.db.all(`
                            SELECT 
                                ${periodExpr} AS period,
                                SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount) ELSE 0 END) AS member_spending,
                                SUM(CASE 
                                    WHEN t.amount < 0 AND (
                                        t.event_id IS NOT NULL 
                                        OR LOWER(COALESCE(t.description, '')) LIKE '%member%'
                                        OR LOWER(COALESCE(t.description, '')) LIKE '%sub%'
                                        OR LOWER(COALESCE(t.description, '')) LIKE '%trip%'
                                    ) THEN ABS(t.amount)
                                    WHEN t.amount > 0 AND (
                                        LOWER(COALESCE(t.description, '')) LIKE '%member%'
                                        OR LOWER(COALESCE(t.description, '')) LIKE '%sub%'
                                    ) THEN t.amount
                                    ELSE 0 
                                END) AS club_revenue,
                                SUM(CASE 
                                    WHEN t.amount < 0 AND t.event_id IS NOT NULL THEN ABS(t.amount)
                                    ELSE 0 
                                END) AS trip_revenue,
                                SUM(CASE 
                                    WHEN (t.amount < 0 AND t.event_id IS NULL AND (LOWER(COALESCE(t.description, '')) LIKE '%member%' OR LOWER(COALESCE(t.description, '')) LIKE '%sub%'))
                                      OR (t.amount > 0 AND (LOWER(COALESCE(t.description, '')) LIKE '%member%' OR LOWER(COALESCE(t.description, '')) LIKE '%sub%'))
                                    THEN ABS(t.amount)
                                    ELSE 0 
                                END) AS membership_revenue
                            FROM transactions t
                            WHERE t.status = 'completed'
                              ${txDateFilter}
                              AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = t.user_id)
                              AND (t.event_id IS NULL OR NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = t.event_id))
                            GROUP BY period
                            ORDER BY period ASC
                        `),
                        this.db.all(`
                            SELECT category, SUM(total) AS total
                            FROM (
                                SELECT 
                                    CASE
                                        WHEN t.event_id IS NOT NULL THEN 'Club Trips & Events'
                                        WHEN LOWER(COALESCE(t.description, '')) LIKE '%member%' OR LOWER(COALESCE(t.description, '')) LIKE '%sub%' THEN 'Memberships'
                                        WHEN LOWER(COALESCE(t.description, '')) LIKE '%pool%' OR LOWER(COALESCE(t.description, '')) LIKE '%swim%' THEN 'Pool Sessions'
                                        WHEN LOWER(COALESCE(t.description, '')) LIKE '%kit%' OR LOWER(COALESCE(t.description, '')) LIKE '%stash%' THEN 'Kit & Stash'
                                        ELSE 'Other Member Charges'
                                    END AS category,
                                    ABS(t.amount) AS total
                                FROM transactions t
                                WHERE t.status = 'completed'
                                  AND t.amount < 0
                                  ${txDateFilter}
                                  AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = t.user_id)
                                  AND (t.event_id IS NULL OR NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = t.event_id))
                            ) categorised
                            GROUP BY category
                            ORDER BY total DESC
                        `),
                        // Contributing events/sources per period for hover tooltips
                        this.db.all(`
                            SELECT period, title, SUM(amount) AS total
                            FROM (
                                SELECT 
                                    ${periodExpr} AS period,
                                    COALESCE(e.title, 
                                        CASE 
                                            WHEN LOWER(COALESCE(t.description, '')) LIKE '%member%' OR LOWER(COALESCE(t.description, '')) LIKE '%sub%' THEN 'Memberships'
                                            ELSE 'Other Charges'
                                        END
                                    ) AS title,
                                    ABS(t.amount) AS amount
                                FROM transactions t
                                LEFT JOIN events e ON t.event_id = e.id
                                WHERE t.status = 'completed'
                                AND t.amount < 0
                                ${txDateFilter}
                                AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = t.user_id)
                                AND (t.event_id IS NULL OR NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = t.event_id))
                            ) grouped_events
                            GROUP BY period, title
                            ORDER BY period ASC, total DESC
                        `)
                    ]);

                    // Group contributors by period
                    const contributorsMap = new Map<string, { title: string; amount: number }[]>();
                    for (const row of eventContribRows) {
                        const list = contributorsMap.get(row.period) || [];
                        list.push({ title: row.title, amount: Number(row.total || 0) });
                        contributorsMap.set(row.period, list);
                    }

                    const formattedSeries = seriesRows.map((r: any) => ({
                        period: String(r.period),
                        member_spending: Number(r.member_spending || 0),
                        club_revenue: Number(r.club_revenue || 0),
                        trip_revenue: Number(r.trip_revenue || 0),
                        membership_revenue: Number(r.membership_revenue || 0),
                        contributors: contributorsMap.get(String(r.period)) || []
                    }));

                    return {
                        series: formattedSeries,
                        breakdown: breakdownRows.map((r: any) => ({
                            category: r.category,
                            total: Number(r.total || 0)
                        }))
                    };
                };

                const [yearly, allTime] = await Promise.all([
                    buildFinanceQueries(true),
                    buildFinanceQueries(false)
                ]);

                return reply.send({
                    year,
                    yearly,
                    all_time: allTime
                });
            } catch (e: any) {
                Logger.error('Finance Stats Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        /**
         * GET /api/admin/stats/attendance?year=2026
         * Yearly view: grouped by month with contributing events per month.
         * All-Time view: grouped by year with contributing events per year.
         */
        this.app.get('/api/admin/stats/attendance', { preHandler: [check('perm:event.manage.all | perm:event.read.all')] }, async (request: any, reply: FastifyReply) => {
            try {
                const year = this.parseYear(request.query?.year);

                const buildAttendanceQueries = async (isYearly: boolean) => {
                    const eventFilter = isYearly ? `AND YEAR(e.start) = ${year}` : '';
                    const periodExpr = isYearly
                        ? `DATE_FORMAT(e.start, '%Y-%m')`
                        : `CAST(YEAR(e.start) AS CHAR)`;

                    const [monthlyRows, typesRows, eventContribRows] = await Promise.all([
                        this.db.all(`
                            SELECT 
                                ${periodExpr} as period,
                                COUNT(ea.id) as attendees
                            FROM event_attendees ea
                            JOIN events e ON ea.event_id = e.id
                            WHERE ea.is_attending = 1
                              AND e.is_canceled = 0
                              ${eventFilter}
                              AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)
                              AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = ea.user_id)
                            GROUP BY period
                            ORDER BY period ASC
                        `),
                        this.db.all(`
                            SELECT t.name, COUNT(DISTINCT e.id) as count
                            FROM events e
                            JOIN event_tags et ON e.id = et.event_id
                            JOIN tags t ON et.tag_id = t.id
                            WHERE e.is_canceled = 0
                              ${eventFilter}
                              AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)
                            GROUP BY t.id
                            ORDER BY count DESC
                            LIMIT 10
                        `),
                        this.db.all(`
                            SELECT 
                                ${periodExpr} AS period,
                                e.title,
                                COUNT(ea.id) AS attendees
                            FROM event_attendees ea
                            JOIN events e ON ea.event_id = e.id
                            WHERE ea.is_attending = 1
                              AND e.is_canceled = 0
                              ${eventFilter}
                              AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)
                              AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = ea.user_id)
                            GROUP BY period, e.id, e.title
                            ORDER BY period ASC, attendees DESC
                        `)
                    ]);

                    const contributorsMap = new Map<string, { title: string; count: number }[]>();
                    for (const row of eventContribRows) {
                        const list = contributorsMap.get(String(row.period)) || [];
                        list.push({ title: row.title, count: Number(row.attendees || 0) });
                        contributorsMap.set(String(row.period), list);
                    }

                    return {
                        monthly: monthlyRows.map((r: any) => ({
                            period: String(r.period),
                            attendees: Number(r.attendees || 0),
                            contributors: contributorsMap.get(String(r.period)) || []
                        })),
                        types: typesRows
                    };
                };

                const [yearly, allTime] = await Promise.all([
                    buildAttendanceQueries(true),
                    buildAttendanceQueries(false)
                ]);

                return reply.send({
                    year,
                    yearly,
                    all_time: allTime
                });
            } catch (e: any) {
                Logger.error('Attendance Stats Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        /**
         * GET /api/admin/stats/leaderboards?year=2026
         * Returns user-centric leaderboards & engagement metrics for both selected year and all-time.
         */
        this.app.get('/api/admin/stats/leaderboards', { preHandler: [check('perm:user.manage | perm:transaction.manage')] }, async (request: any, reply: FastifyReply) => {
            try {
                const year = this.parseYear(request.query?.year);

                const buildUserStats = async (isYearly: boolean) => {
                    const eventYearFilter = isYearly ? `AND YEAR(e.start) = ${year}` : '';
                    const swimYearFilter = isYearly ? `AND YEAR(sh.created_at) = ${year}` : '';
                    const txYearFilter = isYearly ? `AND YEAR(t.created_at) = ${year}` : '';
                    const quoteYearFilter = isYearly ? `AND YEAR(q.created_at) = ${year}` : '';

                    const [
                        mostActive,
                        mostSwims,
                        topSpenders,
                        mostQuoted,
                        engagementSummary
                    ] = await Promise.all([
                        this.db.all(`
                            SELECT u.id, u.first_name, u.last_name, COUNT(ea.id) as event_count
                            FROM users u
                            JOIN event_attendees ea ON u.id = ea.user_id
                            JOIN events e ON ea.event_id = e.id
                            WHERE ea.is_attending = 1
                              AND e.is_canceled = 0
                              ${eventYearFilter}
                              AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = u.id)
                              AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)
                            GROUP BY u.id
                            ORDER BY event_count DESC
                            LIMIT 5
                        `),
                        this.db.all(`
                            SELECT u.id, u.first_name, u.last_name,
                                   SUM(sh.count) as swim_count,
                                   SUM(sh.bootie_count) as bootie_count
                            FROM users u
                            JOIN swim_history sh ON u.id = sh.user_id
                            WHERE 1=1
                              ${swimYearFilter}
                              AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = u.id)
                            GROUP BY u.id
                            HAVING swim_count > 0 OR bootie_count > 0
                            ORDER BY swim_count DESC, bootie_count DESC
                            LIMIT 5
                        `),
                        this.db.all(`
                            SELECT u.id, u.first_name, u.last_name,
                                   SUM(ABS(t.amount)) as total_spent
                            FROM users u
                            JOIN transactions t ON u.id = t.user_id
                            WHERE t.status = 'completed'
                              AND t.amount < 0
                              ${txYearFilter}
                              AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = u.id)
                            GROUP BY u.id
                            ORDER BY total_spent DESC
                            LIMIT 5
                        `),
                        this.db.all(`
                            SELECT u.id, u.first_name, u.last_name,
                                   COUNT(q.id) as quote_count
                            FROM users u
                            JOIN quotes q ON u.id = q.quoted_user_id
                            WHERE q.visibility != 'hidden'
                              ${quoteYearFilter}
                              AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = u.id)
                            GROUP BY u.id
                            ORDER BY quote_count DESC
                            LIMIT 5
                        `),
                        this.db.get(`
                            SELECT
                                (SELECT COUNT(DISTINCT ea.user_id)
                                 FROM event_attendees ea
                                 JOIN events e ON ea.event_id = e.id
                                 WHERE ea.is_attending = 1 AND e.is_canceled = 0 ${eventYearFilter}
                                   AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = ea.user_id)
                                ) AS active_paddlers,
                                (SELECT ROUND(AVG(e.difficulty_level), 1)
                                 FROM event_attendees ea
                                 JOIN events e ON ea.event_id = e.id
                                 WHERE ea.is_attending = 1 AND e.is_canceled = 0 ${eventYearFilter}
                                   AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = ea.user_id)
                                ) AS avg_event_difficulty,
                                (SELECT COUNT(*)
                                 FROM event_attendees ea
                                 JOIN events e ON ea.event_id = e.id
                                 WHERE ea.is_attending = 0 AND ea.left_at >= DATE_SUB(e.start, INTERVAL 24 HOUR) ${eventYearFilter}
                                   AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = ea.user_id)
                                ) AS late_unsigns,
                                (SELECT COUNT(*)
                                 FROM users u
                                 WHERE u.is_instructor = 1
                                   AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = u.id)
                                ) AS instructor_count,
                                (SELECT COUNT(*)
                                 FROM users u
                                 WHERE u.first_aid_expiry IS NOT NULL AND u.first_aid_expiry >= CURDATE()
                                   AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = u.id)
                                ) AS first_aider_count
                        `)
                    ]);

                    return {
                        most_active: mostActive,
                        most_swims: mostSwims.map((r: any) => ({
                            ...r,
                            swim_count: Number(r.swim_count || 0),
                            bootie_count: Number(r.bootie_count || 0)
                        })),
                        top_spenders: topSpenders.map((r: any) => ({
                            ...r,
                            total_spent: Number(r.total_spent || 0)
                        })),
                        most_quoted: mostQuoted.map((r: any) => ({
                            ...r,
                            quote_count: Number(r.quote_count || 0)
                        })),
                        summary: {
                            active_paddlers: Number(engagementSummary?.active_paddlers || 0),
                            avg_event_difficulty: Number(engagementSummary?.avg_event_difficulty || 0),
                            late_unsigns: Number(engagementSummary?.late_unsigns || 0),
                            instructor_count: Number(engagementSummary?.instructor_count || 0),
                            first_aider_count: Number(engagementSummary?.first_aider_count || 0)
                        }
                    };
                };

                const [yearly, allTime] = await Promise.all([
                    buildUserStats(true),
                    buildUserStats(false)
                ]);

                return reply.send({
                    year,
                    yearly,
                    all_time: allTime
                });
            } catch (e: any) {
                Logger.error('Leaderboards Stats Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        /**
         * GET /api/admin/stats/system
         * Queries system_metrics directly + appends a live OS sample so charts are never stuck at 0.
         */
        this.app.get('/api/admin/stats/system', { preHandler: [check('perm:site.admin')] }, async (request: any, reply: FastifyReply) => {
            try {
                const hours = Math.max(1, Math.min(168, parseInt((request.query as any).hours || '24', 10) || 24));
                const rows = await this.db.all(
                    `SELECT cpu_usage, memory_usage, user_activity_count, timestamp
                     FROM system_metrics
                     WHERE timestamp >= DATE_SUB(NOW(), INTERVAL ? HOUR)
                     ORDER BY timestamp ASC`,
                    [hours]
                );

                const live = this.getLiveSystemSample();
                const history = rows.map((r: any) => ({
                    cpu_usage: Number(r.cpu_usage || 0),
                    memory_usage: Number(r.memory_usage || 0),
                    user_activity_count: Number(r.user_activity_count || 0),
                    timestamp: r.timestamp
                }));

                // Append current live reading so the chart always has an up-to-date point
                const latestPoint = {
                    cpu_usage: live.cpu_usage,
                    memory_usage: live.memory_usage,
                    user_activity_count: history.length > 0 ? history[history.length - 1].user_activity_count : 0,
                    timestamp: new Date().toISOString()
                };
                history.push(latestPoint);

                return reply.send({
                    history,
                    latest: latestPoint
                });
            } catch (e: any) {
                Logger.error('System Stats Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        this.app.get('/api/admin/stats/user/:id', { preHandler: [check('perm:user.manage | perm:transaction.manage')] }, async (request: any, reply: FastifyReply) => {
            try {
                const userId = parseInt(request.params.id);
                const [totalSpent, yearSpent, totalEvents, yearEvents, attendanceStats] = await Promise.all([
                    this.db.get('SELECT SUM(ABS(amount)) as val FROM transactions WHERE user_id = ? AND amount < 0 AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = ?)', [userId, userId]),
                    this.db.get('SELECT SUM(ABS(amount)) AS val FROM transactions WHERE user_id = ? AND amount < 0 AND created_at >= DATE_FORMAT( DATE_SUB(NOW(), INTERVAL IF(MONTH(NOW()) >= 10, 0, 1) YEAR), \'%Y-10-01 00:00:00\' ) AND NOT EXISTS ( SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = ? )', [userId, userId]),
                    this.db.get('SELECT COUNT(*) as val FROM event_attendees WHERE user_id = ? AND is_attending = 1 AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = event_attendees.event_id)', [userId]),
                    this.db.get('SELECT COUNT(*) as val FROM event_attendees ea JOIN events e ON ea.event_id = e.id WHERE ea.user_id = ? AND ea.is_attending = 1 AND YEAR(e.start) = YEAR(NOW()) AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)', [userId]),
                    this.db.get(`
                        SELECT 
                            COUNT(CASE WHEN is_attending = 1 THEN 1 END) as attended,
                            COUNT(CASE WHEN is_attending = 0 AND left_at >= DATE_SUB(e.start, INTERVAL 24 HOUR) THEN 1 END) as late_unsigns,
                            AVG(CASE WHEN is_attending = 1 THEN e.difficulty_level END) as avg_diff
                        FROM event_attendees ea
                        JOIN events e ON ea.event_id = e.id
                        WHERE ea.user_id = ? AND e.start < NOW()
                          AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)
                    `, [userId])
                ]);

                const total_spent = totalSpent?.val || 0;
                const total_events = totalEvents?.val || 0;
                const attended = attendanceStats?.attended || 0;
                const late_unsigns = attendanceStats?.late_unsigns || 0;
                const total_attempted = attended + late_unsigns;

                return reply.send({
                    finance: {
                        total_spent: total_spent,
                        year_spent: yearSpent?.val || 0,
                        avg_cost_per_event: total_events > 0 ? total_spent / total_events : 0
                    },
                    attendance: {
                        total_events: total_events,
                        year_events: yearEvents?.val || 0,
                        attendance_rate: total_attempted > 0 ? (attended / total_attempted) * 100 : 100,
                        late_unsigns: late_unsigns,
                        avg_difficulty: attendanceStats?.avg_diff || 0
                    }
                });
            } catch (e: any) {
                Logger.error('User Stats Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });
    }
}