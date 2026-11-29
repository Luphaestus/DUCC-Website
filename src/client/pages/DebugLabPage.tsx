import { createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { useNavigate } from "@solidjs/router";
import { FaSolidXmark } from "solid-icons/fa";
import { useAuth } from "@/stores/auth";
import { apiRequest } from "@/utils/api";

type ScenarioType =
    | "finished" | "ongoing" | "no-coach" | "full" | "unlimited" | "upfront"
    | "waitlist" | "offer-10d" | "offer-3d" | "offer-1d"
    | "debt-warning" | "debt-extension" | "debt-blocked"
    | "incomplete-info" | "no-free-sessions" | "cancelled";

interface ScenarioDefinition {
    type: ScenarioType;
    title: string;
    category: string;
    description: string;
}

interface FixtureUser {
    alias: string;
    user_id: number;
    first_name: string;
    last_name: string;
    role_ids: number[];
    permission_ids: number[];
}

interface Scenario {
    id: string;
    scenario_type: ScenarioType;
    title: string;
    event_id: number | null;
    created_at: string;
    expires_at: string;
    users: FixtureUser[];
}

interface RoleOption {
    id: number;
    name: string;
    permissions: string[];
}

interface PermissionOption {
    id: number;
    slug: string;
    description: string;
}

interface AccessSelection {
    roleIds: number[];
    permissionIds: number[];
}

const SCENARIOS: ScenarioDefinition[] = [
    { type: "finished", category: "Event states", title: "Just finished", description: "An event that ended recently, viewed as an attendee." },
    { type: "ongoing", category: "Event states", title: "In progress", description: "An event that has already started, viewed as an attendee." },
    { type: "no-coach", category: "Event states", title: "No coach", description: "A coach-required event with no coach signed up." },
    { type: "full", category: "Event states", title: "Full event", description: "A full event where you can inspect the waitlist prompt." },
    { type: "unlimited", category: "Event states", title: "No capacity limit", description: "An event without an attendee cap." },
    { type: "upfront", category: "Event states", title: "Upfront fee", description: "An event with a £15 charge applied only after a successful signup." },
    { type: "cancelled", category: "Event states", title: "Cancelled event", description: "An event that has been cancelled." },
    { type: "waitlist", category: "Waitlist offers", title: "Waitlist is active", description: "A full event with a real synthetic-member waitlist." },
    { type: "offer-10d", category: "Waitlist offers", title: "Offer · 10 days out", description: "A live offer with the 24-hour response window." },
    { type: "offer-3d", category: "Waitlist offers", title: "Offer · 3 days out", description: "A live offer with the 6-hour response window." },
    { type: "offer-1d", category: "Waitlist offers", title: "Offer · 1 day out", description: "A live offer with the 30-minute response window." },
    { type: "debt-warning", category: "Debt states", title: "Debt warning", description: "The member can join, but their configured debt deadline is approaching." },
    { type: "debt-extension", category: "Debt states", title: "Debt deadline extension", description: "A synthetic account with eight days left on its deadline." },
    { type: "debt-blocked", category: "Debt states", title: "Debt restriction", description: "The member's debt timeout has expired and event signup is blocked." },
    { type: "incomplete-info", category: "Signup checks", title: "Incomplete member information", description: "The member needs to complete their membership and safety information." },
    { type: "no-free-sessions", category: "Signup checks", title: "No free sessions", description: "A non-member has used all free sessions." }
];

const GROUPS = ["Event states", "Waitlist offers", "Debt states", "Signup checks"];

function formatDate(value: string): string {
    return new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

export default function DebugLabPage() {
    const { user, isAdmin } = useAuth();
    const navigate = useNavigate();
    const [selectedType, setSelectedType] = createSignal<ScenarioType>("offer-3d");
    const [activeId, setActiveId] = createSignal<string | null>(null);
    const [busy, setBusy] = createSignal(false);
    const [error, setError] = createSignal("");
    const [accessSelections, setAccessSelections] = createSignal<Record<number, AccessSelection>>({});
    const [scenarios, { refetch }] = createResource(async () => {
        const response = await apiRequest("GET", "/api/admin/debug/scenarios", null, true);
        return response.scenarios as Scenario[];
    });
    const [accessOptions] = createResource(async () => {
        const [roles, permissions] = await Promise.all([
            apiRequest("GET", "/api/admin/roles", null, true),
            apiRequest("GET", "/api/admin/roles/permissions", null, true)
        ]);
        return { roles: roles as RoleOption[], permissions: permissions as PermissionOption[] };
    });

    const authorized = () => user()?.email?.trim().toLowerCase() === "admin@durham.ac.uk" && isAdmin();
    const activeScenario = () => scenarios()?.find(scenario => scenario.id === activeId()) || scenarios()?.[0];
    const selectedDefinition = () => SCENARIOS.find(scenario => scenario.type === selectedType())!;

    const closeOverlay = () => {
        if (window.history.length > 1) navigate(-1);
        else navigate("/");
    };
    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") closeOverlay();
    };
    onMount(() => window.addEventListener("keydown", handleKeyDown));
    onCleanup(() => window.removeEventListener("keydown", handleKeyDown));

    const createScenario = async () => {
        setBusy(true);
        setError("");
        try {
            const response = await apiRequest("POST", "/api/admin/debug/scenarios", { type: selectedType() });
            await refetch();
            setActiveId(response.scenario.id);
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : "Could not create the scenario.");
        } finally {
            setBusy(false);
        }
    };

    const accessFor = (fixture: FixtureUser): AccessSelection => accessSelections()[fixture.user_id] || {
        roleIds: fixture.role_ids || [],
        permissionIds: fixture.permission_ids || []
    };

    const toggleRole = (fixture: FixtureUser, roleId: number, checked: boolean) => {
        const current = accessFor(fixture);
        const roleIds = checked
            ? [...current.roleIds, roleId]
            : current.roleIds.filter(id => id !== roleId);
        setAccessSelections({ ...accessSelections(), [fixture.user_id]: { ...current, roleIds } });
    };

    const togglePermission = (fixture: FixtureUser, permissionId: number, checked: boolean) => {
        const current = accessFor(fixture);
        const permissionIds = checked
            ? [...current.permissionIds, permissionId]
            : current.permissionIds.filter(id => id !== permissionId);
        setAccessSelections({ ...accessSelections(), [fixture.user_id]: { ...current, permissionIds } });
    };

    const saveAccess = async (scenario: Scenario, fixture: FixtureUser) => {
        setBusy(true);
        setError("");
        try {
            const access = accessFor(fixture);
            await apiRequest(
                "POST",
                `/api/admin/debug/scenarios/${scenario.id}/users/${fixture.alias}/access`,
                access
            );
            await refetch();
            setError(`Saved access for ${fixture.first_name} ${fixture.last_name}. Open a new preview to apply it.`);
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : "Could not update synthetic member access.");
        } finally {
            setBusy(false);
        }
    };

    const openMemberPreview = async (
        scenario: Scenario,
        alias = "viewer",
        view: "event" | "exec" | "profile" = "event"
    ) => {
        const previewWindow = window.open("about:blank", "_blank");
        if (!previewWindow) {
            setError("Allow pop-ups to open the isolated member preview.");
            return;
        }
        setBusy(true);
        setError("");
        try {
            const preview = await apiRequest(
                "POST",
                `/api/admin/debug/scenarios/${scenario.id}/preview`,
                { alias, view }
            );
            const hash = new URLSearchParams({
                token: preview.token,
                eventId: String(preview.eventId),
                title: preview.scenarioTitle,
                waitlistToken: preview.waitlistToken || "",
                persona: preview.persona,
                view
            }).toString();
            const target = new URL("/debug/preview", window.location.href);
            target.hash = hash;
            previewWindow.location.replace(target.href);
        } catch (requestError) {
            previewWindow.close();
            setError(requestError instanceof Error ? requestError.message : "Could not open the member preview.");
        } finally {
            setBusy(false);
        }
    };

    const deleteScenario = async (scenario: Scenario) => {
        if (!window.confirm(`Permanently remove the synthetic users and event for "${scenario.title}"?`)) return;
        setBusy(true);
        setError("");
        try {
            await apiRequest("DELETE", `/api/admin/debug/scenarios/${scenario.id}`);
            if (activeId() === scenario.id) setActiveId(null);
            await refetch();
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : "Could not remove the scenario.");
        } finally {
            setBusy(false);
        }
    };

    const updateDebtDeadline = async (scenario: Scenario, daysRemaining: number) => {
        setBusy(true);
        setError("");
        try {
            await apiRequest("POST", `/api/admin/debug/scenarios/${scenario.id}/debt-timeout`, { daysRemaining });
            setError(`Synthetic member deadline set to ${daysRemaining} day${daysRemaining === 1 ? "" : "s"}. Reopen the member preview to see the updated status.`);
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : "Could not update the synthetic debt deadline.");
        } finally {
            setBusy(false);
        }
    };

    const expireOffer = async (scenario: Scenario) => {
        setBusy(true);
        setError("");
        try {
            const response = await apiRequest("POST", `/api/admin/debug/scenarios/${scenario.id}/expire-offer`, {});
            setError(response.message);
            await refetch();
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : "Could not advance the waitlist offer.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <Portal>
            <div class="debug-lab-overlay" role="dialog" aria-modal="true" aria-label="Private scenario debugger">
                <div class="debug-lab-window debug-real-window">
                    <header class="debug-lab-header">
                        <div>
                            <span class="debug-lab-eyebrow">PRIVATE · REAL SYNTHETIC FIXTURES</span>
                            <h1>Scenario debugger</h1>
                            <p>Create real events and isolated synthetic member accounts, then open the actual member-facing pages in another tab.</p>
                        </div>
                        <button class="debug-close-button" onClick={closeOverlay} aria-label="Close debugger"><FaSolidXmark /></button>
                    </header>

                    <Show when={authorized()} fallback={
                        <div class="debug-lab-access">
                            <h2>Access denied</h2>
                            <p>This tool requires admin@durham.ac.uk and every currently defined permission.</p>
                            <button class="secondary" onClick={closeOverlay}>Close</button>
                        </div>
                    }>
                        <div class="debug-real-warning" role="note">
                            <strong>These are real database records.</strong>
                            <span>Only synthetic @scenario.invalid accounts are created. They cannot sign in, receive email, or appear in normal member, event, or finance lists. Fixtures are removed after seven days; delete them sooner here.</span>
                        </div>

                        <div class="debug-real-layout">
                            <aside class="debug-real-sidebar">
                                <h2>Create a scenario</h2>
                                <For each={GROUPS}>
                                    {group => (
                                        <section class="debug-scenario-group">
                                            <h3>{group}</h3>
                                            <For each={SCENARIOS.filter(scenario => scenario.category === group)}>
                                                {scenario => (
                                                    <button
                                                        class="debug-scenario-choice"
                                                        classList={{ selected: selectedType() === scenario.type }}
                                                        onClick={() => setSelectedType(scenario.type)}
                                                    >
                                                        <strong>{scenario.title}</strong>
                                                        <small>{scenario.description}</small>
                                                    </button>
                                                )}
                                            </For>
                                        </section>
                                    )}
                                </For>
                                <div class="debug-spawn-action">
                                    <p><strong>{selectedDefinition().title}</strong></p>
                                    <button class="primary" onClick={createScenario} disabled={busy()}>
                                        {busy() ? "Working…" : "Create real scenario"}
                                    </button>
                                </div>

                                <section class="debug-spawned-list">
                                    <h2>Created scenarios</h2>
                                    <Show when={!scenarios.loading} fallback={<p class="debug-muted">Loading fixtures…</p>}>
                                        <Show when={!scenarios.error} fallback={
                                            <p class="debug-error">{scenarios.error?.message || "Could not load scenarios."}</p>
                                        }>
                                            <Show when={(scenarios()?.length || 0) > 0} fallback={<p class="debug-muted">No active fixtures.</p>}>
                                                <For each={scenarios()}>
                                                    {scenario => (
                                                        <button
                                                            class="debug-scenario-choice debug-created-choice"
                                                            classList={{ selected: activeScenario()?.id === scenario.id }}
                                                            onClick={() => setActiveId(scenario.id)}
                                                        >
                                                            <strong>{scenario.title.replace(/^DEBUG [a-f0-9-]+ \| /i, "")}</strong>
                                                            <small>Event #{scenario.event_id} · expires {formatDate(scenario.expires_at)}</small>
                                                        </button>
                                                    )}
                                                </For>
                                            </Show>
                                        </Show>
                                    </Show>
                                </section>
                            </aside>

                            <main class="debug-real-detail">
                                <Show when={error()}>
                                    <div class="debug-real-message" role="status">{error()}</div>
                                </Show>
                                <Show when={activeScenario()} fallback={
                                    <div class="debug-empty-state">
                                        <span class="debug-empty-icon">+</span>
                                        <h2>Create a scenario to begin</h2>
                                        <p>The debugger makes real, temporary event and synthetic-member records. The preview uses the normal website APIs and UI.</p>
                                    </div>
                                }>
                                    {scenario => (
                                        <article class="debug-real-card">
                                            <div class="debug-preview-heading">
                                                <div>
                                                    <span class="debug-lab-eyebrow">REAL EVENT · EVENT #{scenario().event_id}</span>
                                                    <h2>{scenario().title.replace(/^DEBUG [a-f0-9-]+ \| /i, "")}</h2>
                                                    <p>Created {formatDate(scenario().created_at)} · fixtures expire {formatDate(scenario().expires_at)}</p>
                                                </div>
                                                <button class="secondary outline" disabled={busy()} onClick={() => deleteScenario(scenario())}>Delete fixtures</button>
                                            </div>

                                            <section class="debug-preview-section">
                                                <h3>People in this scenario</h3>
                                                <p class="debug-muted">Each account has a specific scenario role. Configure its website roles and permissions, then open the event, profile, or executive page as that person. Preview access is temporary and read-limited.</p>
                                                <div class="debug-real-users">
                                                    <For each={scenario().users}>
                                                        {fixture => (
                                                            <div class="debug-real-user">
                                                                <div class="debug-user-identity">
                                                                    <strong>{fixture.first_name} {fixture.last_name}</strong>
                                                                    <small>{fixture.alias} persona · synthetic account #{fixture.user_id}</small>
                                                                    <div class="debug-preview-buttons">
                                                                        <button class="secondary" disabled={busy()} onClick={() => openMemberPreview(scenario(), fixture.alias, "event")}>Preview event as this person</button>
                                                                        <button class="secondary outline" disabled={busy()} onClick={() => openMemberPreview(scenario(), fixture.alias, "profile")}>Preview full profile</button>
                                                                        <button class="secondary outline" disabled={busy()} onClick={() => openMemberPreview(scenario(), fixture.alias, "exec")}>Preview executive page</button>
                                                                    </div>
                                                                </div>
                                                                <details class="debug-access-config">
                                                                    <summary>Configure roles and permissions</summary>
                                                                    <Show when={accessOptions()} fallback={
                                                                        <Show when={accessOptions.error} fallback={<p class="debug-muted">Loading role and permission options…</p>}>
                                                                            <p class="debug-error">{accessOptions.error?.message || "Could not load roles and permissions."}</p>
                                                                        </Show>
                                                                    }>
                                                                        {options => (
                                                                            <>
                                                                                <p class="debug-muted">These assignments affect only this synthetic account. Roles with “Executive” access also add the person to the preview-only committee view.</p>
                                                                                <div class="debug-access-grid">
                                                                                    <fieldset>
                                                                                        <legend>Website roles</legend>
                                                                                        <For each={options().roles}>
                                                                                            {role => (
                                                                                                <label class="debug-access-option">
                                                                                                    <input
                                                                                                        type="checkbox"
                                                                                                        checked={accessFor(fixture).roleIds.includes(role.id)}
                                                                                                        onChange={event => toggleRole(fixture, role.id, event.currentTarget.checked)}
                                                                                                    />
                                                                                                    <span>{role.name}{role.permissions.includes("exec.publish") ? " · Executive" : ""}</span>
                                                                                                </label>
                                                                                            )}
                                                                                        </For>
                                                                                    </fieldset>
                                                                                    <details class="debug-direct-permissions">
                                                                                        <summary>Additional individual permissions</summary>
                                                                                        <For each={options().permissions}>
                                                                                            {permission => (
                                                                                                <label class="debug-access-option">
                                                                                                    <input
                                                                                                        type="checkbox"
                                                                                                        checked={accessFor(fixture).permissionIds.includes(permission.id)}
                                                                                                        onChange={event => togglePermission(fixture, permission.id, event.currentTarget.checked)}
                                                                                                    />
                                                                                                    <span title={permission.description}>{permission.slug}</span>
                                                                                                </label>
                                                                                            )}
                                                                                        </For>
                                                                                    </details>
                                                                                </div>
                                                                                <button class="primary" disabled={busy()} onClick={() => saveAccess(scenario(), fixture)}>Save this person's access</button>
                                                                            </>
                                                                        )}
                                                                    </Show>
                                                                </details>
                                                            </div>
                                                        )}
                                                    </For>
                                                </div>
                                            </section>

                                            <Show when={scenario().scenario_type.startsWith("debt-")}>
                                                <section class="debug-preview-section">
                                                    <h3>Change the synthetic debt deadline</h3>
                                                    <p class="debug-muted">This updates only the fixture member's timeout. Reopen their preview to refresh the real warning or restriction.</p>
                                                    <div class="debug-real-actions">
                                                        <button class="secondary" disabled={busy()} onClick={() => updateDebtDeadline(scenario(), 8)}>Extend to 8 days</button>
                                                        <button class="secondary" disabled={busy()} onClick={() => updateDebtDeadline(scenario(), 3)}>Set to 3 days</button>
                                                        <button class="warning" disabled={busy()} onClick={() => updateDebtDeadline(scenario(), 0)}>Expire now</button>
                                                    </div>
                                                </section>
                                            </Show>

                                            <Show when={scenario().scenario_type.startsWith("offer-")}>
                                                <section class="debug-preview-section">
                                                    <h3>Advance the real waitlist</h3>
                                                    <p class="debug-muted">Expire the active synthetic offer immediately. The normal expiry and next-offer logic runs; no email is sent for fixture accounts.</p>
                                                    <button class="secondary" disabled={busy()} onClick={() => expireOffer(scenario())}>Expire offer and invite next</button>
                                                </section>
                                            </Show>
                                        </article>
                                    )}
                                </Show>
                            </main>
                        </div>
                    </Show>
                </div>
            </div>
        </Portal>
    );
}
