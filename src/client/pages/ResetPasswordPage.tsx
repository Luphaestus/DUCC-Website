import { createSignal } from "solid-js";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import { useNavigate } from "@solidjs/router";
import { AuthCard, createFormErrors } from "@/components/auth/AuthCard";
import { DurhamEmailInput, normalizeDurhamEmail } from "@/components/auth/DurhamEmailInput";
import { useEmailCooldown } from "@/utils/emailCooldown";

export default function ResetPasswordPage() {
    const { notify } = useNotifications();
    const navigate = useNavigate();
    const [email, setEmail] = createSignal("");
    const [submitting, setSubmitting] = createSignal(false);
    const { errors, shaking, triggerError, clearError } = createFormErrors();
    const cooldown = useEmailCooldown("reset");

    const handleSubmit = async (e: Event) => {
        e.preventDefault();
        if (cooldown.isCoolingDown() || submitting()) return;

        const fullEmail = normalizeDurhamEmail(email());
        if (!fullEmail) {
            triggerError({ email: "Email is required" });
            return;
        }

        setSubmitting(true);
        try {
            await apiRequest("POST", "/api/auth/reset-password-request", { email: fullEmail });
            cooldown.start();
            navigate(`/email-sent?type=reset&email=${encodeURIComponent(fullEmail)}`);
        } catch (error: any) {
            if (typeof error?.retryAfter === "number" && error.retryAfter > 0) {
                cooldown.start(error.retryAfter);
            }
            triggerError({ email: error.message || "Failed to send reset link." });
            notify("Error", error.message || "Failed to send reset link.", "error");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <AuthCard
            id="reset-password-view"
            title="Reset Password"
            subtitle="Enter your email and we'll send you a link to reset your password."
            footer={
                <>
                    <p>
                        Remembered your password? <a onClick={() => navigate("/login")}>Sign in</a>
                    </p>
                    <p style="margin-top: 0.5rem; font-size: 0.85em; opacity: 0.8;">
                        Looking for{" "}
                        <a onClick={() => navigate("/resend-verification")}>email verification</a>?
                    </p>
                </>
            }
        >
            <form onSubmit={handleSubmit}>
                <DurhamEmailInput
                    id="reset-email"
                    value={email()}
                    error={errors().email}
                    shaking={shaking().email}
                    autofocus
                    onInput={(val) => {
                        clearError("email");
                        setEmail(val);
                    }}
                />
                <button
                    type="submit"
                    class="primary full-width"
                    style={{ "border-radius": "16px" }}
                    disabled={submitting() || cooldown.isCoolingDown()}
                >
                    {cooldown.isCoolingDown()
                        ? `Send Reset Link (${cooldown.remaining()}s)`
                        : submitting()
                            ? "Sending..."
                            : "Send Reset Link"}
                </button>
            </form>
        </AuthCard>
    );
}