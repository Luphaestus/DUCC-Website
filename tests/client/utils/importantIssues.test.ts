import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    dismissImportantIssue,
    getImportantIssues,
    isImportantIssueDismissed,
    saveImportantIssue
} from "../../../src/client/utils/importantIssues";

function createStorage(): Storage {
    const values = new Map<string, string>();
    return {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => { values.set(key, String(value)); },
        removeItem: key => { values.delete(key); },
        clear: () => { values.clear(); },
        key: index => [...values.keys()][index] ?? null,
        get length() {
            return values.size;
        }
    };
}

describe("persistent important issues", () => {
    let localStorage: Storage;
    let sessionStorage: Storage;

    beforeEach(() => {
        localStorage = createStorage();
        sessionStorage = createStorage();
        vi.stubGlobal("window", {
            localStorage,
            sessionStorage,
            dispatchEvent: vi.fn()
        });
    });

    afterEach(() => vi.unstubAllGlobals());

    it("keeps an issue until dismissed and does not recreate a dismissed issue", () => {
        const issue = {
            id: "debt-warning:42",
            tone: "warning" as const,
            title: "Debt deadline approaching",
            message: "Pay by the deadline.",
            actions: [{ label: "View balance", path: "/profile/balance" }]
        };

        saveImportantIssue(42, issue);
        expect(getImportantIssues(42)).toEqual([issue]);
        dismissImportantIssue(42, issue.id);
        saveImportantIssue(42, issue);

        expect(getImportantIssues(42)).toEqual([]);
        expect(isImportantIssueDismissed(42, issue.id)).toBe(true);
    });

    it("stores synthetic preview issues in the tab session, not the real account store", () => {
        sessionStorage.setItem("ducc:debug-preview-token", "preview-token");
        const issue = {
            id: "waitlist-accepted:101",
            tone: "success" as const,
            title: "Waitlist place accepted",
            message: "You are attending.",
            actions: [{ label: "View event", path: "/event/10" }]
        };

        saveImportantIssue(101, issue);

        expect(getImportantIssues(101)).toEqual([issue]);
        expect(localStorage.length).toBe(0);
    });
});
