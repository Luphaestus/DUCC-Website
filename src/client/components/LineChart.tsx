import { createSignal, createMemo, For, Show } from "solid-js";

export interface LineSeries {
    name: string;
    color: string;
    values: number[];
}

export interface PeriodDetail {
    heading: string;
    items: { label: string; value: string }[];
}

export const LineChart = (props: {
    labels: string[];
    series: LineSeries[];
    details?: PeriodDetail[];
    height?: number;
    valuePrefix?: string;
    valueSuffix?: string;
    maxOverride?: number;
}) => {
    const [hoverIdx, setHoverIdx] = createSignal<number | null>(null);

    const height = () => props.height || 210;
    const width = 520;
    const padLeft = 44;
    const padRight = 16;
    const padTop = 16;
    const padBottom = 26;

    const plotW = () => width - padLeft - padRight;
    const plotH = () => height() - padTop - padBottom;

    const maxVal = createMemo(() => {
        if (props.maxOverride !== undefined) return props.maxOverride;
        const allVals = props.series.flatMap(s => s.values);
        const m = Math.max(...allVals, 1);
        return Math.ceil(m * 1.1);
    });

    const getX = (index: number, total: number) => {
        if (total <= 1) return padLeft + plotW() / 2;
        return padLeft + (index / (total - 1)) * plotW();
    };

    const getY = (val: number) => {
        const clamped = Math.max(0, Math.min(val, maxVal()));
        return padTop + plotH() - (clamped / maxVal()) * plotH();
    };

    const buildSmoothPath = (values: number[]) => {
        if (values.length === 0) return "";
        const pts = values.map((v, i) => ({ x: getX(i, values.length), y: getY(v) }));
        if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;

        let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
        for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i];
            const p1 = pts[i + 1];
            const cx = ((p0.x + p1.x) / 2).toFixed(1);
            d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
        }
        return d;
    };

    const buildAreaPath = (values: number[]) => {
        if (values.length === 0) return "";
        const line = buildSmoothPath(values);
        const lastX = getX(values.length - 1, values.length).toFixed(1);
        const firstX = getX(0, values.length).toFixed(1);
        const bottomY = (padTop + plotH()).toFixed(1);
        return `${line} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`;
    };

    const yTicks = createMemo(() => {
        const m = maxVal();
        return [0, Math.round(m * 0.5), m];
    });

    const visibleLabelStep = createMemo(() => {
        const count = props.labels.length;
        if (count <= 12) return 1;
        return Math.ceil(count / 7);
    });

    const handleMouseMove = (e: MouseEvent & { currentTarget: SVGSVGElement }) => {
        const count = props.labels.length;
        if (count === 0) return;

        const svg = e.currentTarget;
        const ctm = svg.getScreenCTM();
        let relX: number;

        if (ctm) {
            const pt = svg.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            relX = pt.matrixTransform(ctm.inverse()).x;
        } else {
            const rect = svg.getBoundingClientRect();
            relX = ((e.clientX - rect.left) / rect.width) * width;
        }

        if (count === 1) {
            setHoverIdx(0);
            return;
        }
        const ratio = Math.max(0, Math.min(1, (relX - padLeft) / plotW()));
        const idx = Math.round(ratio * (count - 1));
        setHoverIdx(idx);
    };

    const activeDetail = createMemo(() => {
        const idx = hoverIdx();
        if (idx === null || !props.details) return null;
        return props.details[idx] || null;
    });

    return (
        <div class="chart-container" style={{ position: "relative" }}>
            <Show when={props.labels.length > 0} fallback={<div class="no-data-msg">No data available</div>}>
                <Show when={props.series.length > 1}>
                    <div class="legend" style={{ display: "flex", gap: "1rem", "margin-bottom": "0.5rem", "flex-wrap": "wrap" }}>
                        <For each={props.series}>
                            {s => (
                                <span style={{ display: "inline-flex", "align-items": "center", gap: "0.4rem", "font-size": "0.85rem" }}>
                                    <span style={{ width: "10px", height: "10px", "border-radius": "50%", background: s.color, display: "inline-block" }}></span>
                                    {s.name}
                                </span>
                            )}
                        </For>
                    </div>
                </Show>

                <svg
                    viewBox={`0 0 ${width} ${height()}`}
                    style={{ width: "100%", height: `${height()}px`, overflow: "visible", cursor: "crosshair" }}
                    onMouseMove={handleMouseMove}
                    onMouseLeave={() => setHoverIdx(null)}
                >
                    {/* Horizontal gridlines & Y-axis labels */}
                    <For each={yTicks()}>
                        {tick => {
                            const y = () => getY(tick);
                            return (
                                <g>
                                    <line
                                        x1={padLeft}
                                        y1={y()}
                                        x2={width - padRight}
                                        y2={y()}
                                        stroke="currentColor"
                                        stroke-opacity="0.12"
                                        stroke-dasharray="3 3"
                                    />
                                    <text
                                        x={padLeft - 6}
                                        y={y() + 3}
                                        text-anchor="end"
                                        font-size="10"
                                        fill="currentColor"
                                        opacity="0.65"
                                    >
                                        {props.valuePrefix || ""}{tick}{props.valueSuffix || ""}
                                    </text>
                                </g>
                            );
                        }}
                    </For>

                    {/* Series area & lines */}
                    <For each={props.series}>
                        {(s, idx) => {
                            const gradId = `line-grad-${idx()}-${s.name.replace(/\W+/g, '')}`;
                            return (
                                <g>
                                    <defs>
                                        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="0%" stop-color={s.color} stop-opacity="0.22" />
                                            <stop offset="100%" stop-color={s.color} stop-opacity="0.0" />
                                        </linearGradient>
                                    </defs>
                                    <Show when={s.values.length > 1}>
                                        <path d={buildAreaPath(s.values)} fill={`url(#${gradId})`} />
                                        <path
                                            d={buildSmoothPath(s.values)}
                                            fill="none"
                                            stroke={s.color}
                                            stroke-width="2.5"
                                            stroke-linecap="round"
                                        />
                                    </Show>
                                    <For each={s.values}>
                                        {(val, i) => (
                                            <circle
                                                cx={getX(i(), s.values.length)}
                                                cy={getY(val)}
                                                r={hoverIdx() === i() ? "5" : "3"}
                                                fill={s.color}
                                                stroke={hoverIdx() === i() ? "#fff" : "none"}
                                                stroke-width="1.5"
                                            />
                                        )}
                                    </For>
                                </g>
                            );
                        }}
                    </For>

                    {/* Vertical Hover Guide Line */}
                    <Show when={hoverIdx() !== null}>
                        {(() => {
                            const idx = () => hoverIdx()!;
                            const x = () => getX(idx(), props.labels.length);
                            return (
                                <line
                                    x1={x()}
                                    y1={padTop}
                                    x2={x()}
                                    y2={padTop + plotH()}
                                    stroke="currentColor"
                                    stroke-opacity="0.35"
                                    stroke-width="1.2"
                                    stroke-dasharray="2 2"
                                />
                            );
                        })()}
                    </Show>

                    {/* X-axis labels */}
                    <For each={props.labels}>
                        {(lbl, i) => (
                            <Show when={i() % visibleLabelStep() === 0 || i() === props.labels.length - 1}>
                                <text
                                    x={getX(i(), props.labels.length)}
                                    y={height() - 6}
                                    text-anchor="middle"
                                    font-size="10"
                                    fill="currentColor"
                                    opacity={hoverIdx() === i() ? "1" : "0.7"}
                                    font-weight={hoverIdx() === i() ? "bold" : "normal"}
                                >
                                    {lbl}
                                </text>
                            </Show>
                        )}
                    </For>
                </svg>

                {/* Rich Hover Card with Event Breakdown */}
                <Show when={hoverIdx() !== null}>
                    {(() => {
                        const idx = () => hoverIdx()!;
                        const isRightHalf = () => idx() > props.labels.length / 2;
                        return (
                            <div
                                style={{
                                    position: "absolute",
                                    top: "8px",
                                    [isRightHalf() ? "left" : "right"]: "12px",
                                    background: "var(--pico-card-background-color, rgba(20, 24, 34, 0.95))",
                                    border: "1px solid rgba(255, 255, 255, 0.15)",
                                    "border-radius": "8px",
                                    padding: "0.65rem 0.85rem",
                                    "font-size": "0.8rem",
                                    "box-shadow": "0 8px 20px rgba(0,0,0,0.35)",
                                    "pointer-events": "none",
                                    "z-index": 20,
                                    "min-width": "200px",
                                    "max-width": "270px"
                                }}
                            >
                                <div style={{ "font-weight": 700, "margin-bottom": "0.35rem", "border-bottom": "1px solid rgba(255,255,255,0.1)", "padding-bottom": "0.25rem" }}>
                                    {activeDetail()?.heading || props.labels[idx()]}
                                </div>

                                <For each={props.series}>
                                    {s => (
                                        <div style={{ display: "flex", "justify-content": "space-between", gap: "0.75rem", "margin-bottom": "0.2rem" }}>
                                            <span style={{ display: "inline-flex", "align-items": "center", gap: "0.35rem" }}>
                                                <span style={{ width: "8px", height: "8px", "border-radius": "50%", background: s.color }}></span>
                                                {s.name}:
                                            </span>
                                            <strong>
                                                {props.valuePrefix || ""}{(s.values[idx()] ?? 0).toFixed(props.valuePrefix === "£" ? 2 : 0)}{props.valueSuffix || ""}
                                            </strong>
                                        </div>
                                    )}
                                </For>

                                <Show when={activeDetail() && activeDetail()!.items.length > 0}>
                                    <div style={{ "margin-top": "0.45rem", "padding-top": "0.35rem", "border-top": "1px solid rgba(255,255,255,0.1)" }}>
                                        <div style={{ "font-size": "0.72rem", opacity: 0.7, "margin-bottom": "0.2rem", "text-transform": "uppercase", "letter-spacing": "0.03em" }}>
                                            Contributing Events
                                        </div>
                                        <For each={activeDetail()!.items.slice(0, 5)}>
                                            {item => (
                                                <div style={{ display: "flex", "justify-content": "space-between", gap: "0.5rem", "font-size": "0.76rem", "margin-bottom": "0.15rem" }}>
                                                    <span style={{ overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }}>{item.label}</span>
                                                    <span style={{ "flex-shrink": 0, opacity: 0.9 }}>{item.value}</span>
                                                </div>
                                            )}
                                        </For>
                                        <Show when={activeDetail()!.items.length > 5}>
                                            <div style={{ "font-size": "0.72rem", opacity: 0.65, "margin-top": "0.15rem" }}>
                                                +{activeDetail()!.items.length - 5} more...
                                            </div>
                                        </Show>
                                    </div>
                                </Show>
                            </div>
                        );
                    })()}
                </Show>
            </Show>
        </div>
    );
};