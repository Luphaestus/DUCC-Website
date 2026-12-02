// src/utils/emailCooldown.ts
import { createSignal, onCleanup, onMount } from "solid-js";

export type EmailCooldownType = "reset" | "verification";

export const EMAIL_COOLDOWN_SECONDS = 60;

function getKey(type: EmailCooldownType) {
    return `ducc_email_cooldown_${type}`;
}

export function getRemainingCooldown(type: EmailCooldownType): number {
    try {
        const expiresAt = Number(localStorage.getItem(getKey(type)) || 0);
        if (!Number.isFinite(expiresAt)) return 0;
        const diff = Math.ceil((expiresAt - Date.now()) / 1000);
        return diff > 0 ? diff : 0;
    } catch {
        return 0;
    }
}

export function startEmailCooldown(type: EmailCooldownType, seconds = EMAIL_COOLDOWN_SECONDS): number {
    const expiresAt = Date.now() + seconds * 1000;
    try {
        localStorage.setItem(getKey(type), String(expiresAt));
    } catch {}
    return seconds;
}

export function useEmailCooldown(type: EmailCooldownType) {
    const [remaining, setRemaining] = createSignal(getRemainingCooldown(type));

    const refresh = () => setRemaining(getRemainingCooldown(type));

    const start = (seconds = EMAIL_COOLDOWN_SECONDS) => {
        setRemaining(startEmailCooldown(type, seconds));
    };

    onMount(() => {
        refresh();
        const id = setInterval(refresh, 500);
        onCleanup(() => clearInterval(id));
    });

    return {
        remaining,
        isCoolingDown: () => remaining() > 0,
        start,
    };
}