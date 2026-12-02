import { createSignal, onMount, Show } from "solid-js";
import { useSearchParams, useNavigate } from "@solidjs/router";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import { useEmailCooldown } from "@/utils/emailCooldown";

export default function EmailSentPage() {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { notify } = useNotifications();
    const [resending, setResending] = createSignal(false);

    const type = searchParams.type === "reset" ? "reset" : "signup";
    const email = Array.isArray(searchParams.email) ? searchParams.email[0] : searchParams.email;
    const cooldown = useEmailCooldown(type === "reset" ? "reset" : "verification");

    const message = type === "reset"
        ? "We've sent a password reset link to your email address. Please check your inbox and follow the instructions."
        : "We've sent a verification link to your email address. Please verify your email to unlock all features.";

    onMount(() => {
        if (!cooldown.isCoolingDown()) {
            cooldown.start();
        }
    });

    const handleTryAgain = async () => {
        if (cooldown.isCoolingDown() || resending()) return;

        if (!email) {
            navigate(type === "reset" ? "/reset-password" : "/signup");
            return;
        }

        setResending(true);
        try {
            const endpoint = type === "reset"
                ? "/api/auth/reset-password-request"
                : "/api/auth/resend-verification";

            await apiRequest("POST", endpoint, { email });
            cooldown.start();
            notify("Success", "Email resent successfully!", "success");
        } catch (error: any) {
            if (typeof error?.retryAfter === "number" && error.retryAfter > 0) {
                cooldown.start(error.retryAfter);
            }
            notify("Error", error.message || "Failed to resend email.", "error");
        } finally {
            setResending(false);
        }
    };

    return (
        <div id="email-sent-view" class="auth-page-wrapper">
            <div class="auth-card">
                <div class="center-text" style="margin-bottom: 2rem;">
                    <h2>Check Your Inbox</h2>
                </div>

                <div class="modern-form-group" style="text-align: center; color: var(--text-secondary); line-height: 1.6;">
                    <p>{message}</p>
                    <p style="margin-top: 1rem; font-size: 0.9em;">
                        The email may take a few minutes to arrive. If you don't see it, check your spam folder or{" "}
                        <Show
                            when={!cooldown.isCoolingDown()}
                            fallback={
                                <span style={{ color: "var(--text-secondary)", "font-weight": 600 }}>
                                    try again in {cooldown.remaining()}s
                                </span>
                            }
                        >
                            <a
                                style={{ cursor: "pointer", color: "var(--primary)", "font-weight": 600 }}
                                onClick={handleTryAgain}
                            >
                                {resending() ? "sending..." : "try again"}
                            </a>
                        </Show>
                        .
                    </p>
                </div>

                <button
                    onClick={() => window.open("https://outlook.office.com/mail/", "_blank", "noopener,noreferrer")}
                    class="primary full-width"
                    style={{
                        "border-radius": "16px",
                        "text-decoration": "none",
                        display: "flex",
                        "align-items": "center",
                        "justify-content": "center",
                        color: "white !important",
                    }}
                >
                    Open Outlook
                </button>
            </div>
        </div>
    );
}