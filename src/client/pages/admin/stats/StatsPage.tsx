import { createSignal, createResource, For, Show, createMemo, onMount, onCleanup } from "solid-js";
import { apiRequest } from "@/utils/api";
import Panel from "@/components/Panel";
import { 
    FaSolidPoundSign, FaSolidUsers, FaSolidCalendarDay, FaSolidWater, FaSolidQuoteLeft
} from 'solid-icons/fa';
import { onUpdate } from "@/utils/updates";
import { LineChart, PeriodDetail } from "@/components/LineChart";
import MonitoringDashboard from "./MonitoringDashboard";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Pads a selected year into all 12 months so the line chart never skips quiet months
function fillTwelveMonths<T extends { period: string }>(
    year: number,
    rows: T[],
    emptyFactory: (period: string) => T
): T[] {
    const map = new Map(rows.map(r => [r.period, r]));
    const result: T[] = [];
    for (let m = 1; m <= 12; m++) {
        const key = `${year}-${String(m).padStart(2, "0")}`;
        result.push(map.get(key) || emptyFactory(key));
    }
    return result;
}

const FinanceBlock = (props: {
    title: string;
    year?: number;
    data: {
        series: {
            period: string;
            member_spending: number;
            club_revenue: number;
            trip_revenue: number;
            membership_revenue: number;
            contributors?: { title: string; amount: number }[];
        }[];
        breakdown: { category: string; total: number }[];
    } | undefined;
    loading: boolean;
}) => {
    const normalizedSeries = createMemo(() => {
        const raw = props.data?.series || [];
        if (props.year !== undefined) {
            return fillTwelveMonths(props.year, raw, (period) => ({
                period,
                member_spending: 0,
                club_revenue: 0,
                trip_revenue: 0,
                membership_revenue: 0,
                contributors: []
            }));
        }
        return raw;
    });

    const labels = createMemo(() =>
        normalizedSeries().map(r => {
            if (props.year !== undefined) {
                const mIdx = parseInt(r.period.split('-')[1] || '1', 10) - 1;
                return MONTH_NAMES[mIdx] || r.period;
            }
            return r.period;
        })
    );

    const details = createMemo<PeriodDetail[]>(() =>
        normalizedSeries().map(r => {
            const heading = props.year !== undefined
                ? `${MONTH_NAMES[parseInt(r.period.split('-')[1] || '1', 10) - 1]} ${props.year}`
                : `Year ${r.period}`;
            return {
                heading,
                items: (r.contributors || []).map(c => ({
                    label: c.title,
                    value: `£${c.amount.toFixed(2)}`
                }))
            };
        })
    );

    const totals = createMemo(() =>
        normalizedSeries().reduce(
            (acc, row) => ({
                spending: acc.spending + (row.member_spending || 0),
                revenue: acc.revenue + (row.club_revenue || 0),
                trips: acc.trips + (row.trip_revenue || 0),
                memberships: acc.memberships + (row.membership_revenue || 0)
            }),
            { spending: 0, revenue: 0, trips: 0, memberships: 0 }
        )
    );

    const maxBreakdown = createMemo(() => {
        const list = props.data?.breakdown || [];
        if (list.length === 0) return 1;
        return Math.max(...list.map(c => c.total || 0), 1);
    });

    return (
        <div class="finance-period-block" style={{ "margin-bottom": "1.5rem" }}>
            <div style={{ display: "flex", "justify-content": "space-between", "align-items": "center", "flex-wrap": "wrap", gap: "0.75rem", "margin-bottom": "0.75rem" }}>
                <h3 style={{ margin: 0 }}>{props.title}</h3>
                <Show when={props.data && !props.loading}>
                    <div style={{ display: "flex", gap: "1rem", "flex-wrap": "wrap", "font-size": "0.85rem" }}>
                        <span><strong>Member Spending:</strong> £{totals().spending.toFixed(2)}</span>
                        <span><strong>Club Revenue:</strong> £{totals().revenue.toFixed(2)} <small style={{ opacity: 0.75 }}>(Trips: £{totals().trips.toFixed(0)} · Memberships: £{totals().memberships.toFixed(0)})</small></span>
                    </div>
                </Show>
            </div>

            <div class="charts-row">
                <div class="chart-box">
                    <h4>Member Spending vs. Club Revenue <small style={{ opacity: 0.65, "font-weight": "normal" }}>(hover for events)</small></h4>
                    <Show when={props.data && !props.loading} fallback={<p>Loading...</p>}>
                        <LineChart
                            valuePrefix="£"
                            labels={labels()}
                            details={details()}
                            series={[
                                {
                                    name: "Member Spending",
                                    color: "#3b82f6",
                                    values: normalizedSeries().map(r => r.member_spending)
                                },
                                {
                                    name: "Club Revenue (Trips + Memberships)",
                                    color: "#10b981",
                                    values: normalizedSeries().map(r => r.club_revenue)
                                }
                            ]}
                        />
                    </Show>
                </div>

                <div class="chart-box">
                    <h4>Spending Breakdown</h4>
                    <Show when={props.data && !props.loading} fallback={<p>Loading...</p>}>
                        <div class="category-list">
                            <For each={props.data?.breakdown || []} fallback={<div class="no-data-msg">No data available</div>}>
                                {c => (
                                    <div class="cat-row">
                                        <span class="cat-name">{c.category}</span>
                                        <div class="progress-bg">
                                            <div
                                                class="progress-fill progress-bar-style"
                                                style={{ "--progress-width": `${((c.total || 0) / maxBreakdown()) * 100}%` }}
                                            ></div>
                                        </div>
                                        <span class="cat-val">£{(c.total || 0).toFixed(0)}</span>
                                    </div>
                                )}
                            </For>
                        </div>
                    </Show>
                </div>
            </div>
        </div>
    );
};

const AttendanceBlock = (props: {
    title: string;
    year?: number;
    data: {
        monthly: { period: string; attendees: number; contributors?: { title: string; count: number }[] }[];
        types: { name: string; count: number }[];
    } | undefined;
    loading: boolean;
}) => {
    const normalizedSeries = createMemo(() => {
        const raw = props.data?.monthly || [];
        if (props.year !== undefined) {
            return fillTwelveMonths(props.year, raw, (period) => ({
                period,
                attendees: 0,
                contributors: []
            }));
        }
        return raw;
    });

    const labels = createMemo(() =>
        normalizedSeries().map(r => {
            if (props.year !== undefined) {
                const mIdx = parseInt(r.period.split('-')[1] || '1', 10) - 1;
                return MONTH_NAMES[mIdx] || r.period;
            }
            return r.period;
        })
    );

    const details = createMemo<PeriodDetail[]>(() =>
        normalizedSeries().map(r => {
            const heading = props.year !== undefined
                ? `${MONTH_NAMES[parseInt(r.period.split('-')[1] || '1', 10) - 1]} ${props.year}`
                : `Year ${r.period}`;
            return {
                heading,
                items: (r.contributors || []).map(c => ({
                    label: c.title,
                    value: `${c.count} attending`
                }))
            };
        })
    );

    const maxType = createMemo(() => {
        const types = props.data?.types || [];
        if (types.length === 0) return 1;
        return Math.max(...types.map(t => t.count || 0), 1);
    });

    return (
        <div class="attendance-period-block" style={{ "margin-bottom": "1.5rem" }}>
            <h3 style={{ "margin-bottom": "0.75rem" }}>{props.title}</h3>
            <div class="charts-row">
                <div class="chart-box">
                    <h4>Attendance Trend <small style={{ opacity: 0.65, "font-weight": "normal" }}>(hover for events)</small></h4>
                    <Show when={props.data && !props.loading} fallback={<p>Loading...</p>}>
                        <LineChart
                            labels={labels()}
                            details={details()}
                            series={[
                                {
                                    name: "Attendees",
                                    color: "#8b5cf6",
                                    values: normalizedSeries().map(m => Number(m.attendees || 0))
                                }
                            ]}
                        />
                    </Show>
                </div>

                <div class="chart-box">
                    <h4>Event Types</h4>
                    <Show when={props.data && !props.loading} fallback={<p>Loading...</p>}>
                        <div class="category-list">
                            <For each={props.data?.types || []} fallback={<div class="no-data-msg">No data available</div>}>
                                {t => (
                                    <div class="cat-row">
                                        <span class="cat-name">{t.name}</span>
                                        <div class="progress-bg">
                                            <div
                                                class="progress-fill progress-bar-style"
                                                style={{ "--progress-width": `${((t.count || 0) / maxType()) * 100}%` }}
                                            ></div>
                                        </div>
                                        <span class="cat-val">{t.count}</span>
                                    </div>
                                )}
                            </For>
                        </div>
                    </Show>
                </div>
            </div>
        </div>
    );
};

const UserStatsBlock = (props: {
    title: string;
    data: {
        most_active: { id: number; first_name: string; last_name: string; event_count: number }[];
        most_swims: { id: number; first_name: string; last_name: string; swim_count: number; bootie_count: number }[];
        top_spenders: { id: number; first_name: string; last_name: string; total_spent: number }[];
        most_quoted: { id: number; first_name: string; last_name: string; quote_count: number }[];
        summary: {
            active_paddlers: number;
            avg_event_difficulty: number;
            late_unsigns: number;
            instructor_count: number;
            first_aider_count: number;
        };
    } | undefined;
    loading: boolean;
}) => {
    return (
        <div class="user-stats-period-block" style={{ "margin-bottom": "1.5rem" }}>
            <div style={{ display: "flex", "justify-content": "space-between", "align-items": "center", "flex-wrap": "wrap", gap: "0.75rem", "margin-bottom": "0.75rem" }}>
                <h3 style={{ margin: 0 }}>{props.title}</h3>
                <Show when={props.data && !props.loading}>
                    <div style={{ display: "flex", gap: "1rem", "flex-wrap": "wrap", "font-size": "0.85rem", opacity: 0.9 }}>
                        <span><strong>Active Paddlers:</strong> {props.data?.summary.active_paddlers}</span>
                        <span><strong>Avg Difficulty:</strong> {props.data?.summary.avg_event_difficulty}/5</span>
                        <span><strong>Late Unsigns (&lt;24h):</strong> {props.data?.summary.late_unsigns}</span>
                        <span><strong>Instructors:</strong> {props.data?.summary.instructor_count}</span>
                        <span><strong>First Aiders:</strong> {props.data?.summary.first_aider_count}</span>
                    </div>
                </Show>
            </div>

            <div class="charts-row" style={{ "grid-template-columns": "repeat(auto-fit, minmax(240px, 1fr))" }}>
                <div class="chart-box">
                    <h4><FaSolidCalendarDay style={{ "margin-right": "0.4rem" }} /> Most Events Attended</h4>
                    <div class="item-list">
                        <Show when={props.data && !props.loading} fallback={<p>Loading...</p>}>
                            <For each={props.data?.most_active || []} fallback={<div class="no-data-msg">No attendance data</div>}>
                                {u => (
                                    <div class="list-item">
                                        <div class="item-details">
                                            <span class="item-title">{u.first_name} {u.last_name}</span>
                                        </div>
                                        <div class="item-value-group">
                                            <span class="item-value">{u.event_count} events</span>
                                        </div>
                                    </div>
                                )}
                            </For>
                        </Show>
                    </div>
                </div>

                <div class="chart-box">
                    <h4><FaSolidWater style={{ "margin-right": "0.4rem" }} /> Most Swims &amp; Booties</h4>
                    <div class="item-list">
                        <Show when={props.data && !props.loading} fallback={<p>Loading...</p>}>
                            <For each={props.data?.most_swims || []} fallback={<div class="no-data-msg">No swims logged</div>}>
                                {u => (
                                    <div class="list-item">
                                        <div class="item-details">
                                            <span class="item-title">{u.first_name} {u.last_name}</span>
                                        </div>
                                        <div class="item-value-group">
                                            <span class="item-value">{u.swim_count} swims · {u.bootie_count} booties</span>
                                        </div>
                                    </div>
                                )}
                            </For>
                        </Show>
                    </div>
                </div>

                <div class="chart-box">
                    <h4><FaSolidPoundSign style={{ "margin-right": "0.4rem" }} /> Top Member Spending</h4>
                    <div class="item-list">
                        <Show when={props.data && !props.loading} fallback={<p>Loading...</p>}>
                            <For each={props.data?.top_spenders || []} fallback={<div class="no-data-msg">No spending recorded</div>}>
                                {u => (
                                    <div class="list-item">
                                        <div class="item-details">
                                            <span class="item-title">{u.first_name} {u.last_name}</span>
                                        </div>
                                        <div class="item-value-group">
                                            <span class="item-value">£{u.total_spent.toFixed(2)}</span>
                                        </div>
                                    </div>
                                )}
                            </For>
                        </Show>
                    </div>
                </div>

                <div class="chart-box">
                    <h4><FaSolidQuoteLeft style={{ "margin-right": "0.4rem" }} /> Most Quoted Members</h4>
                    <div class="item-list">
                        <Show when={props.data && !props.loading} fallback={<p>Loading...</p>}>
                            <For each={props.data?.most_quoted || []} fallback={<div class="no-data-msg">No quotes recorded</div>}>
                                {u => (
                                    <div class="list-item">
                                        <div class="item-details">
                                            <span class="item-title">{u.first_name} {u.last_name}</span>
                                        </div>
                                        <div class="item-value-group">
                                            <span class="item-value">{u.quote_count} quotes</span>
                                        </div>
                                    </div>
                                )}
                            </For>
                        </Show>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default function StatsPage() {
    const currentYear = new Date().getFullYear();
    const [selectedYear, setSelectedYear] = createSignal<number>(currentYear);

    const [yearsData] = createResource(async () => await apiRequest('GET', '/api/admin/stats/years'));

    const [financeData, { refetch: refetchFinance }] = createResource(
        selectedYear,
        async (yr) => await apiRequest('GET', `/api/admin/stats/finance?year=${yr}`)
    );
    const [attendanceData, { refetch: refetchAttendance }] = createResource(
        selectedYear,
        async (yr) => await apiRequest('GET', `/api/admin/stats/attendance?year=${yr}`)
    );
    const [leaderboardData, { refetch: refetchLeaderboard }] = createResource(
        selectedYear,
        async (yr) => await apiRequest('GET', `/api/admin/stats/leaderboards?year=${yr}`)
    );

    onMount(() => {
        const cleanup = onUpdate(() => {
            refetchFinance();
            refetchAttendance();
            refetchLeaderboard();
        });
        onCleanup(cleanup);
    });

    const availableYears = createMemo(() => {
        const list: number[] = yearsData()?.years || [];
        return list.length > 0 ? list : [currentYear];
    });

    return (
        <div class="glass-layout">
            <div style={{ display: "flex", "justify-content": "flex-end", "align-items": "center", gap: "0.6rem", "margin-bottom": "1rem" }}>
                <label for="stats-year-select" style={{ margin: 0, "font-weight": 600 }}>Yearly View Year:</label>
                <select
                    id="stats-year-select"
                    value={selectedYear()}
                    onChange={(e) => setSelectedYear(parseInt(e.currentTarget.value, 10))}
                    style={{ width: "auto", margin: 0 }}
                >
                    <For each={availableYears()}>
                        {yr => <option value={yr}>{yr}</option>}
                    </For>
                </select>
            </div>

            <div class="stats-grid-dashboard">
                {/* Finance Section */}
                <Panel title="Financial Overview" icon={FaSolidPoundSign} class="full-width">
                    <FinanceBlock
                        title={`${selectedYear()} Overview`}
                        year={selectedYear()}
                        data={financeData()?.yearly}
                        loading={financeData.loading}
                    />
                    <hr />
                    <FinanceBlock
                        title="All-Time Overview (Yearly)"
                        data={financeData()?.all_time}
                        loading={financeData.loading}
                    />
                </Panel>

                {/* Attendance Section */}
                <Panel title="Attendance Trends" icon={FaSolidUsers} class="full-width">
                    <AttendanceBlock
                        title={`${selectedYear()} Attendance`}
                        year={selectedYear()}
                        data={attendanceData()?.yearly}
                        loading={attendanceData.loading}
                    />
                    <hr />
                    <AttendanceBlock
                        title="All-Time Attendance (Yearly)"
                        data={attendanceData()?.all_time}
                        loading={attendanceData.loading}
                    />
                </Panel>

                {/* Member Leaderboards & User Insights */}
                <Panel title="Member Insights & Leaderboards" icon={FaSolidCalendarDay} class="full-width">
                    <UserStatsBlock
                        title={`${selectedYear()} Member Stats`}
                        data={leaderboardData()?.yearly}
                        loading={leaderboardData.loading}
                    />
                    <hr />
                    <UserStatsBlock
                        title="All-Time Member Stats"
                        data={leaderboardData()?.all_time}
                        loading={leaderboardData.loading}
                    />
                </Panel>

                <MonitoringDashboard />
            </div>
        </div>
    );
}