import { createSignal, onMount, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { useAuth } from "@/stores/auth";
import { apiRequest } from "@/utils/api";
import {
    DEBUG_PREVIEW_TITLE_KEY,
    DEBUG_PREVIEW_PERSONA_KEY,
    DEBUG_PREVIEW_EVENT_PATH_KEY,
    DEBUG_PREVIEW_TOKEN_KEY,
    notifyDebugPreviewChanged
} from "@/utils/debugPreview";

export default function DebugPreviewPage() {
    const navigate = useNavigate();
    const { setUser } = useAuth();
    const [message, setMessage] = createSignal("Preparing the isolated member view…");
    const [failed, setFailed] = createSignal(false);

    onMount(async () => {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 20_000);
        try {
            const params = new URLSearchParams(window.location.hash.slice(1));
            const token = params.get("token");
            const eventId = Number(params.get("eventId"));
            const title = params.get("title") || "Scenario";
            const waitlistToken = params.get("waitlistToken") || "";
            const persona = params.get("persona") || "";
            const view = params.get("view");
            if (!/^[a-f0-9]{64}$/.test(token || "") || !Number.isInteger(eventId) || eventId <= 0) {
                setMessage("The preview link is invalid or incomplete. Reopen it from the scenario debugger.");
                setFailed(true);
                return;
            }

            window.sessionStorage.setItem(DEBUG_PREVIEW_TOKEN_KEY, token);
            window.sessionStorage.setItem(DEBUG_PREVIEW_TITLE_KEY, title);
            window.sessionStorage.setItem(DEBUG_PREVIEW_PERSONA_KEY, persona);
            window.sessionStorage.setItem(DEBUG_PREVIEW_EVENT_PATH_KEY, `/event/${eventId}`);
            window.history.replaceState(null, "", new URL("/debug/preview", window.location.href).href);
            notifyDebugPreviewChanged();

            setMessage("Verifying the preview token…");
            const status = await apiRequest("GET", "/api/auth/status", null, true, controller.signal);
            if (!status.authenticated) throw new Error("The member preview token could not be verified.");

            setMessage("Loading the synthetic member profile…");
            const profile = await apiRequest(
                "GET",
                "/api/user/elements/permissions,is_member,id,swims,booties,balance,first_name,last_name,email,goodbye_role,is_instructor",
                null,
                true,
                controller.signal
            );
            if (!profile.email?.endsWith("@scenario.invalid")) {
                throw new Error("The member preview identity could not be loaded.");
            }
            setUser(profile);

            const query = view !== "profile" && view !== "exec" && waitlistToken
                ? `?waitlistToken=${encodeURIComponent(waitlistToken)}`
                : "";
            navigate(
                view === "exec" ? "/exec" : view === "profile" ? "/profile" : `/event/${eventId}${query}`,
                { replace: true }
            );
        } catch (error) {
            try {
                window.sessionStorage.removeItem(DEBUG_PREVIEW_TOKEN_KEY);
                window.sessionStorage.removeItem(DEBUG_PREVIEW_TITLE_KEY);
                window.sessionStorage.removeItem(DEBUG_PREVIEW_PERSONA_KEY);
                window.sessionStorage.removeItem(DEBUG_PREVIEW_EVENT_PATH_KEY);
            } catch (storageError) {
                console.error("Could not clear the failed debug preview:", storageError);
            }
            notifyDebugPreviewChanged();
            setFailed(true);
            setMessage(controller.signal.aborted
                ? "The preview connection timed out. Check that the website is reachable, then reopen the preview."
                : error instanceof Error ? error.message : "Could not open the member preview.");
        } finally {
            window.clearTimeout(timeout);
        }
    });

    return (
        <main class="debug-preview-bootstrap">
            <section class="debug-preview-bootstrap-card">
                <span class="debug-lab-eyebrow">PRIVATE SCENARIO PREVIEW</span>
                <h1>Opening as a synthetic member</h1>
                <p>{message()}</p>
                <Show when={failed()}>
                    <a class="button secondary" href="/debug">Return to debugger</a>
                </Show>
            </section>
        </main>
    );
}
