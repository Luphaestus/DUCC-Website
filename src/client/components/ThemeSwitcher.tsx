import { For, Show, createSignal } from "solid-js";
import {
    THEME_OPTIONS,
    SCHEME_OPTIONS,
    getThemeChoice,
    getSchemeChoice,
    setThemeChoice,
    setSchemeChoice,
    resolveFamily,
    describeResolvedTheme,
    type ThemeChoice,
    type ColorSchemeChoice,
} from "@/utils/theme";

/**
 * Theme picker. Rendered in the footer so it is reachable from every screen,
 * signed in or not.
 */
export default function ThemeSwitcher() {
    const [theme, setTheme] = createSignal<ThemeChoice>(getThemeChoice());
    const [scheme, setScheme] = createSignal<ColorSchemeChoice>(getSchemeChoice());

    const onThemeChange = (value: string) => {
        const choice = value as ThemeChoice;
        setTheme(choice);
        setThemeChoice(choice);
    };

    const onSchemeChange = (value: string) => {
        const choice = value as ColorSchemeChoice;
        setScheme(choice);
        setSchemeChoice(choice);
    };

    const note = () => {
        const choice = theme();
        if (choice === "auto") {
            return `Matching this device: ${describeResolvedTheme(resolveFamily(choice))}.`;
        }
        return THEME_OPTIONS.find((option) => option.value === choice)?.note ?? "";
    };

    return (
        <div class="theme-switcher" role="group" aria-label="Appearance settings">
            <label class="theme-switcher__field">
                <span class="theme-switcher__label">Theme</span>
                <select
                    class="theme-switcher__select"
                    name="theme"
                    aria-label="Theme"
                    value={theme()}
                    onChange={(event) => onThemeChange(event.currentTarget.value)}
                >
                    <For each={THEME_OPTIONS}>
                        {(option) => <option value={option.value}>{option.label}</option>}
                    </For>
                </select>
            </label>

            <label class="theme-switcher__field">
                <span class="theme-switcher__label">Colour scheme</span>
                <select
                    class="theme-switcher__select"
                    name="scheme"
                    aria-label="Colour scheme"
                    value={scheme()}
                    onChange={(event) => onSchemeChange(event.currentTarget.value)}
                >
                    <For each={SCHEME_OPTIONS}>
                        {(option) => <option value={option.value}>{option.label}</option>}
                    </For>
                </select>
            </label>

            <Show when={note()}>
                <p class="theme-switcher__hint">{note()}</p>
            </Show>
        </div>
    );
}
