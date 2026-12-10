/**
 * Thin adapter over the browser/Electron Notification API.
 *
 * SiYuan desktop runs in Electron, where `Notification` behaves like the web
 * API. Browsers and the mobile shell may not support it; callers fall back to
 * in-app messages when {@link notificationState} is not `granted`.
 */
export type NotificationState = "granted" | "denied" | "default" | "unsupported";

export function notificationState(): NotificationState {
    if (typeof window === "undefined" || !("Notification" in window)) {
        return "unsupported";
    }
    const permission = Notification.permission;
    if (permission === "granted" || permission === "denied") {
        return permission;
    }
    return "default";
}

/** Requests permission when it has not been decided yet. */
export async function requestNotificationPermission(): Promise<NotificationState> {
    const state = notificationState();
    if (state !== "default") {
        return state;
    }
    try {
        const result = await Notification.requestPermission();
        return result === "granted" || result === "denied" ? result : "default";
    } catch {
        return "denied";
    }
}

/** Shows a system notification; returns false when unsupported or denied. */
export function showSystemNotification(
    title: string,
    body: string,
    onClick?: () => void
): boolean {
    if (notificationState() !== "granted") {
        return false;
    }
    try {
        const notification = new Notification(title, { body });
        if (onClick) {
            notification.onclick = () => {
                onClick();
                notification.close();
            };
        }
        return true;
    } catch {
        return false;
    }
}
