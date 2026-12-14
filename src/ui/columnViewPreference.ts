import type { ColumnViewMode } from "@/model/tasks";

/**
 * Remembers the display mode of the todo/doing columns on this device only.
 *
 * The preference is presentational, so it lives in localStorage rather than
 * the synced plugin settings: another device may want a different view.
 */
export type ColumnViewColumn = "todo" | "doing";

export interface ColumnViewPrefs {
    todo: ColumnViewMode;
    doing: ColumnViewMode;
}

export const COLUMN_VIEW_STORAGE_KEY = "siyuan-todo-kanban-column-view-v1";

export const DEFAULT_COLUMN_VIEW_PREFS: ColumnViewPrefs = {
    todo: "flat",
    doing: "flat"
};

const COLUMN_VIEW_MODES: ColumnViewMode[] = ["flat", "priority", "start", "due"];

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
        return {
            getItem: () => null,
            setItem: () => undefined
        };
    }
}

/** Unknown or missing values fall back to the flat list. */
export function parseColumnViewMode(value: unknown): ColumnViewMode {
    return typeof value === "string" && (COLUMN_VIEW_MODES as string[]).includes(value)
        ? (value as ColumnViewMode)
        : "flat";
}

export function loadColumnViewPrefs(
    storage: ReadableStorage = defaultStorage()
): ColumnViewPrefs {
    try {
        const raw = storage.getItem(COLUMN_VIEW_STORAGE_KEY);
        if (raw === null) {
            return { ...DEFAULT_COLUMN_VIEW_PREFS };
        }
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null) {
            return { ...DEFAULT_COLUMN_VIEW_PREFS };
        }
        const record = parsed as Record<string, unknown>;
        return {
            todo: parseColumnViewMode(record.todo),
            doing: parseColumnViewMode(record.doing)
        };
    } catch {
        return { ...DEFAULT_COLUMN_VIEW_PREFS };
    }
}

export function saveColumnViewPrefs(
    prefs: ColumnViewPrefs,
    storage: WritableStorage = defaultStorage()
): void {
    try {
        storage.setItem(
            COLUMN_VIEW_STORAGE_KEY,
            JSON.stringify({ todo: prefs.todo, doing: prefs.doing })
        );
    } catch {
        // Losing a display preference must never break the board.
    }
}
