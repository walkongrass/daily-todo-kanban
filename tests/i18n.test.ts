import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { setMessages, t } from "@/i18n";

function loadLocale(fileName: string): Record<string, string> {
    return JSON.parse(
        readFileSync(resolve(process.cwd(), "i18n", fileName), "utf8")
    ) as Record<string, string>;
}

describe("locale files", () => {
    it("define the same non-empty keys in every locale", () => {
        const locales = {
            zh_CN: loadLocale("zh_CN.json"),
            en_US: loadLocale("en_US.json")
        };
        expect(Object.keys(locales.zh_CN).sort()).toEqual(Object.keys(locales.en_US).sort());
        for (const [name, messages] of Object.entries(locales)) {
            const emptyKeys = Object.entries(messages)
                .filter(([, value]) => typeof value !== "string" || value.trim() === "")
                .map(([key]) => key);
            expect(emptyKeys, `${name} has empty values`).toEqual([]);
        }
    });

    it("uses a distinct English label for progress entries and progress values", () => {
        const en_US = loadLocale("en_US.json");
        // The progress slider is "Progress"; the timestamped entries are
        // "Updates", so a card can show "3 Updates" next to its progress bar.
        expect(en_US.logs).toBe("Updates");
        expect(en_US.logs).not.toBe(en_US.progress);
    });
});

describe("i18n", () => {
    it("returns the key when no message or fallback exists", () => {
        setMessages({});
        expect(t("missing")).toBe("missing");
    });

    it("prefers the loaded message over the fallback", () => {
        setMessages({ hello: "你好" });
        expect(t("hello", "fallback")).toBe("你好");
        expect(t("missing", "fallback")).toBe("fallback");
    });
});
