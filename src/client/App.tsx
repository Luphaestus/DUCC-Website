import { ParentProps, onMount, onCleanup, createSignal, Show, ErrorBoundary, createEffect } from "solid-js";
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

import { triggerExecGoodbye } from "./stores/presidentGoodbye";
import { useAuth } from "./stores/auth";
import { useNotifications } from "./stores/notifications";

export default function App(props: ParentProps) {
  const navigate = useNavigate();
  window.solidNavigate = navigate;
  const { notify } = useNotifications();
  const { user } = useAuth();
  const [isOffline, setIsOffline] = createSignal(!isServerConnected);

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

  // Handle dynamic import errors (common after redeploy)
  window.addEventListener('error', (e) => {
    if (e.message?.includes('error loading dynamically imported module')) {
        console.warn('Hashed module not found, refreshing page...');
        window.location.reload();
    }
  }, true);

  onMount(() => {
    initPWA();
    initUpdates();

    // Check for goodbye role
    const u = user();
    if (u && u.goodbye_role) {
        triggerExecGoodbye(u, u.goodbye_role);
    }
    const cleanup = NoInternetEvent.subscribe(() => {
        setIsOffline(!isServerConnected);
    });

    const updateCleanup = onUpdate((event) => {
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
        <Show when={isOffline()}>
            <NoInternetPage />
        </Show>
        <div id="solid-root">
          <ErrorBoundary fallback={(err) => {
            console.error("Global App Error:", err);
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