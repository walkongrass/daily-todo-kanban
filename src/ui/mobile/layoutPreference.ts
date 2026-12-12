/**
 * Remembers the mobile board layout on this device only.
 *
 * The preference is presentational, so it lives in localStorage rather than
 * the synced plugin settings: another device may want a different layout.
 */
export type MobileLayout = "grouped" | "paged" | "timeline";

/** The layout toggle's three-state cycle: grouped → paged → timeline. */
export function nextMobileLayout(layout: MobileLayout): MobileLayout {
    switch (layout) {
        case "grouped":
            return "paged";
        case "paged":
            return "timeline";
        default:
            return "grouped";
    }
}

export const MOBILE_LAYOUT_STORAGE_KEY = "daily-todo-mobile-layout";

interface ReadableStorage {
    getItem(key: string): string | null;
}

interface WritableStorage {
    setItem(key: string, value: string): void;
}

function defaultStorage(): ReadableStorage & WritableStorage {
    try {
        return localStorage;
    } catch {
        // Storage can be unavailable in hardened webviews; a static fallback
        // keeps the board working with the default layout.
        return {
            getItem: () => null,
            setItem: () => undefined
        };
    }
}

export function parseMobileLayout(value: string | null): MobileLayout {
    return value === "paged" || value === "timeline" ? value : "grouped";
}

export function loadMobileLayout(
    storage: ReadableStorage = defaultStorage()
): MobileLayout {
    try {
        return parseMobileLayout(storage.getItem(MOBILE_LAYOUT_STORAGE_KEY));
    } catch {
        return "grouped";
    }
}

export function saveMobileLayout(
    layout: MobileLayout,
    storage: WritableStorage = defaultStorage()
): void {
    try {
        storage.setItem(MOBILE_LAYOUT_STORAGE_KEY, layout);
    } catch {
        // Losing a layout preference must never break the board.
    }
}
