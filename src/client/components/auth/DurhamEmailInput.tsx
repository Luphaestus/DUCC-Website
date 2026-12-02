// src/components/auth/DurhamEmailInput.tsx
import { Show } from "solid-js";
import { FaSolidUser } from "solid-icons/fa";

export function normalizeDurhamEmail(raw: string): string {
    const trimmed = raw.trim();
    return trimmed && !trimmed.includes("@") ? `${trimmed}@durham.ac.uk` : trimmed;
}

interface DurhamEmailInputProps {
    id?: string;
    label?: string;
    value: string;
    error?: string;
    shaking?: boolean;
    disabled?: boolean;
    autofocus?: boolean;
    allowExternalEmail?: boolean;
    placeholder?: string;
    onInput: (val: string) => void;
}

export function DurhamEmailInput(props: DurhamEmailInputProps) {
    const showSuffix = () => !props.allowExternalEmail && !props.value.includes("@");

    return (
        <div class="modern-form-group">
            <label for={props.id ?? "durham-email"}>{props.label ?? "Durham Email Address"}</label>
            <div
                class="glass-input-group"
                classList={{
                    "durham-email-wrapper": showSuffix(),
                    "is-invalid": !!props.error,
                    shaking: props.shaking,
                }}
            >
                <div class="icon">
                    <FaSolidUser />
                </div>
                <input
                    type="text"
                    id={props.id ?? "durham-email"}
                    name="email"
                    autocomplete="username"
                    placeholder={props.placeholder ?? "firstname.lastname"}
                    value={props.value}
                    autofocus={props.autofocus}
                    disabled={props.disabled}
                    onKeyDown={(e) => {
                        if (!props.allowExternalEmail && e.key === "@") {
                            e.preventDefault();
                        }
                    }}
                    onInput={(e) => {
                        const raw = e.currentTarget.value;
                        props.onInput(props.allowExternalEmail ? raw : raw.split("@")[0]);
                    }}
                    required
                />
                <Show when={showSuffix()}>
                    <span class="email-suffix">@durham.ac.uk</span>
                </Show>
            </div>
            <Show when={props.error}>
                <small class="error-text">{props.error}</small>
            </Show>
        </div>
    );
}