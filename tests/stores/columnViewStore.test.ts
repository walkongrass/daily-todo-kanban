import { get } from "svelte/store";
import { beforeEach, describe, expect, it } from "vitest";
import { COLUMN_VIEW_STORAGE_KEY, DEFAULT_COLUMN_VIEW_PREFS } from "@/ui/columnViewPreference";
import { columnViewStore, setColumnViewMode } from "@/stores/columnViewStore";

beforeEach(() => {
    localStorage.clear();
    columnViewStore.set({ ...DEFAULT_COLUMN_VIEW_PREFS });
});

describe("columnViewStore", () => {
    it("updates one column without touching the other", () => {
        setColumnViewMode("todo", "priority");
        expect(get(columnViewStore)).toEqual({ todo: "priority", doing: "flat" });
    });

    it("persists the shared preference for desktop and mobile", () => {
        setColumnViewMode("doing", "due");
        expect(JSON.parse(localStorage.getItem(COLUMN_VIEW_STORAGE_KEY) ?? "{}")).toEqual({
            todo: "flat",
            doing: "due"
        });
    });
});
