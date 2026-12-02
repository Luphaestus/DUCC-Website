import { createMemo, createSignal, For } from "solid-js";
import { FaSolidLock, FaSolidEye, FaSolidEyeSlash, FaSolidCheck, FaSolidCircle } from "solid-icons/fa";

export interface PasswordRule {
    id: string;
    label: string;
    test: (pw: string) => boolean;
}

export const PASSWORD_RULES: PasswordRule[] = [
    { id: "minLength", label: "At least 8 characters", test: (pw) => pw.length >= 8 },
    { id: "maxLength", label: "At most 72 characters", test: (pw) => pw.length <= 72 },
];

export function isPasswordValid(pw: string): boolean {
    return PASSWORD_RULES.every((rule) => rule.test(pw));
}

interface PasswordStrengthInputProps {
    id?: string;
    label?: string;
    value: string;
    invalid?: boolean;
    shaking?: boolean;
    autofocus?: boolean;
    onInput: (value: string) => void;
}

export function PasswordStrengthInput(props: PasswordStrengthInputProps) {
    const [visible, setVisible] = createSignal(false);
    const results = createMemo(() =>
        PASSWORD_RULES.map((rule) => ({ ...rule, passed: rule.test(props.value) }))
    );

    return (
        <div class="modern-form-group">
            <label for={props.id ?? "new-password"}>{props.label ?? "New Password"}</label>
            <div
                class="glass-input-group"
                classList={{ "is-invalid": props.invalid, shaking: props.shaking }}
            >
                <div class="icon">
                    <FaSolidLock />
                </div>
                <input
                    type={visible() ? "text" : "password"}
                    id={props.id ?? "new-password"}
                    placeholder="••••••••"
                    value={props.value}
                    autofocus={props.autofocus}
                    maxLength={72}
                    onInput={(e) => props.onInput(e.currentTarget.value)}
                    required
                />
                <button
                    type="button"
                    class="icon-btn"
                    aria-label={visible() ? "Hide password" : "Show password"}
                    onClick={() => setVisible(!visible())}
                >
                    {visible() ? <FaSolidEyeSlash /> : <FaSolidEye />}
                </button>
            </div>

            <ul
                class="password-rules-list"
                style={{
                    "margin-top": "0.5rem",
                    "font-size": "0.85em",
                    "list-style": "none",
                    padding: 0,
                }}
            >
                <For each={results()}>
                    {(rule) => (
                        <li
                            style={{
                                display: "flex",
                                "align-items": "center",
                                gap: "6px",
                                opacity: rule.passed ? 1 : 0.65,
                                color: rule.passed ? "var(--color-success, #22c55e)" : "inherit",
                            }}
                        >
                            {rule.passed ? <FaSolidCheck size={11} /> : <FaSolidCircle size={7} />}
                            <span>{rule.label}</span>
                        </li>
                    )}
                </For>
            </ul>
        </div>
    );
}