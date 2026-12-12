import { getFrontend } from "siyuan";

/**
 * True on the mobile app ("mobile") and a phone browser ("browser-mobile").
 *
 * SiYuan's mobile frontend has no custom tabs and ignores `openTab` (the app
 * build replaces it with a no-op), so every mobile-only surface is gated on
 * this single check instead of a user-agent sniff.
 */
export function isMobileFrontend(frontend: string = getFrontend()): boolean {
    return frontend.endsWith("mobile");
}
