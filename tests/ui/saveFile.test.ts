import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isElectron, saveBlobFile, saveBlobFileMobile, saveTextFile } from "@/ui/saveFile";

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

it("passes the zip MIME type and extension to the picker", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    const picker = vi.fn().mockResolvedValue({ createWritable: async () => ({ write, close }) });
    (window as any).showSaveFilePicker = picker;
    const blob = new Blob([new Uint8Array([1])], { type: "application/zip" });
    await expect(saveBlobFile("a.zip", blob, { mimeType: "application/zip", extension: ".zip" })).resolves.toBe("saved");
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({
        suggestedName: "a.zip",
        types: [expect.objectContaining({ accept: { "application/zip": [".zip"] } })]
    }));
    expect(write).toHaveBeenCalledWith(blob);
});

it("falls back to an anchor for zip blobs", async () => {
    const blob = new Blob([new Uint8Array([1])], { type: "application/zip" });
    await expect(saveBlobFile("a.zip", blob, { mimeType: "application/zip", extension: ".zip" })).resolves.toBe("saved");
    expect(clickSpy).toHaveBeenCalledTimes(1);
});

describe("saveBlobFileMobile", () => {
    function deps(overrides: Record<string, unknown> = {}) {
        return {
            upload: vi.fn().mockResolvedValue("assets/导出-20261212-110000-abcd.zip"),
            saveExport: vi.fn().mockResolvedValue("success"),
            removeAsset: vi.fn().mockResolvedValue(undefined),
            now: new Date(2026, 11, 12, 11, 0, 0),
            random: () => 0.5,
            ...overrides
        };
    }

    it("uploads a uniquely named asset, bridges the relative uri and cleans up", async () => {
        const d = deps();
        const blob = new Blob(["zip"], { type: "application/zip" });

        await expect(
            saveBlobFileMobile("导出.zip", blob, d as any)
        ).resolves.toBe("saved");

        expect(d.upload).toHaveBeenCalledTimes(1);
        const [assetName, uploaded] = d.upload.mock.calls[0];
        expect(assetName).toMatch(/^导出-\d{8}-\d{6}-[a-z0-9]{4}\.zip$/);
        expect(assetName).not.toBe("导出.zip");
        expect(uploaded).toBe(blob);
        expect(d.saveExport).toHaveBeenCalledWith(
            "assets/导出-20261212-110000-abcd.zip"
        );
        expect(d.removeAsset).toHaveBeenCalledWith(
            "assets/导出-20261212-110000-abcd.zip"
        );
    });

    it("reports a cancel from the save bridge and still cleans up", async () => {
        const d = deps({ saveExport: vi.fn().mockResolvedValue("canceled") });

        await expect(
            saveBlobFileMobile("a.zip", new Blob(["x"]), d as any)
        ).resolves.toBe("cancelled");
        expect(d.removeAsset).toHaveBeenCalledTimes(1);
    });

    it("reports bridge failure as unavailable after cleaning up", async () => {
        const d = deps({ saveExport: vi.fn().mockResolvedValue("error") });

        await expect(
            saveBlobFileMobile("a.zip", new Blob(["x"]), d as any)
        ).resolves.toBe("unavailable");
        expect(d.removeAsset).toHaveBeenCalledTimes(1);
    });

    it("reports an upload failure without invoking the bridge", async () => {
        const d = deps({ upload: vi.fn().mockRejectedValue(new Error("offline")) });

        await expect(
            saveBlobFileMobile("a.zip", new Blob(["x"]), d as any)
        ).resolves.toBe("unavailable");
        expect(d.saveExport).not.toHaveBeenCalled();
        expect(d.removeAsset).not.toHaveBeenCalled();
    });

    it("still reports success when cleanup fails", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const d = deps({ removeAsset: vi.fn().mockRejectedValue(new Error("nope")) });

        await expect(
            saveBlobFileMobile("a.zip", new Blob(["x"]), d as any)
        ).resolves.toBe("saved");
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it("does not reuse a file name across rapid exports", async () => {
        const names: string[] = [];
        const d = deps({
            upload: vi.fn().mockImplementation(async (name: string) => {
                names.push(name);
                return `assets/${name}`;
            }),
            random: () => Math.random()
        });

        await saveBlobFileMobile("导出.zip", new Blob(["1"]), d as any);
        await saveBlobFileMobile("导出.zip", new Blob(["2"]), d as any);
        expect(names[0]).not.toBe(names[1]);
    });
});
