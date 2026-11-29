import { getDebugPreviewToken } from "./debugPreview";

export const IMPORTANT_ISSUES_CHANGED_EVENT = "ducc:important-issues-changed";
export const ACCOUNT_BALANCE_CHANGED_EVENT = "ducc:account-balance-changed";

export interface ImportantIssueAction {
    label: string;
    path: string;
}

export interface ImportantIssue {
    id: string;
    tone: "warning" | "success" | "info";
    title: string;
    message: string;
    actions: ImportantIssueAction[];
}

interface StoredIssues {
    issues: ImportantIssue[];
    dismissedIds: string[];
}

function storageKey(userId: number): string {
    return `ducc:important-issues:${userId}`;
}

function getStorage(): Storage {
    return getDebugPreviewToken() ? window.sessionStorage : window.localStorage;
}

function readStoredIssues(userId: number): StoredIssues {
    try {
        const stored = getStorage().getItem(storageKey(userId));
        if (!stored) return { issues: [], dismissedIds: [] };
        const value = JSON.parse(stored);
        if (!Array.isArray(value.issues) || !Array.isArray(value.dismissedIds)) {
            throw new Error("Stored important notifications have an invalid format.");
        }
        return value as StoredIssues;
    } catch (error) {
        console.error("Could not read persistent important notifications:", error);
        return { issues: [], dismissedIds: [] };
    }
}

function writeStoredIssues(userId: number, stored: StoredIssues): void {
    try {
        getStorage().setItem(storageKey(userId), JSON.stringify(stored));
        window.dispatchEvent(new Event(IMPORTANT_ISSUES_CHANGED_EVENT));
    } catch (error) {
        console.error("Could not save persistent important notifications:", error);
    }
}

export function getImportantIssues(userId: number): ImportantIssue[] {
    if (!Number.isInteger(userId) || userId <= 0) return [];
    return readStoredIssues(userId).issues;
}

export function isImportantIssueDismissed(userId: number, id: string): boolean {
    if (!Number.isInteger(userId) || userId <= 0) return false;
    return readStoredIssues(userId).dismissedIds.includes(id);
}

export function saveImportantIssue(userId: number, issue: ImportantIssue): void {
    if (!Number.isInteger(userId) || userId <= 0) return;
    const stored = readStoredIssues(userId);
    if (stored.dismissedIds.includes(issue.id)) return;
    const index = stored.issues.findIndex(existing => existing.id === issue.id);
    if (index === -1) stored.issues.push(issue);
    else stored.issues[index] = issue;
    writeStoredIssues(userId, stored);
}

export function dismissImportantIssue(userId: number, id: string): void {
    if (!Number.isInteger(userId) || userId <= 0) return;
    const stored = readStoredIssues(userId);
    stored.issues = stored.issues.filter(issue => issue.id !== id);
    if (!stored.dismissedIds.includes(id)) stored.dismissedIds.push(id);
    stored.dismissedIds = stored.dismissedIds.slice(-50);
    writeStoredIssues(userId, stored);
}

export function removeImportantIssue(userId: number, id: string): void {
    if (!Number.isInteger(userId) || userId <= 0) return;
    const stored = readStoredIssues(userId);
    stored.issues = stored.issues.filter(issue => issue.id !== id);
    writeStoredIssues(userId, stored);
}

export function notifyAccountBalanceChanged(): void {
    window.dispatchEvent(new Event(ACCOUNT_BALANCE_CHANGED_EVENT));
}
