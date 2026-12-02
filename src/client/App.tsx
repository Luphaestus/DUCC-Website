import { ParentProps, onMount, onCleanup, createSignal, Show, ErrorBoundary, createEffect, createResource, For } from "solid-js";
import { useNavigate, useSearchParams } from "@solidjs/router";
import Navbar from "./components/Navbar";
import Background from "./components/Background";
/* ============================================================================
 * START TEMPORARY URL THEME OVERRIDE - REMOVE THIS BLOCK LATER
 * ============================================================================ */
import {
  currentThemeFamily,
  applyTheme,
  getThemeChoice,
  getSchemeChoice,
  THEME_OPTIONS,
  SCHEME_OPTIONS,
  type ThemeChoice,
  type ColorSchemeChoice,
} from "./utils/theme";
/* ============================================================================
 * END TEMPORARY URL THEME OVERRIDE
 * ============================================================================ */
import NotificationContainer from "./components/NotificationContainer";
import Footer from "./components/Footer";
import { initUpdates, onUpdate } from "./utils/updates";
import { ErrorView, NoInternetPage } from "./pages/ErrorPage";
import { TbFillAlertHexagon } from "solid-icons/tb";
import PresidentGoodbyeOverlay from "./components/PresidentGoodbyeOverlay";
import InstallOverlay from "./components/InstallOverlay";
import { NoInternetEvent } from "./utils/events/events";
import { isServerConnected } from "./connection";
import { initPWA } from "./utils/pwa";
import { showGoodbye } from "./stores/presidentGoodbye"; 
import { apiRequest } from "./utils/api";
import { triggerExecGoodbye } from "./stores/presidentGoodbye";
import { useAuth } from "./stores/auth";
import { useNotifications } from "./stores/notifications";
import { clearAllClientCaches, clearApiCache } from "./utils/api";
import {
  DEBUG_PREVIEW_CHANGED_EVENT,
  DEBUG_PREVIEW_EVENT_PATH_KEY,
  DEBUG_PREVIEW_PERSONA_KEY,
  DEBUG_PREVIEW_TITLE_KEY,
  DEBUG_PREVIEW_TOKEN_KEY,
  notifyDebugPreviewChanged
} from "./utils/debugPreview";
import {
  dismissImportantIssue,
  ACCOUNT_BALANCE_CHANGED_EVENT,
  getImportantIssues,
  IMPORTANT_ISSUES_CHANGED_EVENT,
  isImportantIssueDismissed,
  removeImportantIssue,
  saveImportantIssue,
  type ImportantIssue
} from "./utils/importantIssues";

export default function App(props: ParentProps) {
  const navigate = useNavigate();
  window.solidNavigate = navigate;
  const { notify } = useNotifications();
  const { user, refetchUser } = useAuth();
  const [isOffline, setIsOffline] = createSignal(!isServerConnected);
  const [debugPreviewTitle, setDebugPreviewTitle] = createSignal("");
  const [debugPreviewPersona, setDebugPreviewPersona] = createSignal("");
  const [debugPreviewEventPath, setDebugPreviewEventPath] = createSignal("");
  const [importantIssues, setImportantIssues] = createSignal<ImportantIssue[]>([]);
  const [debtStatus, { refetch: refetchDebtStatus }] = createResource(
    () => user()?.id ?? null,
    async userId => {
      if (!userId) return null;
      try {
        return await apiRequest("GET", "/api/user/debt-status", null, true);
      } catch (error) {
        console.error("Could not check the member debt status:", error);
        return null;
      }
    }
  );

  const syncDebugPreview = () => {
    try {
      setDebugPreviewTitle(window.sessionStorage.getItem(DEBUG_PREVIEW_TITLE_KEY) || "");
      setDebugPreviewPersona(window.sessionStorage.getItem(DEBUG_PREVIEW_PERSONA_KEY) || "");
      setDebugPreviewEventPath(window.sessionStorage.getItem(DEBUG_PREVIEW_EVENT_PATH_KEY) || "");
    } catch (error) {
      console.error("Could not read the debug preview state:", error);
      setDebugPreviewTitle("");
      setDebugPreviewPersona("");
      setDebugPreviewEventPath("");
    }
  };

  const syncImportantIssues = () => {
    const userId = Number(user()?.id || 0);
    setImportantIssues(userId > 0 ? getImportantIssues(userId) : []);
  };

  const dismissIssue = (id: string) => {
    const userId = Number(user()?.id || 0);
    dismissImportantIssue(userId, id);
    syncImportantIssues();
  };

  const exitDebugPreview = async () => {
    try {
      window.sessionStorage.removeItem(DEBUG_PREVIEW_TOKEN_KEY);
      window.sessionStorage.removeItem(DEBUG_PREVIEW_TITLE_KEY);
      window.sessionStorage.removeItem(DEBUG_PREVIEW_PERSONA_KEY);
      window.sessionStorage.removeItem(DEBUG_PREVIEW_EVENT_PATH_KEY);
    } catch (error) {
      console.error("Could not clear the debug preview state:", error);
      return;
    }
    clearApiCache();
    notifyDebugPreviewChanged();
    await refetchUser();
    navigate("/debug");
  };

  /* ==========================================================================
   * START TEMPORARY URL THEME OVERRIDE - REMOVE THIS BLOCK LATER
   * Supports ?theme=<family>&scheme=<light|dark|auto> without saving to storage
   * ========================================================================== */
  const [searchParams] = useSearchParams();
  const validThemes = new Set<string>(THEME_OPTIONS.map((o) => o.value));
  const validSchemes = new Set<string>(SCHEME_OPTIONS.map((o) => o.value));

  createEffect(() => {
    const rawTheme = Array.isArray(searchParams.theme) ? searchParams.theme[0] : searchParams.theme;
    const rawScheme = Array.isArray(searchParams.scheme) ? searchParams.scheme[0] : searchParams.scheme;

    const theme = rawTheme && validThemes.has(rawTheme)
      ? (rawTheme as ThemeChoice)
      : getThemeChoice();

    const scheme = rawScheme && validSchemes.has(rawScheme)
      ? (rawScheme as ColorSchemeChoice)
      : getSchemeChoice();

    applyTheme(theme, scheme, false);
  });
  /* ==========================================================================
   * END TEMPORARY URL THEME OVERRIDE
   * ========================================================================== */

  const isDynamicImportError = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error || '');
    return /(?:failed to fetch|error loading) dynamically imported module|chunkloaderror/i.test(message);
  };

  const isNetworkError = (error: unknown) => {
    const message = error instanceof Error ? `${error.name} ${error.message}` : String(error || '');
    return /networkerror|failed to fetch|load failed|network request failed/i.test(message);
  };

  const recoverFromStaleAssets = () => {
    const recoveryKey = 'ducc:asset-recovery-at';
    const now = Date.now();
    try {
      const lastRecovery = Number(sessionStorage.getItem(recoveryKey) || 0);
      if (lastRecovery && now - lastRecovery < 30_000) return;
      sessionStorage.setItem(recoveryKey, String(now));
    } catch (error) {
      console.warn('Could not record asset recovery attempt:', error);
    }

    console.warn('An application module failed to load; clearing cached files and reloading.');
    void clearAllClientCaches().finally(() => window.location.reload());
  };

  createEffect(() => {
    const currentUser = user();
    const status = debtStatus();
    if (!currentUser) {
      setImportantIssues([]);
      return;
    }
    const userId = Number(currentUser.id);
    syncImportantIssues();
    if (debtStatus.loading || !status) return;

    const existingDebtIssues = getImportantIssues(userId)
      .filter(issue => issue.id.startsWith(`debt:${userId}:`));
    if (!status.overLimit) {
      if (existingDebtIssues.length > 0) {
        const [issue, ...duplicates] = existingDebtIssues;
        saveImportantIssue(userId, {
          ...issue,
          tone: "success",
          title: "Debt cleared — event sign-ups are available",
          message: "Your balance is back within the club limit. You can sign up for events again.",
          actions: [{ label: "Browse events", path: "/events" }]
        });
        duplicates.forEach(duplicate => dismissImportantIssue(userId, duplicate.id));
      }
      syncImportantIssues();
      return;
    }
    if (!status.startedAt) return;

    const id = `debt:${userId}:${status.startedAt}:${status.restricted ? "restricted" : "warning"}`;
    const previousStateId = `debt:${userId}:${status.startedAt}:${status.restricted ? "warning" : "restricted"}`;
    removeImportantIssue(userId, previousStateId);
    if (isImportantIssueDismissed(userId, id)) return;
    saveImportantIssue(userId, {
      id,
      tone: status.restricted ? "warning" : "info",
      title: status.restricted ? "Event sign-ups paused due to debt" : "Debt payment deadline approaching",
      message: status.restricted
        ? "Your debt deadline has passed, so you cannot sign up for events until you arrange repayment."
        : `Your balance is below the club limit. You have ${status.daysRemaining ?? 0} day(s) to agree a repayment plan before event sign-ups are paused.`,
      actions: [{ label: "View balance", path: "/profile/balance" }]
    });
    syncImportantIssues();
  });

  onMount(() => {
    initPWA();
    initUpdates();
    syncDebugPreview();
    syncImportantIssues();
    window.addEventListener(DEBUG_PREVIEW_CHANGED_EVENT, syncDebugPreview);
    window.addEventListener(IMPORTANT_ISSUES_CHANGED_EVENT, syncImportantIssues);
    window.addEventListener("storage", syncImportantIssues);
    const handleBalanceChange = () => refetchDebtStatus();
    window.addEventListener(ACCOUNT_BALANCE_CHANGED_EVENT, handleBalanceChange);
    const debtRefreshInterval = window.setInterval(() => {
      if (user()?.id && debtStatus()?.overLimit) refetchDebtStatus();
    }, 60_000);
    const updateCleanup = onUpdate(event => {
      const currentUserId = Number(user()?.id || 0);
      if (event.type === "balance_update" && Number(event.data?.userId) === currentUserId) {
        refetchDebtStatus();
      }
    });

    const handleNetworkOrAssetError = (error: unknown) => {
      if (isDynamicImportError(error)) {
        recoverFromStaleAssets();
      } else if (isNetworkError(error)) {
        void clearAllClientCaches();
      }
    };
    const handleWindowError = (event: ErrorEvent) => {
      handleNetworkOrAssetError(event.error || event.message);
    };
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      handleNetworkOrAssetError(event.reason);
    };
    window.addEventListener('error', handleWindowError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    // Check for goodbye role
    const u = user();
    if (u && u.goodbye_role) {
        triggerExecGoodbye(u, u.goodbye_role);
    }
    const cleanup = NoInternetEvent.subscribe(() => {
        setIsOffline(!isServerConnected);
    });

    const generalUpdateCleanup = onUpdate((event) => {
        if (event.type === 'upcoming_event') {
            notify(
                'Event Starting Soon',
                `Reminder: "${event.data.title}" starts at ${event.data.startTime}!`,
                'info',
                10000
            );
        }
    });

    // Listen for PUSH notifications when the app is open
    const handleSWMessage = (event: MessageEvent) => {
        if (event.data && event.data.type === 'PUSH_NOTIFICATION_RECEIVED') {
            const { title, body } = event.data.notification;
            notify(title, body, 'info', 8000);
        }
    };

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', handleSWMessage);
    }

    onCleanup(() => {
        cleanup();
        updateCleanup();
        generalUpdateCleanup();
        window.removeEventListener('error', handleWindowError);
        window.removeEventListener('unhandledrejection', handleUnhandledRejection);
        window.removeEventListener(DEBUG_PREVIEW_CHANGED_EVENT, syncDebugPreview);
        window.removeEventListener(IMPORTANT_ISSUES_CHANGED_EVENT, syncImportantIssues);
        window.removeEventListener("storage", syncImportantIssues);
        window.removeEventListener(ACCOUNT_BALANCE_CHANGED_EVENT, handleBalanceChange);
        window.clearInterval(debtRefreshInterval);
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.removeEventListener('message', handleSWMessage);
        }
    });
  });

  return (
    <>
      <Show when={currentThemeFamily() !== "labs"}>
        <Background />
      </Show>
      <Navbar />
      <main class="container">
        <Show when={debugPreviewTitle() || importantIssues().length > 0}>
          <div class="app-status-banners">
            <Show when={debugPreviewTitle()}>
              <aside class="debug-preview-ribbon" role="status">
                <div><strong>{debugPreviewPersona() || "Synthetic member view"}</strong><span>{debugPreviewTitle()} · limited to this synthetic account</span></div>
                <div class="debug-preview-actions">
                  <Show when={debugPreviewEventPath()}>
                    <button class="secondary outline" onClick={() => navigate(debugPreviewEventPath())}>Return to scenario event</button>
                  </Show>
                  <button class="secondary" onClick={exitDebugPreview}>Exit preview</button>
                </div>
              </aside>
            </Show>
            <For each={importantIssues()}>
              {issue => (
                <aside class={`important-issue-banner tone-${issue.tone}`} role="status">
                  <div class="important-issue-content">
                    <strong>{issue.title}</strong>
                    <p>{issue.message}</p>
                  </div>
                  <div class="important-issue-actions">
                    <For each={issue.actions}>
                      {action => <button class="secondary" onClick={() => navigate(action.path)}>{action.label}</button>}
                    </For>
                    <button class="important-issue-dismiss" aria-label={`Dismiss: ${issue.title}`} onClick={() => dismissIssue(issue.id)}>Dismiss</button>
                  </div>
                </aside>
              )}
            </For>
          </div>
        </Show>
        <Show when={isOffline()}>
            <NoInternetPage />
        </Show>
        <div id="solid-root">
          <ErrorBoundary fallback={(err) => {
            console.error("Global App Error:", err);
            if (isDynamicImportError(err)) recoverFromStaleAssets();
            return (
              <ErrorView
                id="global-error"
                viewId="error"
                icon={TbFillAlertHexagon}
                iconClass="critical-error-icon"
                title="Something went wrong"
                message={`We've encountered an unexpected error.<br><small>${err?.message || err}</small>`}
              />
            );
          }}>
            {props.children}
          </ErrorBoundary>
        </div>
      </main>
      <NotificationContainer />
      <Footer />
      <Show when={showGoodbye()}>
        <PresidentGoodbyeOverlay />
      </Show>
      <Show when={currentThemeFamily() !== "labs"}>
        <InstallOverlay />
      </Show>
    </>
  );
}