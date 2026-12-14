import { writable } from "svelte/store";
import type { ColumnViewMode } from "@/model/tasks";
import {
    loadColumnViewPrefs,
    saveColumnViewPrefs,
    type ColumnViewColumn,
    type ColumnViewPrefs
} from "@/ui/columnViewPreference";

/**
 * Display mode per todo/doing column, shared by the desktop board and the
 * mobile board in this app session. Persistence is per device (localStorage).
 */
export const columnViewStore = writable<ColumnViewPrefs>(loadColumnViewPrefs());

export function setColumnViewMode(column: ColumnViewColumn, mode: ColumnViewMode): void {
    columnViewStore.update((prefs) => {
        if (prefs[column] === mode) {
            return prefs;
        }
        const next = { ...prefs, [column]: mode };
        saveColumnViewPrefs(next);
        return next;
    });
}
