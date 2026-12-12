import { describe, expect, it, vi } from "vitest";
import {
    MOBILE_LAYOUT_STORAGE_KEY,
    loadMobileLayout,
    nextMobileLayout,
    saveMobileLayout
} from "@/ui/mobile/layoutPreference";

describe("mobile layout preference", () => {
    it("defaults to the grouped layout when nothing is stored", () => {
        expect(loadMobileLayout({ getItem: () => null })).toBe("grouped");
    });

    it("restores the paged layout from storage", () => {
        expect(loadMobileLayout({ getItem: () => "paged" })).toBe("paged");
    });

    it("restores the timeline layout from storage", () => {
        expect(loadMobileLayout({ getItem: () => "timeline" })).toBe("timeline");
    });

    it("cycles grouped to paged to timeline and back", () => {
        expect(nextMobileLayout("grouped")).toBe("paged");
        expect(nextMobileLayout("paged")).toBe("timeline");
        expect(nextMobileLayout("timeline")).toBe("grouped");
    });

    it("falls back to grouped for unknown stored values", () => {
        expect(loadMobileLayout({ getItem: () => "grid" })).toBe("grouped");
    });

    it("writes the chosen layout under the mobile layout key", () => {
        const setItem = vi.fn();
        saveMobileLayout("paged", { setItem });
        expect(setItem).toHaveBeenCalledWith(MOBILE_LAYOUT_STORAGE_KEY, "paged");
        saveMobileLayout("timeline", { setItem });
        expect(setItem).toHaveBeenCalledWith(MOBILE_LAYOUT_STORAGE_KEY, "timeline");
    });

    it("survives storage that throws", () => {
        expect(
            loadMobileLayout({
                getItem: () => {
                    throw new Error("denied");
                }
            })
        ).toBe("grouped");
        expect(() =>
            saveMobileLayout("grouped", {
                setItem: () => {
                    throw new Error("denied");
                }
            })
        ).not.toThrow();
    });
});
