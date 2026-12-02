import { createSignal, JSX, Show } from "solid-js";

export function createFormErrors() {
    const [errors, setErrors] = createSignal<Record<string, string>>({});
    const [shaking, setShaking] = createSignal<Record<string, boolean>>({});

    const triggerError = (fieldErrors: Record<string, string>) => {
        const nextErrors = { ...errors() };
        const nextShaking: Record<string, boolean> = {};
        Object.entries(fieldErrors).forEach(([field, message]) => {
            nextErrors[field] = message;
            nextShaking[field] = true;
        });
        setErrors(nextErrors);
        setShaking(nextShaking);

        setTimeout(() => {
            setShaking({});
        }, 500);
    };

    const clearError = (field: string) => {
        if (errors()[field]) {
            const updated = { ...errors() };
            delete updated[field];
            setErrors(updated);
        }
    };

    return { errors, shaking, triggerError, clearError };
}

interface AuthCardProps {
    id: string;
    title: JSX.Element;
    subtitle: JSX.Element;
    maxWidth?: string;
    children: JSX.Element;
    footer?: JSX.Element;
}

export function AuthCard(props: AuthCardProps) {
    return (
        <div id={props.id} class="auth-page-wrapper">
            <div class="auth-card" style={props.maxWidth ? { "max-width": props.maxWidth } : undefined}>
                <div class="center-text">
                    <h2>{props.title}</h2>
                    <p class="auth-subtitle">{props.subtitle}</p>
                </div>
                {props.children}
                <Show when={props.footer}>
                    <div class="auth-footer">{props.footer}</div>
                </Show>
            </div>
        </div>
    );
}