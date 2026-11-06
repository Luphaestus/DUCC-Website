import { onCleanup, onMount } from "solid-js";

/**
 * Google Labs-style backdrop: drifting pastel aurora plus a canvas of floating
 * orbs with spring physics that gently repel the pointer.
 *
 * Rendering is skipped entirely for themes other than `labs` (App mounts this
 * conditionally). Honours `prefers-reduced-motion` and pauses when the tab is
 * hidden.
 */

interface Orb {
    /** Anchor position as a fraction of the viewport. */
    ax: number;
    ay: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    r: number;
    phase: number;
}

const ORB_LAYOUT: Array<Pick<Orb, "ax" | "ay" | "phase">> = [
    { ax: 0.16, ay: 0.22, phase: 0.0 },
    { ax: 0.82, ay: 0.16, phase: 1.1 },
    { ax: 0.68, ay: 0.62, phase: 2.2 },
    { ax: 0.28, ay: 0.74, phase: 3.3 },
    { ax: 0.5, ay: 0.38, phase: 4.4 },
    { ax: 0.9, ay: 0.82, phase: 5.5 },
    { ax: 0.08, ay: 0.55, phase: 0.7 },
    { ax: 0.42, ay: 0.9, phase: 1.9 },
    { ax: 0.74, ay: 0.34, phase: 2.8 },
];

const ACCENT_VARS = [
    "--color-accent-mint",
    "--color-accent-pink",
    "--color-accent-blue",
    "--color-accent-yellow",
];

function toRgba(color: string, alpha: number): string {
    const hex = color.trim();
    const short = /^#([0-9a-f]{3})$/i.exec(hex);
    if (short) {
        const [r, g, b] = short[1].split("").map((c) => parseInt(c + c, 16));
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    const long = /^#([0-9a-f]{6})$/i.exec(hex);
    if (long) {
        const int = parseInt(long[1], 16);
        const r = (int >> 16) & 255;
        const g = (int >> 8) & 255;
        const b = int & 255;
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    // Already rgb()/hsl()/named: fall back to the token with reduced opacity.
    return `color-mix(in srgb, ${hex || "#5e9bff"} 55%, transparent)`;
}

export default function LabsBackdrop() {
    let canvas: HTMLCanvasElement | undefined;

    onMount(() => {
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;

        const root = document.documentElement;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        let width = 0;
        let height = 0;
        let frame = 0;
        let running = true;
        let colors: string[] = [];

        const pointer = { x: -9999, y: -9999, active: false };
        const orbs: Orb[] = ORB_LAYOUT.map((layout) => ({
            ...layout,
            x: 0,
            y: 0,
            vx: 0,
            vy: 0,
            r: 0,
        }));

        const readColors = () => {
            const styles = getComputedStyle(root);
            colors = ACCENT_VARS.map((name) => styles.getPropertyValue(name).trim() || "#5e9bff");
        };

        const resize = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = window.innerWidth;
            height = window.innerHeight;
            canvas.width = Math.max(1, Math.floor(width * dpr));
            canvas.height = Math.max(1, Math.floor(height * dpr));
            canvas.style.width = `${width}px`;
            canvas.style.height = `${height}px`;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            const base = Math.min(width, height);
            orbs.forEach((orb, index) => {
                orb.x = orb.ax * width;
                orb.y = orb.ay * height;
                orb.r = base * (0.13 + (index % 3) * 0.035);
            });
        };

        const isDark = () => {
            const explicit = root.getAttribute("data-color-scheme");
            if (explicit) return explicit === "dark";
            return window.matchMedia("(prefers-color-scheme: dark)").matches;
        };

        const draw = () => {
            ctx.clearRect(0, 0, width, height);
            if (!colors.length) readColors();
            const alpha = isDark() ? 0.3 : 0.55;

            orbs.forEach((orb, index) => {
                const color = colors[index % colors.length];
                const gradient = ctx.createRadialGradient(
                    orb.x - orb.r * 0.3,
                    orb.y - orb.r * 0.35,
                    orb.r * 0.08,
                    orb.x,
                    orb.y,
                    orb.r
                );
                gradient.addColorStop(0, toRgba(color, Math.min(alpha + 0.28, 0.9)));
                gradient.addColorStop(0.55, toRgba(color, alpha * 0.45));
                gradient.addColorStop(1, toRgba(color, 0));
                ctx.fillStyle = gradient;
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, orb.r, 0, Math.PI * 2);
                ctx.fill();
            });
        };

        const step = (time: number) => {
            if (!running) return;

            orbs.forEach((orb) => {
                const anchorX = orb.ax * width + Math.sin(time / 2600 + orb.phase) * 26;
                const anchorY = orb.ay * height + Math.cos(time / 3200 + orb.phase) * 22;

                // Spring toward the drifting anchor.
                orb.vx += (anchorX - orb.x) * 0.008;
                orb.vy += (anchorY - orb.y) * 0.008;

                // Pointer repulsion.
                if (pointer.active) {
                    const dx = orb.x - pointer.x;
                    const dy = orb.y - pointer.y;
                    const distance = Math.hypot(dx, dy);
                    const radius = orb.r + 200;
                    if (distance > 0.001 && distance < radius) {
                        const force = (1 - distance / radius) * 2.2;
                        orb.vx += (dx / distance) * force;
                        orb.vy += (dy / distance) * force;
                    }
                }

                orb.vx *= 0.9;
                orb.vy *= 0.9;
                orb.x += orb.vx;
                orb.y += orb.vy;

                // Soft containment at the viewport edges.
                const margin = orb.r * 0.4;
                if (orb.x < -margin) {
                    orb.x = -margin;
                    orb.vx = Math.abs(orb.vx) * 0.35;
                } else if (orb.x > width + margin) {
                    orb.x = width + margin;
                    orb.vx = -Math.abs(orb.vx) * 0.35;
                }
                if (orb.y < -margin) {
                    orb.y = -margin;
                    orb.vy = Math.abs(orb.vy) * 0.35;
                } else if (orb.y > height + margin) {
                    orb.y = height + margin;
                    orb.vy = -Math.abs(orb.vy) * 0.35;
                }
            });

            draw();
            frame = requestAnimationFrame(step);
        };

        const onPointerMove = (event: PointerEvent) => {
            pointer.x = event.clientX;
            pointer.y = event.clientY;
            pointer.active = true;
        };

        const onPointerLeave = () => {
            pointer.active = false;
            pointer.x = -9999;
            pointer.y = -9999;
        };

        const onThemeChange = () => {
            readColors();
            if (reducedMotion) draw();
        };

        const onVisibility = () => {
            if (document.hidden) {
                running = false;
                cancelAnimationFrame(frame);
            } else if (!reducedMotion) {
                running = true;
                frame = requestAnimationFrame(step);
            }
        };

        readColors();
        resize();
        draw();

        if (!reducedMotion) frame = requestAnimationFrame(step);

        window.addEventListener("pointermove", onPointerMove, { passive: true });
        window.addEventListener("pointerout", onPointerLeave);
        window.addEventListener("resize", resize);
        window.addEventListener("ducc:themechange", onThemeChange);
        document.addEventListener("visibilitychange", onVisibility);

        onCleanup(() => {
            running = false;
            cancelAnimationFrame(frame);
            window.removeEventListener("pointermove", onPointerMove);
            window.removeEventListener("pointerout", onPointerLeave);
            window.removeEventListener("resize", resize);
            window.removeEventListener("ducc:themechange", onThemeChange);
            document.removeEventListener("visibilitychange", onVisibility);
        });
    });

    return (
        <div id="labs-backdrop" aria-hidden="true">
            <div class="labs-glow labs-glow--mint" />
            <div class="labs-glow labs-glow--pink" />
            <div class="labs-glow labs-glow--blue" />
            <div class="labs-glow labs-glow--yellow" />
            <canvas ref={canvas} />
        </div>
    );
}
