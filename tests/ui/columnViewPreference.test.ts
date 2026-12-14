import { describe, expect, it } from "vitest";
import {
    COLUMN_VIEW_STORAGE_KEY,
    loadColumnViewPrefs,
    parseColumnViewMode,
    saveColumnViewPrefs
} from "@/ui/columnViewPreference";

function memoryStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => {
            data.set(key, value);
        },
        dump: () => Object.fromEntries(data)
    };
}

describe("column view preference", () => {
    it("defaults both columns to flat when nothing is stored", () => {
        expect(loadColumnViewPrefs(memoryStorage())).toEqual({ todo: "flat", doing: "flat" });
    });

    it("round-trips both column modes through one versioned key", () => {
        const storage = memoryStorage();
        saveColumnViewPrefs({ todo: "priority", doing: "due" }, storage);
        expect(storage.dump()[COLUMN_VIEW_STORAGE_KEY]).toBe(
            '{"todo":"priority","doing":"due"}'
        );
        expect(loadColumnViewPrefs(storage)).toEqual({ todo: "priority", doing: "due" });
    });

    it("falls back to flat per column for invalid or missing modes", () => {
        const storage = memoryStorage({
            [COLUMN_VIEW_STORAGE_KEY]: '{"todo":"start","doing":"nope"}'
        });
        expect(loadColumnViewPrefs(storage)).toEqual({ todo: "start", doing: "flat" });
    });

    it("falls back to flat for malformed JSON", () => {
        const storage = memoryStorage({ [COLUMN_VIEW_STORAGE_KEY]: "{not json" });
        expect(loadColumnViewPrefs(storage)).toEqual({ todo: "flat", doing: "flat" });
    });

    it("never throws when storage is unavailable", () => {
        const broken = {
            getItem: () => {
                throw new Error("blocked");
            },
            setItem: () => {
                throw new Error("blocked");
            }
        };
        expect(loadColumnViewPrefs(broken)).toEqual({ todo: "flat", doing: "flat" });
        expect(() => saveColumnViewPrefs({ todo: "due", doing: "start" }, broken)).not.toThrow();
    });

    it("accepts exactly the four known modes", () => {
        expect(parseColumnViewMode("flat")).toBe("flat");
        expect(parseColumnViewMode("priority")).toBe("priority");
        expect(parseColumnViewMode("start")).toBe("start");
        expect(parseColumnViewMode("due")).toBe("due");
        expect(parseColumnViewMode("done")).toBe("flat");
        expect(parseColumnViewMode(2)).toBe("flat");
    });
});
