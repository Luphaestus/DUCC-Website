// SetPasswordPage.tsx
import { createSignal, onMount, Show } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import { FaSolidLock, FaSolidTriangleExclamation } from "solid-icons/fa";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { AuthCard, createFormErrors } from "@/components/auth/AuthCard";
import { PasswordFields, validatePasswordPair } from "@/components/auth/PasswordFields";

export default function SetPasswordPage() {
    const { notify } = useNotifications();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const token = () => {
        const raw = Array.isArray(searchParams.token) ? searchParams.token[0] : searchParams.token;
        return typeof raw === "string" ? raw.trim() : "";
    };

    const [checkingToken, setCheckingToken] = createSignal(true);
    const [tokenError, setTokenError] = createSignal<string | null>(null);

    const [password, setPassword] = createSignal("");
    const [confirmPassword, setConfirmPassword] = createSignal("");
    const [submitting, setSubmitting] = createSignal(false);
    const { errors, shaking, triggerError, clearError } = createFormErrors();

    onMount(async () => {
        const currentToken = token();
        if (!currentToken) {
            setTokenError("Missing or invalid password reset token.");
            setCheckingToken(false);
            return;
        }

        try {
            await apiRequest("GET", `/api/auth/verify-reset-token?token=${encodeURIComponent(currentToken)}`);
            setTokenError(null);
        } catch (error: any) {
            setTokenError(error?.message || "This link is invalid or has expired.");
        } finally {
            setCheckingToken(false);
        }
    });

    const handleSubmit = async (e: Event) => {
        e.preventDefault();

        const currentToken = token();
        if (!currentToken) {
            setTokenError("Missing or invalid password reset token.");
            notify("Error", "Missing or invalid password reset token.", "error");
            return;
        }

        const validationErrors = validatePasswordPair(password(), confirmPassword());
        if (Object.keys(validationErrors).length > 0) {
            triggerError(validationErrors);
            return;
        }

        setSubmitting(true);
        try {
            await apiRequest("POST", "/api/auth/set-password", {
                token: currentToken,
                password: password(),
            });
            notify("Success", "Password updated! You can now login.", "success");
            navigate("/login");
        } catch (error: any) {
            const msg = error?.message || "Failed to set password.";
            if (/invalid|expired|token/i.test(msg)) {
                setTokenError(msg);
            }
            if (error?.errors?.password) {
                triggerError({ password: error.errors.password });
            } else {
                triggerError({
                    password: msg,
                    confirmPassword: " ",
                });
                notify("Error", msg, "error");
            }
        } finally {
            setSubmitting(false);
        }
    };

    const isTokenInvalid = () => !checkingToken() && !!tokenError();

    return (
        <AuthCard
            id="set-password-view"
            title={
                isTokenInvalid() ? (
                    <>
                        <FaSolidTriangleExclamation style={{ "margin-right": "8px" }} />
                        Invalid or Expired Token
                    </>
                ) : (
                    <>
                        <FaSolidLock style={{ "margin-right": "8px" }} />
                        New Password
                    </>
                )
            }
            subtitle={isTokenInvalid() ? undefined : "Choose a strong password for your account."}
            footer={
                <p>
                    Back to <a onClick={() => navigate("/login")}>Sign in</a>
                </p>
            }
        >
            <Show when={checkingToken()}>
                <p aria-busy="true" class="center-text" style={{ margin: "1.5rem 0" }}>
                    Verifying reset link…
                </p>
            </Show>

            <Show when={isTokenInvalid()}>
                <div style={{ "margin-bottom": "0.5rem" }}>
                    <p
                        style={{
                            "text-align": "center",
                            color: "var(--pico-muted-color)",
                            "margin-top": 0,
                            "margin-bottom": "1.25rem",
                        }}
                    >
                        {tokenError()}
                    </p>
                    <button
                        type="button"
                        class="primary full-width"
                        style={{ "border-radius": "16px" }}
                        onClick={() => navigate("/reset-password")}
                    >
                        Request a New Reset Link
                    </button>
                </div>
            </Show>

            <Show when={!checkingToken() && !tokenError()}>
                <form onSubmit={handleSubmit}>
                    <PasswordFields
                        passwordId="new-password"
                        passwordLabel="New Password"
                        password={password()}
                        confirmPassword={confirmPassword()}
                        passwordError={errors().password}
                        confirmError={errors().confirmPassword}
                        passwordShaking={shaking().password}
                        confirmShaking={shaking().confirmPassword}
                        autofocus
                        onPasswordInput={(val) => {
                            clearError("password");
                            setPassword(val);
                        }}
                        onConfirmInput={(val) => {
                            clearError("confirmPassword");
                            setConfirmPassword(val);
                        }}
                    />

                    <div style="margin-top: 0.5rem;">
                        <button
                            type="submit"
                            class="primary full-width"
                            style={{ "border-radius": "16px" }}
                            disabled={submitting()}
                            aria-busy={submitting()}
                        >
                            {submitting() ? "Updating Password…" : "Update Password"}
                        </button>
                    </div>
                </form>
            </Show>
        </AuthCard>
    );
}