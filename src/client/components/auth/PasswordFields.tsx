// src/components/auth/PasswordFields.tsx
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js";
import { FaSolidLock, FaSolidEye, FaSolidEyeSlash } from "solid-icons/fa";
import { calculateEntropy, getStrengthLabel } from "@/utils/password";

export const MIN_PASSWORD_SCORE = 2; // Rejects score 0–1 ("Very Weak")

export function validatePasswordPair(
    password: string,
    confirmPassword: string
): Record<string, string> {
    const errors: Record<string, string> = {};

    if (password.length < 8) {
        errors.password = "Password must be at least 8 characters";
    } else if (password.length > 72) {
        errors.password = "Password cannot exceed 72 characters";
    } else {
        const strength = getStrengthLabel(calculateEntropy(password));
        if (strength.score < MIN_PASSWORD_SCORE) {
            errors.password = "Password is too weak — add more length, numbers, or symbols";
        }
    }

    if (password !== confirmPassword) {
        errors.confirmPassword = "Passwords do not match";
    }

    return errors;
}

/**
 * Animates a left-to-right character sweep between masked bullets (•) and plaintext
 * whenever visibility is toggled, while keeping live typing instant.
 */
export function createPasswordReveal(password: () => string) {
    const [visible, setVisible] = createSignal(false);
    const [isMorphing, setIsMorphing] = createSignal(false);
    const [displayValue, setDisplayValue] = createSignal("");
    let timer: ReturnType<typeof setInterval> | undefined;

    const clearTimer = () => {
        if (timer !== undefined) {
            clearInterval(timer);
            timer = undefined;
        }
    };

    onCleanup(clearTimer);

    // Keep displayValue synced when user types while morphing isn't running
    createEffect(() => {
        const pw = password();
        if (!isMorphing()) {
            setDisplayValue(visible() ? pw : "•".repeat(pw.length));
        }
    });

    const toggle = () => {
        clearTimer();
        const targetVisible = !visible();
        const pw = password();
        const len = pw.length;

        setVisible(targetVisible);

        if (len === 0) {
            setIsMorphing(false);
            setDisplayValue("");
            return;
        }

        setIsMorphing(true);
        let index = 0;
        const stepMs = Math.max(8, Math.min(18, Math.floor(180 / len)));

        timer = setInterval(() => {
            index += 1;
            const currentPw = password();
            if (index >= currentPw.length) {
                clearTimer();
                setIsMorphing(false);
                setDisplayValue(targetVisible ? currentPw : "•".repeat(currentPw.length));
                return;
            }

            const morphed = targetVisible
                ? currentPw.slice(0, index) + "•".repeat(currentPw.length - index)
                : "•".repeat(index) + currentPw.slice(index);

            setDisplayValue(morphed);
        }, stepMs);
    };

    return {
        visible,
        isMorphing,
        displayValue,
        toggle,
    };
}

interface PasswordVisibilityToggleProps {
    visible: boolean;
    onToggle: () => void;
}

export function PasswordVisibilityToggle(props: PasswordVisibilityToggleProps) {
    return (
        <button
            type="button"
            aria-label={props.visible ? "Hide password" : "Show password"}
            onClick={props.onToggle}
            style={{
                position: "relative",
                "z-index": 2,
                display: "inline-flex",
                "align-items": "center",
                "justify-content": "center",
                width: "2rem",
                height: "2rem",
                padding: 0,
                margin: "0 0.45rem 0 0.25rem",
                "border-radius": "999px",
                border: "none",
                background: "none",
                "box-shadow": "none",
                color: "var(--pico-muted-color)",
                cursor: "pointer",
                "flex-shrink": 0,
                transition: "background 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
            }}
        >
            {props.visible ? <FaSolidEyeSlash size={13} /> : <FaSolidEye size={13} />}
        </button>
    );
}

interface PasswordFieldsProps {
    password: string;
    confirmPassword: string;
    passwordError?: string;
    confirmError?: string;
    passwordShaking?: boolean;
    confirmShaking?: boolean;
    passwordId?: string;
    confirmId?: string;
    passwordLabel?: string;
    autofocus?: boolean;
    grid?: boolean;
    onPasswordInput: (val: string) => void;
    onConfirmInput: (val: string) => void;
}

export function PasswordFields(props: PasswordFieldsProps) {
    const pwReveal = createPasswordReveal(() => props.password);
    const confirmReveal = createPasswordReveal(() => props.confirmPassword);

    const passwordStrength = createMemo(() => {
        const entropy = calculateEntropy(props.password);
        const info = getStrengthLabel(entropy);
        const pct =
            props.password.length === 0
                ? 0
                : Math.min(100, Math.max(8, Math.round((entropy / 80) * 100)));
        const featherStart = pct >= 100 ? 100 : Math.max(0, pct - 6);
        return { ...info, pct, featherStart };
    });

    const hasStrengthOverlay = () => props.password.length > 0 && !props.passwordError;

    const content = (
        <>
            <style>{`
                .password-strength-ring {
                    position: absolute;
                    inset: -1px;
                    border-radius: inherit;
                    padding: 2.5px;
                    pointer-events: none;
                    -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
                    -webkit-mask-composite: xor;
                    mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
                    mask-composite: exclude;
                }
            `}</style>

            <div
                class="modern-form-group"
                style={!props.grid ? { "margin-bottom": "1.15rem" } : undefined}
            >
                <label for={props.passwordId ?? "password"}>{props.passwordLabel ?? "Password"}</label>

                <div
                    class="glass-input-group"
                    classList={{
                        "is-invalid": !!props.passwordError,
                        shaking: props.passwordShaking,
                    }}
                    style={{ position: "relative" }}
                >
                    {/* Adaptive background fill: stronger in light mode (18%), subtle in dark mode (8%) */}
                    <Show when={hasStrengthOverlay()}>
                        <div
                            aria-hidden="true"
                            style={{
                                position: "absolute",
                                inset: "0",
                                "border-radius": "inherit",
                                background: `linear-gradient(to right, light-dark(color-mix(in srgb, ${passwordStrength().color} 18%, transparent), color-mix(in srgb, ${passwordStrength().color} 8%, transparent)) ${passwordStrength().featherStart}%, transparent ${passwordStrength().pct}%)`,
                                "pointer-events": "none",
                            }}
                        />
                    </Show>

                    <div class="icon" style={{ position: "relative", "z-index": 1 }}>
                        <FaSolidLock />
                    </div>
                    <input
                        type={pwReveal.visible() || pwReveal.isMorphing() ? "text" : "password"}
                        id={props.passwordId ?? "password"}
                        autocomplete="new-password"
                        placeholder="••••••••"
                        value={pwReveal.isMorphing() ? pwReveal.displayValue() : props.password}
                        readOnly={pwReveal.isMorphing()}
                        autofocus={props.autofocus}
                        maxLength={72}
                        style={{ position: "relative", "z-index": 1 }}
                        onInput={(e) => {
                            if (!pwReveal.isMorphing()) {
                                props.onPasswordInput(e.currentTarget.value);
                            }
                        }}
                        required
                    />
                    <PasswordVisibilityToggle
                        visible={pwReveal.visible()}
                        onToggle={pwReveal.toggle}
                    />

                    {/* Thicker 2.5px border progress ring; solid at 100% and feathered while partial */}
                    <Show when={hasStrengthOverlay()}>
                        <div
                            aria-hidden="true"
                            class="password-strength-ring"
                            style={{
                                background:
                                    passwordStrength().pct >= 100
                                        ? passwordStrength().color
                                        : `linear-gradient(to right, ${passwordStrength().color} ${passwordStrength().featherStart}%, transparent ${passwordStrength().pct}%)`,
                            }}
                        />
                    </Show>
                </div>

                {/* Error & Strength readout below input */}
                <div
                    style={{
                        display: "flex",
                        "justify-content": "space-between",
                        "align-items": "center",
                        "margin-top": "0.45rem",
                        "min-height": "1.1rem",
                    }}
                >
                    <span>
                        <Show when={props.passwordError}>
                            <small class="error-text" style={{ margin: 0 }}>
                                {props.passwordError}
                            </small>
                        </Show>
                    </span>
                    <Show when={props.password.length > 0}>
                        <span
                            style={{
                                color: passwordStrength().color,
                                "font-weight": "600",
                                "font-size": "0.75rem",
                                "margin-left": "auto",
                                transition: "color 0.25s ease",
                            }}
                        >
                            {passwordStrength().label} · {props.password.length}/72
                        </span>
                    </Show>
                </div>
            </div>

            <div class="modern-form-group">
                <label for={props.confirmId ?? "confirm-password"}>Confirm Password</label>
                <div
                    class="glass-input-group"
                    classList={{
                        "is-invalid": !!props.confirmError,
                        shaking: props.confirmShaking,
                    }}
                    style={{ position: "relative" }}
                >
                    <div class="icon">
                        <FaSolidLock />
                    </div>
                    <input
                        type={confirmReveal.visible() || confirmReveal.isMorphing() ? "text" : "password"}
                        id={props.confirmId ?? "confirm-password"}
                        autocomplete="new-password"
                        placeholder="••••••••"
                        value={confirmReveal.isMorphing() ? confirmReveal.displayValue() : props.confirmPassword}
                        readOnly={confirmReveal.isMorphing()}
                        maxLength={72}
                        onInput={(e) => {
                            if (!confirmReveal.isMorphing()) {
                                props.onConfirmInput(e.currentTarget.value);
                            }
                        }}
                        required
                    />
                    <PasswordVisibilityToggle
                        visible={confirmReveal.visible()}
                        onToggle={confirmReveal.toggle}
                    />
                </div>
                <Show when={props.confirmError}>
                    <small class="error-text">{props.confirmError}</small>
                </Show>
            </div>
        </>
    );

    return (
        <Show when={props.grid} fallback={content}>
            <div class="grid">{content}</div>
        </Show>
    );
}