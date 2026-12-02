import { createSignal, createResource, Show, createMemo, onMount, onCleanup } from "solid-js";
import { apiRequest } from "@/utils/api";
import Panel from "@/components/Panel";
import { FaSolidServer } from "solid-icons/fa";
import { LineChart } from "@/components/LineChart";

interface SystemSample {
    cpu_usage: number;
    memory_usage: number;
    user_activity_count: number;
    timestamp: string;
}

export default function MonitoringDashboard() {
    const [hours, setHours] = createSignal<number>(24);

    const [systemData, { refetch }] = createResource(
        hours,
        async (h) => await apiRequest('GET', `/api/admin/stats/system?hours=${h}`)
    );

    onMount(() => {
        const timer = setInterval(() => refetch(), 30000);
        onCleanup(() => clearInterval(timer));
    });

    const history = createMemo<SystemSample[]>(() => systemData()?.history || []);
    const latest = createMemo<SystemSample | null>(() => systemData()?.latest || null);

    const labels = createMemo(() =>
        history().map(item => {
            const d = new Date(item.timestamp);
            if (Number.isNaN(d.getTime())) return "";
            return hours() <= 24
                ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                : d.toLocaleDateString([], { month: "short", day: "numeric", hour: "2-digit" });
        })
    );

    return (
        <Panel title="System Monitoring" icon={FaSolidServer} class="full-width">
            <div style={{ display: "flex", "justify-content": "space-between", "align-items": "center", "flex-wrap": "wrap", gap: "0.75rem", "margin-bottom": "1rem" }}>
                <Show when={latest()}>
                    <div style={{ display: "flex", gap: "1.25rem", "flex-wrap": "wrap", "font-size": "0.9rem" }}>
                        <span><strong>CPU:</strong> {latest()!.cpu_usage.toFixed(1)}%</span>
                        <span><strong>Memory:</strong> {latest()!.memory_usage.toFixed(1)}%</span>
                        <span><strong>User Activity:</strong> {latest()!.user_activity_count}</span>
                    </div>
                </Show>

                <select
                    value={hours()}
                    onChange={(e) => setHours(parseInt(e.currentTarget.value, 10))}
                    style={{ width: "auto", margin: 0 }}
                >
                    <option value={6}>Last 6 Hours</option>
                    <option value={24}>Last 24 Hours</option>
                    <option value={72}>Last 3 Days</option>
                    <option value={168}>Last 7 Days</option>
                </select>
            </div>

            <Show when={!systemData.loading || history().length > 0} fallback={<p>Loading system metrics...</p>}>
                <div class="charts-row" style={{ "grid-template-columns": "repeat(auto-fit, minmax(280px, 1fr))" }}>
                    <div class="chart-box">
                        <h4>CPU Usage (%)</h4>
                        <LineChart
                            labels={labels()}
                            valueSuffix="%"
                            maxOverride={100}
                            height={180}
                            series={[
                                {
                                    name: "CPU Usage",
                                    color: "#ef4444",
                                    values: history().map(h => h.cpu_usage)
                                }
                            ]}
                        />
                    </div>

                    <div class="chart-box">
                        <h4>Memory Usage (%)</h4>
                        <LineChart
                            labels={labels()}
                            valueSuffix="%"
                            maxOverride={100}
                            height={180}
                            series={[
                                {
                                    name: "Memory Usage",
                                    color: "#f59e0b",
                                    values: history().map(h => h.memory_usage)
                                }
                            ]}
                        />
                    </div>

                    <div class="chart-box">
                        <h4>User Activity</h4>
                        <LineChart
                            labels={labels()}
                            height={180}
                            series={[
                                {
                                    name: "Active Requests / Events",
                                    color: "#06b6d4",
                                    values: history().map(h => h.user_activity_count)
                                }
                            ]}
                        />
                    </div>
                </div>
            </Show>
        </Panel>
    );
}