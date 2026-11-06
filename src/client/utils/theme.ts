/**
 * theme.ts
 *
 * Theme switching API.
 *
 * Two independent axes:
 *   - family: which design language to use (`ducc`, `corporate`, `material`,
 *     `apple`, `windows`) or `auto` to pick one from the user agent.
 *   - scheme: `light`, `dark`, or `auto` to follow `prefers-color-scheme`.
 *
 * The resolved family is written to `<html data-theme>` and an explicit scheme
 * (when chosen) to `<html data-color-scheme>`; `src/theme/_tokens.scss` maps
 * those attributes onto the token set. With `scheme: auto` no attribute is set,
 * so the CSS `prefers-color-scheme` blocks take over and the browser applies the
 * user agent's preference natively.
 */

import { createSignal } from "solid-js";

export type ThemeFamily = "labs" | "ducc" | "corporate" | "material" | "apple" | "windows";
export type ThemeChoice = "auto" | ThemeFamily;
export type ColorSchemeChoice = "auto" | "light" | "dark";
export type ResolvedScheme = "light" | "dark";

export const THEME_STORAGE_KEY = "ducc.theme";
export const SCHEME_STORAGE_KEY = "ducc.scheme";

export interface ThemeOption {
    value: ThemeChoice;
    label: string;
    /** Shown under the picker when this option is active. */
    note: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
    {
        value: "auto",
        label: "Match device",
        note: "Material on Android, Apple on iOS and macOS, Fluent on Windows.",
    },
    {
        value: "labs",
        label: "Labs (default)",
        note: "Google Labs: cream canvas, pastel aurora, near-black pill actions.",
    },
    {
        value: "ducc",
        label: "DUCC (original)",
        note: "The club's original purple glassmorphism identity.",
    },
    {
        value: "corporate",
        label: "Corporate",
        note: "Neutral product UI: solid surfaces, hairline borders, blue accent.",
    },
    {
        value: "material",
        label: "Material",
        note: "Android Material 3: tonal surfaces, 12/16px shapes, Roboto.",
    },
    {
        value: "apple",
        label: "Apple",
        note: "iOS and macOS: SF type, grouped backgrounds, translucent bars.",
    },
    {
        value: "windows",
        label: "Windows",
        note: "Fluent: Segoe UI Variable, layered surfaces, 4/8px shapes.",
    },
];

export const SCHEME_OPTIONS: Array<{ value: ColorSchemeChoice; label: string }> = [
    { value: "auto", label: "Match system" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
];

/** Browser chrome colour per family and scheme. */
const THEME_COLORS: Record<ThemeFamily, Record<ResolvedScheme, string>> = {
    labs: { light: "#f3efea", dark: "#1a1a1a" },
    ducc: { light: "#6c5ce7", dark: "#6c5ce7" },
    corporate: { light: "#1a73e8", dark: "#202124" },
    material: { light: "#6750a4", dark: "#141218" },
    apple: { light: "#f2f2f7", dark: "#1c1c1e" },
    windows: { light: "#0067c0", dark: "#202020" },
};

const VALID_THEMES = new Set<string>(THEME_OPTIONS.map((option) => option.value));
const VALID_SCHEMES = new Set<string>(SCHEME_OPTIONS.map((option) => option.value));

function readStorage(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeStorage(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        /* Private mode or storage disabled: the choice stays session-only. */
    }
}

/**
 * Picks a family from the user agent. Android gets Material, Apple platforms
 * get the Apple design language, Windows gets Fluent, everything else the
 * neutral corporate theme.
 */
export function detectPlatformFamily(): ThemeFamily {
    if (typeof navigator === "undefined") return "corporate";

    const ua = navigator.userAgent || "";
    const uaPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform;
    const platform = uaPlatform || navigator.platform || "";

    if (/Android/i.test(ua)) return "material";
    if (/iPhone|iPad|iPod/i.test(ua)) return "apple";
    // iPadOS 13+ reports itself as Macintosh, identified by touch support.
    if (/Mac/i.test(platform) && (navigator.maxTouchPoints || 0) > 1) return "apple";
    if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) return "apple";
    if (/Win/i.test(platform) || /Windows/i.test(ua)) return "windows";
    return "corporate";
}

export function getThemeChoice(): ThemeChoice {
    const stored = readStorage(THEME_STORAGE_KEY);
    if (stored && VALID_THEMES.has(stored)) return stored as ThemeChoice;
    return "labs";
}

export function getSchemeChoice(): ColorSchemeChoice {
    const stored = readStorage(SCHEME_STORAGE_KEY);
    if (stored && VALID_SCHEMES.has(stored)) return stored as ColorSchemeChoice;
    return "auto";
}

export function resolveFamily(choice: ThemeChoice = getThemeChoice()): ThemeFamily {
    return choice === "auto" ? detectPlatformFamily() : choice;
}

/**
 * Reactive current family, so components can switch structure (not just
 * colours) when the theme changes.
 */
export const [currentThemeFamily, setCurrentThemeFamily] = createSignal<ThemeFamily>(resolveFamily());

export function systemScheme(): ResolvedScheme {
    if (typeof window === "undefined" || !window.matchMedia) return "light";
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function resolveScheme(choice: ColorSchemeChoice = getSchemeChoice()): ResolvedScheme {
    return choice === "auto" ? systemScheme() : choice;
}

export interface AppliedTheme {
    family: ThemeFamily;
    scheme: ResolvedScheme;
    choice: ThemeChoice;
    schemeChoice: ColorSchemeChoice;
}

/**
 * Writes the resolved theme onto the document. Called on boot, on every user
 * change, and whenever the OS scheme changes while `scheme` is `auto`.
 */
export function applyTheme(
    choice: ThemeChoice = getThemeChoice(),
    schemeChoice: ColorSchemeChoice = getSchemeChoice(),
    persist = false
): AppliedTheme {
    const family = resolveFamily(choice);
    const scheme = resolveScheme(schemeChoice);
    const root = document.documentElement;

    root.setAttribute("data-theme", family);

    // An explicit scheme wins over the CSS media query; `auto` removes the
    // attribute so `prefers-color-scheme` drives the scheme without JS.
    if (schemeChoice === "auto") {
        root.removeAttribute("data-color-scheme");
    } else {
        root.setAttribute("data-color-scheme", scheme);
    }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLORS[family][scheme]);

    if (persist) {
        writeStorage(THEME_STORAGE_KEY, choice);
        writeStorage(SCHEME_STORAGE_KEY, schemeChoice);
    }

    setCurrentThemeFamily(family);

    const applied: AppliedTheme = { family, scheme, choice, schemeChoice };
    window.dispatchEvent(new CustomEvent<AppliedTheme>("ducc:themechange", { detail: applied }));
    return applied;
}

export function setThemeChoice(choice: ThemeChoice): AppliedTheme {
    return applyTheme(choice, getSchemeChoice(), true);
}

export function setSchemeChoice(choice: ColorSchemeChoice): AppliedTheme {
    return applyTheme(getThemeChoice(), choice, true);
}

let initialized = false;

/**
 * Applies the stored theme and subscribes to OS scheme changes. Safe to call
 * more than once; the boot inline script in index.html has already set the
 * family before first paint to avoid a flash of the wrong theme.
 */
export function initTheme(): void {
    if (initialized || typeof window === "undefined") return;
    initialized = true;

    applyTheme();

    window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
        if (getSchemeChoice() === "auto") applyTheme();
    });

    window.addEventListener("storage", (event) => {
        if (event.key === THEME_STORAGE_KEY || event.key === SCHEME_STORAGE_KEY) applyTheme();
    });
}

/** Human-readable label for the resolved family, used by the settings UI. */
export function describeResolvedTheme(family: ThemeFamily): string {
    return THEME_OPTIONS.find((option) => option.value === family)?.label ?? family;
}
