import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isElectron, saveTextFile } from "@/ui/saveFile";

const ORIGINAL_USER_AGENT = window.navigator.userAgent;

const createObjectURL = vi.fn(() => "blob:mock");
const revokeObjectURL = vi.fn();
let clickSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    Object.defineProperty(URL, "createObjectURL", {
        value: createObjectURL,
        configurable: true
    });
    Object.defineProperty(URL, "revokeObjectURL", {
        value: revokeObjectURL,
        configurable: true
    });
    clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {});
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
});

afterEach(() => {
    delete (window as any).showSaveFilePicker;
    Object.defineProperty(window.navigator, "userAgent", {
        value: ORIGINAL_USER_AGENT,
        configurable: true
    });
    clickSpy.mockRestore();
});

describe("isElectron", () => {
    it("detects an Electron user agent", () => {
        expect(isElectron()).toBe(false);
        Object.defineProperty(window.navigator, "userAgent", {
            value: "Mozilla/5.0 Electron/44.0.0",
            configurable: true
        });
        expect(isElectron()).toBe(true);
    });
});

describe("saveTextFile", () => {
    it("uses the file picker in a browser and writes the blob", async () => {
        const write = vi.fn().mockResolvedValue(undefined);
        const close = vi.fn().mockResolvedValue(undefined);
        (window as any).showSaveFilePicker = vi.fn().mockResolvedValue({
            createWritable: async () => ({ write, close })
        });

        await expect(saveTextFile("a.md", "# hi")).resolves.toBe("saved");

        expect((window as any).showSaveFilePicker).toHaveBeenCalledWith(
            expect.objectContaining({ suggestedName: "a.md" })
        );
        expect(write).toHaveBeenCalledWith(expect.any(Blob));
        expect(close).toHaveBeenCalledTimes(1);
        expect(clickSpy).not.toHaveBeenCalled();
    });

    it("falls back to an anchor when no picker exists", async () => {
        await expect(saveTextFile("a.md", "# hi")).resolves.toBe("saved");

        expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
        expect(clickSpy).toHaveBeenCalledTimes(1);
        const anchor = clickSpy.mock.instances[0] as HTMLAnchorElement;
        expect(anchor.download).toBe("a.md");
        expect(anchor.href).toContain("blob:mock");
    });

    it("reports a cancelled picker without downloading", async () => {
        (window as any).showSaveFilePicker = vi
            .fn()
            .mockRejectedValue(new DOMException("aborted", "AbortError"));

        await expect(saveTextFile("a.md", "x")).resolves.toBe("cancelled");
        expect(clickSpy).not.toHaveBeenCalled();
    });

    it("falls back to an anchor when the picker fails for another reason", async () => {
        (window as any).showSaveFilePicker = vi
            .fn()
            .mockRejectedValue(new Error("permission denied"));

        await expect(saveTextFile("a.md", "x")).resolves.toBe("saved");
        expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it("skips the picker in Electron", async () => {
        Object.defineProperty(window.navigator, "userAgent", {
            value: "Mozilla/5.0 Electron/44.0.0",
            configurable: true
        });
        const picker = vi.fn();
        (window as any).showSaveFilePicker = picker;

        await expect(saveTextFile("a.md", "x")).resolves.toBe("saved");

        expect(picker).not.toHaveBeenCalled();
        expect(clickSpy).toHaveBeenCalledTimes(1);
    });
});
