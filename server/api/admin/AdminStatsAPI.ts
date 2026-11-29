/**
 * AdminStatsAPI.ts
 * 
 * Provides statistical data for the admin dashboard.
 */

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

    registerRoutes() {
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
         * GET /api/admin/stats/finance
         * Returns financial data for charts.
         */
        this.app.get('/api/admin/stats/finance', { preHandler: [check('perm:transaction.manage')] }, async (request: any, reply: FastifyReply) => {
            try {
                // Include completed event fees and member charges for club-paid items,
                // while subtracting only the amount actually paid by the club.
                const monthlyStats = await this.db.all(`
                    SELECT DATE_FORMAT(finance.finance_date, '%Y-%m') AS month,
                           SUM(finance.income) AS income,
                           SUM(amount) AS expense
                    FROM (
                        SELECT t.created_at AS finance_date, ABS(t.amount) AS income, 0 AS amount
                        FROM event_attendees ea
                        JOIN transactions t ON t.id = ea.payment_transaction_id
                        WHERE ea.upfront_refunded = 0 AND t.status = 'completed'
                          AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = t.event_id)
                        UNION ALL
                        SELECT ee.created_at AS finance_date,
                               CASE
                                   WHEN ee.share_type = 'per_person' THEN ee.amount * (
                                       SELECT COUNT(*)
                                       FROM event_attendees ea
                                       WHERE ea.event_id = ee.event_id
                                         AND ea.is_attending = 1
                                         AND NOT EXISTS (
                                             SELECT 1 FROM expense_exclusions ex
                                             WHERE ex.expense_id = ee.id AND ex.user_id = ea.user_id
                                         )
                                   )
                                   ELSE ee.amount
                               END AS income,
                               COALESCE(ee.club_paid_amount, ee.amount) AS amount
                        FROM event_expenses ee
                        WHERE ee.user_id IS NULL
                          AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = ee.event_id)
                        UNION ALL
                        SELECT r.created_at AS finance_date,
                               SUM(m.share_amount) AS income,
                               SUM(m.share_amount) AS amount
                        FROM shared_finance_records r
                        JOIN shared_finance_members m ON m.finance_record_id = r.id
                        GROUP BY r.id
                    ) finance
                    WHERE finance.finance_date >= DATE_SUB(NOW(), INTERVAL 12 MONTH)
                    GROUP BY DATE_FORMAT(finance.finance_date, '%Y-%m')
                    ORDER BY month ASC
                `);

                // Categorize only reported costs that were paid directly by the club.
                const categoryStats = await this.db.all(`
                    SELECT category, SUM(total) AS total
                    FROM (
                    SELECT CASE
                            WHEN description LIKE '%pool%' OR description LIKE '%swim%' THEN 'Pool/Facilities'
                            WHEN description LIKE '%food%' OR description LIKE '%meal%' THEN 'Food'
                            WHEN description LIKE '%repair%' THEN 'Repairs'
                            ELSE 'Other'
                        END AS category,
                        COALESCE(club_paid_amount, amount) AS total
                    FROM event_expenses
                    WHERE user_id IS NULL
                      AND created_at >= DATE_SUB(NOW(), INTERVAL 1 YEAR)
                      AND NOT EXISTS (
                          SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = event_expenses.event_id
                      )
                    UNION ALL
                    SELECT CASE
                            WHEN r.title LIKE '%pool%' OR r.title LIKE '%swim%' THEN 'Pool/Facilities'
                            WHEN r.title LIKE '%food%' OR r.title LIKE '%meal%' THEN 'Food'
                            WHEN r.title LIKE '%repair%' THEN 'Repairs'
                            ELSE 'Other'
                        END AS category,
                        SUM(m.share_amount) AS total
                    FROM shared_finance_records r
                    JOIN shared_finance_members m ON m.finance_record_id = r.id
                    WHERE r.created_at >= DATE_SUB(NOW(), INTERVAL 1 YEAR)
                    GROUP BY r.id, category
                    ) category_finance
                    GROUP BY category
                `);

                return reply.send({
                    monthly: monthlyStats.map((row: any) => ({
                        ...row,
                        expense: Number(row.expense || 0)
                    })),
                    categories: categoryStats.map((row: any) => ({
                        ...row,
                        total: Number(row.total || 0)
                    }))
                });
            } catch (e: any) {
                Logger.error('Finance Stats Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        /**
         * GET /api/admin/stats/attendance
         * Returns attendance data for charts.
         */
        this.app.get('/api/admin/stats/attendance', { preHandler: [check('perm:event.manage.all | perm:event.read.all')] }, async (request: any, reply: FastifyReply) => {
            try {
                // Monthly Attendance (Last 12 Months)
                const monthlyAttendance = await this.db.all(`
                    SELECT 
                        DATE_FORMAT(e.start, '%Y-%m') as month,
                        COUNT(ea.id) as attendees
                    FROM event_attendees ea
                    JOIN events e ON ea.event_id = e.id
                    WHERE e.start >= DATE_SUB(NOW(), INTERVAL 12 MONTH) 
                      AND ea.is_attending = 1
                      AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)
                    GROUP BY DATE_FORMAT(e.start, '%Y-%m')
                    ORDER BY month ASC
                `);

                // Event Type Breakdown (Based on primary tag)
                // Assuming priority 0 tag is primary or just grouping by all tags
                // Grouping by unique event count per tag might be better
                const typeBreakdown = await this.db.all(`
                    SELECT t.name, COUNT(DISTINCT e.id) as count
                    FROM events e
                    JOIN event_tags et ON e.id = et.event_id
                    JOIN tags t ON et.tag_id = t.id
                    WHERE e.start >= DATE_SUB(NOW(), INTERVAL 1 YEAR)
                      AND NOT EXISTS (SELECT 1 FROM debug_scenarios ds WHERE ds.event_id = e.id)
                    GROUP BY t.id
                    ORDER BY count DESC
                    LIMIT 10
                `);

                return reply.send({
                    monthly: monthlyAttendance,
                    types: typeBreakdown
                });
            } catch (e: any) {
                Logger.error('Attendance Stats Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        /**
         * GET /api/admin/stats/leaderboards
         * Returns the most active members.
         */
        this.app.get('/api/admin/stats/leaderboards', { preHandler: [check('perm:user.manage | perm:transaction.manage')] }, async (request: any, reply: FastifyReply) => {
            try {
                const mostActive = await this.db.all(`
                        SELECT u.id, u.first_name, u.last_name, COUNT(ea.id) as event_count
                        FROM users u
                        JOIN event_attendees ea ON u.id = ea.user_id
                        WHERE ea.is_attending = 1
                          AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = u.id)
                        GROUP BY u.id
                        ORDER BY event_count DESC
                        LIMIT 5
                    `);

                return reply.send({
                    most_active: mostActive
                });
            } catch (e: any) {
                Logger.error('Leaderboards Stats Error', e);
                return reply.status(500).send({ message: 'Database error' });
            }
        });

        /**
         * GET /api/admin/stats/system
         * Returns historical system metrics.
         */
        this.app.get('/api/admin/stats/system', { preHandler: [check('perm:site.admin')] }, async (request: any, reply: FastifyReply) => {
            try {
                const hours = parseInt((request.query as any).hours || '24');
                const MetricsManager = (await import('../../misc/MetricsManager.js')).default;
                const EventHub = (await import('../../misc/EventHub.js')).default;
                const metrics = await MetricsManager.getHistorical(this.db, hours);
                const liveOnline = EventHub.getClientCount();
                const liveSessions = EventHub.getUniqueSessionCount();

                // If we have history, the last item is the latest "live" state
                let latest = metrics.length > 0 ? metrics[metrics.length - 1] : null;

                if (latest) {
                    // Inject real-time online count override so it's fresh even if collection hasn't run
                    latest.online_now = liveOnline;
                    latest.active_sessions = Math.max(latest.active_sessions || 0, liveSessions);
                } else {
                    latest = {
                        db_connections: 0,
                        active_sessions: liveSessions,
                        online_now: liveOnline,
                        timestamp: new Date().toISOString()
                    };
                }

                return reply.send({
                    history: metrics,
                    latest: latest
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
                    this.db.get('SELECT SUM(ABS(amount)) as val FROM transactions WHERE user_id = ? AND amount < 0 AND YEAR(created_at) = YEAR(NOW()) AND NOT EXISTS (SELECT 1 FROM debug_scenario_users dsu WHERE dsu.user_id = ?)', [userId, userId]),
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