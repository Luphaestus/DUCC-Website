import { createSignal, onMount, Show } from "solid-js";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { apiRequest } from "@/utils/api";
import { useNotifications } from "@/stores/notifications";
import { FaSolidUser } from "solid-icons/fa";
import { useAuth } from "@/stores/auth";
import { LoginEvent } from "@/utils/events/events";
import { AuthCard, createFormErrors } from "@/components/auth/AuthCard";
import { DurhamEmailInput, normalizeDurhamEmail } from "@/components/auth/DurhamEmailInput";
import { PasswordFields, validatePasswordPair } from "@/components/auth/PasswordFields";
import { startEmailCooldown } from "@/utils/emailCooldown";

export default function SignupPage() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { notify } = useNotifications();
    const { refetchUser } = useAuth();

    const [firstName, setFirstName] = createSignal("");
    const [lastName, setLastName] = createSignal("");
    const [email, setEmail] = createSignal("");
    const [password, setPassword] = createSignal("");
    const [confirmPassword, setConfirmPassword] = createSignal("");
    const [isEmailModified, setIsEmailModified] = createSignal(false);
    const [invitationToken, setInvitationToken] = createSignal<string | null>(null);
    const [inviterName, setInviterName] = createSignal<string | null>(null);
    const { errors, shaking, triggerError, clearError } = createFormErrors();

    onMount(async () => {
        try {
            const status = await apiRequest("GET", "/api/auth/status", null, true);
            if (status.authenticated) {
                navigate("/events");
                return;
            }
        } catch (e) {}

        const tokenParam = searchParams.token;
        const token = Array.isArray(tokenParam) ? tokenParam[0] : tokenParam;

        if (token) {
            try {
                const res = await apiRequest("GET", `/api/auth/invitation/verify?token=${token}`);
                setInvitationToken(token);
                setEmail(res.email);
                setIsEmailModified(true);
                setInviterName(res.inviter_name);
                notify("Info", `Invited by ${res.inviter_name}`, "info");
            } catch (err: any) {
                notify("Error", "Invalid or expired invitation.", "error");
                navigate("/signup");
            }
        }
    });

    const handleFirstNameInput = (val: string) => {
        clearError("firstName");
        setFirstName(val);
        if (!isEmailModified()) {
            const dot = val !== "" && lastName() !== "" ? "." : "";
            setEmail(`${val.toLowerCase()}${dot}${lastName().toLowerCase()}`);
        }
    };

    const handleLastNameInput = (val: string) => {
        clearError("lastName");
        setLastName(val);
        if (!isEmailModified()) {
            const dot = firstName() !== "" && val !== "" ? "." : "";
            setEmail(`${firstName().toLowerCase()}${dot}${val.toLowerCase()}`);
        }
    };

    const handleEmailInput = (val: string) => {
        clearError("email");
        setIsEmailModified(true);
        if (invitationToken()) return;
        setEmail(val);
    };

    const handleSignup = async (e: Event) => {
        e.preventDefault();

        const currentErrors: Record<string, string> = validatePasswordPair(
            password(),
            confirmPassword()
        );

        if (email().includes("+") && !invitationToken()) {
            currentErrors.email = "Plus-indexed emails are not allowed";
        } else if (!email().includes("@") && !email().includes(".") && !invitationToken()) {
            currentErrors.email = "Email must follow the first.last format";
        }

        if (Object.keys(currentErrors).length > 0) {
            triggerError(currentErrors);
            return;
        }

        const fullEmail = normalizeDurhamEmail(email());

        try {
            const res = await apiRequest("POST", "/api/auth/signup", {
                first_name: firstName(),
                last_name: lastName(),
                email: fullEmail,
                password: password(),
                invitation_token: invitationToken(),
            });
            notify("Success", res.message || "Sign up successful!", "success", 1500, "signup-status");

            if (res.verified) {
                await refetchUser();
                LoginEvent.notify({ authenticated: true });
                navigate("/events");
            } else {
                startEmailCooldown("verification");
                navigate(`/email-sent?type=signup&email=${encodeURIComponent(fullEmail)}`);
            }
        } catch (error: any) {
            const backendErrors: Record<string, string> = {};

            if (error.errors) {
                if (error.errors.email) backendErrors.email = error.errors.email;
                if (error.errors.first_name) backendErrors.firstName = error.errors.first_name;
                if (error.errors.last_name) backendErrors.lastName = error.errors.last_name;
                if (error.errors.password) backendErrors.password = error.errors.password;
            } else if (error.message === "Email is already taken.") {
                backendErrors.email = "This email is already registered.";
            } else {
                notify("Error", error.message || "Sign up failed.", "error", 2000, "signup-status");
            }

            if (Object.keys(backendErrors).length > 0) {
                triggerError(backendErrors);
            }
        }
    };

    return (
        <AuthCard
            id="signup-view"
            title="Join the Club"
            maxWidth="1050px"
            subtitle={
                <Show when={inviterName()} fallback="Create your account to start paddling!">
                    You've been invited by {inviterName()} to join DUCC!
                </Show>
            }
            footer={
                <p>
                    Already have an account? <a onClick={() => navigate("/login")}>Sign in instead</a>
                </p>
            }
        >
            <form onSubmit={handleSignup}>
                <div class="grid">
                    <div class="modern-form-group">
                        <label for="signup-first-name">First Name</label>
                        <div
                            class="glass-input-group"
                            classList={{
                                "is-invalid": !!errors().firstName,
                                shaking: shaking().firstName,
                            }}
                        >
                            <div class="icon">
                                <FaSolidUser />
                            </div>
                            <input
                                type="text"
                                id="signup-first-name"
                                placeholder="Durham"
                                autocomplete="given-name"
                                value={firstName()}
                                onInput={(e) => handleFirstNameInput(e.currentTarget.value)}
                                required
                                autofocus
                            />
                        </div>
                        <Show when={errors().firstName}>
                            <small class="error-text">{errors().firstName}</small>
                        </Show>
                    </div>

                    <div class="modern-form-group">
                        <label for="signup-last-name">Last Name</label>
                        <div
                            class="glass-input-group"
                            classList={{
                                "is-invalid": !!errors().lastName,
                                shaking: shaking().lastName,
                            }}
                        >
                            <div class="icon">
                                <FaSolidUser />
                            </div>
                            <input
                                type="text"
                                id="signup-last-name"
                                placeholder="Student"
                                autocomplete="family-name"
                                value={lastName()}
                                onInput={(e) => handleLastNameInput(e.currentTarget.value)}
                                required
                            />
                        </div>
                        <Show when={errors().lastName}>
                            <small class="error-text">{errors().lastName}</small>
                        </Show>
                    </div>
                </div>

                <DurhamEmailInput
                    id="signup-email"
                    label="Email Address"
                    value={email()}
                    error={errors().email}
                    shaking={shaking().email}
                    disabled={!!invitationToken()}
                    allowExternalEmail={!!invitationToken()}
                    placeholder={invitationToken() ? "email@example.com" : "firstname.lastname"}
                    onInput={handleEmailInput}
                />

                <PasswordFields
                    grid
                    passwordId="signup-password"
                    confirmId="signup-confirm-password"
                    password={password()}
                    confirmPassword={confirmPassword()}
                    passwordError={errors().password}
                    confirmError={errors().confirmPassword}
                    passwordShaking={shaking().password}
                    confirmShaking={shaking().confirmPassword}
                    onPasswordInput={(val) => {
                        clearError("password");
                        setPassword(val);
                    }}
                    onConfirmInput={(val) => {
                        clearError("confirmPassword");
                        setConfirmPassword(val);
                    }}
                />

                <div id="signup-footer" style="margin-top: 1rem;">
                    <button type="submit" class="primary full-width" style={{ "border-radius": "16px" }}>
                        Create Account
                    </button>
                </div>
            </form>
        </AuthCard>
    );
}