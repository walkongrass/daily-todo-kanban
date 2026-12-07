import { describe, expect, it } from "vitest";
import { setMessages, t } from "@/i18n";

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
