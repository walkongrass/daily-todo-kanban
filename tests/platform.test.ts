import { describe, expect, it } from "vitest";
import { isMobileFrontend } from "@/platform";

// getFrontend() values come from the SiYuan app: the mobile app reports
// "mobile" and a phone browser reports "browser-mobile".
describe("isMobileFrontend", () => {
    it("treats the mobile app frontend as mobile", () => {
        expect(isMobileFrontend("mobile")).toBe(true);
    });

    it("treats the mobile browser frontend as mobile", () => {
        expect(isMobileFrontend("browser-mobile")).toBe(true);
    });

    it.each(["desktop", "desktop-window", "browser-desktop"])(
        "keeps %s on the desktop path",
        (frontend) => {
            expect(isMobileFrontend(frontend)).toBe(false);
        }
    );
});
