export const DEBUG_PREVIEW_TOKEN_KEY = "ducc:debug-preview-token";
export const DEBUG_PREVIEW_TITLE_KEY = "ducc:debug-preview-title";
export const DEBUG_PREVIEW_PERSONA_KEY = "ducc:debug-preview-persona";
export const DEBUG_PREVIEW_EVENT_PATH_KEY = "ducc:debug-preview-event-path";
export const DEBUG_PREVIEW_CHANGED_EVENT = "ducc:debug-preview-changed";

export function getDebugPreviewToken(): string | null {
    try {
        return window.sessionStorage.getItem(DEBUG_PREVIEW_TOKEN_KEY);
    } catch (error) {
        console.error("Could not read the debug preview token:", error);
        return null;
    }
}

export function notifyDebugPreviewChanged(): void {
    window.dispatchEvent(new Event(DEBUG_PREVIEW_CHANGED_EVENT));
}
