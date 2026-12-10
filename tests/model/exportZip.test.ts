import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildZip } from "@/model/exportZip";

const enc = (s: string) => new TextEncoder().encode(s);

function names(bytes: Uint8Array): string[] {
    // Local file headers start with PK\x03\x04; name length at 26, name at 30.
    const out: string[] = [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let i = 0;
    while (i + 30 <= bytes.length && bytes[i] === 0x50 && bytes[i + 1] === 0x4b &&
           bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
        const flags = view.getUint16(i + 6, true);
        const nameLen = view.getUint16(i + 26, true);
        out.push(new TextDecoder().decode(bytes.subarray(i + 30, i + 30 + nameLen)));
        expect(flags & 0x0800).toBe(0x0800); // UTF-8 filename flag
        i += 30 + nameLen;
        break; // one local header is enough for the flag assertion
    }
    return out;
}

describe("buildZip", () => {
    it("packs entries readable by fflate with UTF-8 names", async () => {
        const zip = await buildZip({
            entries: [
                { name: "日记任务导出-2026-12-10.md", data: enc("# 导出") },
                { name: "assets/报告 2026.pdf", data: enc("pdf") },
                { name: "assets/a.png", data: new Uint8Array([1, 2, 3]) }
            ]
        });
        const files = unzipSync(zip);
        expect(Object.keys(files)).toEqual([
            "日记任务导出-2026-12-10.md",
            "assets/报告 2026.pdf",
            "assets/a.png"
        ]);
        expect(new TextDecoder().decode(files["assets/报告 2026.pdf"])).toBe("pdf");
        expect(Array.from(files["assets/a.png"])).toEqual([1, 2, 3]);
        expect(names(zip)).toEqual(["日记任务导出-2026-12-10.md"]);
    });

    it("reports progress per entry", async () => {
        const done: number[] = [];
        await buildZip({
            entries: [{ name: "a", data: enc("a") }, { name: "b", data: enc("b") }],
            onProgress: (n) => done.push(n)
        });
        expect(done).toEqual([1, 2]);
    });

    it("rejects with AbortError once the signal is aborted", async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(
            buildZip({ entries: [{ name: "a", data: enc("a") }], signal: controller.signal })
        ).rejects.toMatchObject({ name: "AbortError" });
    });
});
