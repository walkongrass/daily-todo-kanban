# Export Assets Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make task export self-contained: a zip containing the Markdown, a shareable static HTML page, and every referenced asset file, with missing files listed instead of aborting.

**Architecture:** Build one `ExportDoc` model from the existing task/log data, render Markdown (byte-identical to today) and a static HTML page from it. Extract `assets/…` references from the final Markdown, attribute them per task/description/update by scanning the same doc, fetch assets with streaming zip packaging, and save via the existing save helper extended to Blobs.

**Tech Stack:** TypeScript, Svelte 5, Vitest + @testing-library/svelte (jsdom), `fflate` for zip streaming, SiYuan kernel asset HTTP endpoints (`/assets/…`).

**Spec:** `siyuan-spec-export/SPEC-v0.4.md` (Prd, frozen 2026-12-10) — mirrored in Raft task `#思源开发:#11` (v0.2 full text msg=685da2cd; v0.3 delta msg=832c698b; v0.4 delta + §13 msg=52fd9dfe / 8ecc05e5). If the file is available, read it before execution; this plan carries every decision the executor needs.

## Global Constraints

- Scope **A only**: package existing referenced files. No task attachment upload UI; no storage/schema changes. Export is read-only.
- Produce a `.zip` iff the export references at least one `assets/…` path (even if all are missing). With zero references, keep today's single `.md`.
- Zip entries: `<base>.md`, `<base>.html`, `assets/…` (decoded original paths), and the missing-file list only when something is missing. `<base>` follows `exportBaseName`.
- Markdown output must stay **byte-identical** to v1.4.2 for identical input — existing `tests/model/export.test.ts` must pass unchanged.
- Reference rules: extract from the final Markdown (`](assets/…)`, images and links), optional leading `/`, angle-bracket destinations, percent-encoding; ignore fenced code blocks and inline code; accept only `assets/` paths; reject `..`/backslashes/absolute paths; `http(s)` links are never packaged.
- Missing files never abort the export; the zip still ships with a missing list (path + task title + description/update) in the plugin language.
- HTML share page: static, **no JS, no external resources**, `<meta charset="utf-8">`; HTML-escape all task text first, then render only: standalone image lines → `<img>`, asset links → `<a>`, `http(s)` links → `<a>`, newlines, simple lists. Leading `/assets/…` becomes relative in HTML; Markdown is never rewritten.
- Streaming packaging; confirm before packaging when estimated size exceeds **100 MB**.
- Export progress: `正在读取文件 k/N…` → `正在生成 zip…`; cancel produces no file and the dialog stays open.
- Zip filenames carry the UTF-8 flag; Chinese/space names must survive Windows Explorer unzip.
- Completion feedback stays visible until the next user action; option syncing must not reset it.
- Minimum SiYuan 3.8.3 unchanged; new UI strings in Chinese and English.
- Target version **v1.5.0**; release/tag/publish only after the owner explicitly approves (`siyuan-plugin-release`).

## Review Focus

- **Markdown regression:** refactoring to a doc model must not change a single byte of the `.md` output — pinned by running the existing export tests after Task 2.
- **Ghost references:** `](assets/…)` inside fenced/inline code must not be packaged or reported missing — pinned by Task 3 tests.
- **HTML safety:** `<script>`, `&`, quotes in titles/descriptions/updates render as text; the page has no scripts and loads no external resources; `javascript:` destinations never become links — pinned by Task 4 tests.
- **Missing attribution and all-missing zips:** each missing file lists its task and description/update; all-missing still yields a zip — pinned by Task 6 tests.
- **Large/aborted/UTF-8 exports:** cancel leaves no file and the dialog usable; >100 MB asks first; Chinese/space zip names keep their names — pinned by Tasks 1, 9, 10, 12.

---

### Task 1: Zip builder (`fflate`)

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml` (`pnpm add fflate`)
- Create: `src/model/exportZip.ts`
- Test: `tests/model/exportZip.test.ts`

**Interfaces:**
- Produces:
  - `export interface ZipEntry { name: string; data: Uint8Array }`
  - `export interface BuildZipOptions { entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>; signal?: AbortSignal; onProgress?: (done: number) => void }`
  - `export async function buildZip(options: BuildZipOptions): Promise<Uint8Array>`

- [ ] **Step 1: Write the failing test** (`tests/model/exportZip.test.ts`)

```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run tests/model/exportZip.test.ts`
Expected: FAIL — `Cannot find module '@/model/exportZip'`.

- [ ] **Step 3: Add the dependency and implement `buildZip`**

`pnpm add fflate` (bundled by Vite; it is small and supports `Uint8Array`).

Implementation approach: iterate entries sequentially (handle sync and async iterables), throw `new DOMException("Export cancelled", "AbortError")` when `signal?.aborted`, skip nothing. Use fflate's streaming API — `new Zip((err, chunk, final) => …)`, one `ZipPassThrough(name)` per entry added with `zip.add(file)`, `file.push(data, true)`; collect output chunks, resolve on `final`, reject on `err`. Call `onProgress(done)` after each entry. `new TextEncoder()` is available in the renderer and Vitest.

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm vitest run tests/model/exportZip.test.ts`
Expected: PASS (4 assertions groups; fflate roundtrip names include Chinese and space).

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml src/model/exportZip.ts tests/model/exportZip.test.ts
git commit -m "feat(export): stream entries into a UTF-8 zip"
```

---

### Task 2: Export doc model and file-name helpers

**Files:**
- Modify: `src/model/export.ts`
- Test: `tests/model/export.test.ts`

**Interfaces:**
- Produces:
  - `export interface ExportLogView { content: string; images: string[] }`
  - `export interface ExportTaskView { task: Task; meta: string; description: string; logs: ExportLogView[] }`
  - `export interface ExportDayView { date: DateStr; tasks: ExportTaskView[] }`
  - `export interface ExportDoc { title: string; exportedAtLine: string; rangeLine: string; summaryLine: string; days: ExportDayView[] }`
  - `export interface ExportOptions { range: ExportRange; logOrder: ExportLogOrder; includeAuto: boolean }`
  - `export function buildExportDoc(input: BuildExportInput): ExportDoc`
  - `export function renderExportMarkdown(doc: ExportDoc): string`
  - `buildExportMarkdown(input)` unchanged; delegates to the two above.
  - `export function exportBaseName(range: ExportRange, today: DateStr): string` (current name without extension); `exportFileName` keeps returning `.md`.

- [ ] **Step 1: Write the failing tests** (append to `tests/model/export.test.ts`)

```ts
import { buildExportDoc, exportBaseName, renderExportMarkdown } from "@/model/export";

it("builds a doc model with filtered, ordered task views", () => {
    const logs = new Map<string, LogEntry[]>([["t1", [
        { id: "l1", content: "第一条", created: "1", images: [{ id: "i1", asset: "assets/a.png" }] },
        { id: "l2", content: "自动", created: "2", auto: true }
    ]]]);
    const doc = buildExportDoc({
        tasks: [task({ id: "t1", title: "写周报", description: "第一行\n第二行" })],
        logsByTask: logs,
        range: RANGE_ALL,
        logOrder: "desc",
        includeAuto: false,
        priorityLabels: { "0": "", "1": "", "2": "" } as any,
        now: new Date(2026, 11, 10, 21, 30)
    });
    expect(doc.days).toHaveLength(1);
    expect(doc.days[0].tasks[0].meta).toContain("状态：未开始");
    expect(doc.days[0].tasks[0].description).toBe("第一行\n第二行");
    expect(doc.days[0].tasks[0].logs).toEqual([{ content: "第一条", images: ["assets/a.png"] }]);
    expect(renderExportMarkdown(doc)).toBe(buildExportMarkdown({
        tasks: [task({ id: "t1", title: "写周报", description: "第一行\n第二行" })],
        logsByTask: logs, range: RANGE_ALL, logOrder: "desc", includeAuto: false,
        priorityLabels: { "0": "", "1": "", "2": "" } as any,
        now: new Date(2026, 11, 10, 21, 30)
    }));
});

it("builds base names and keeps the md extension", () => {
    expect(exportBaseName(RANGE_ALL, "2026-12-10")).toBe("日记任务导出-2026-12-10");
    expect(exportFileName(RANGE_ALL, "2026-12-10")).toBe("日记任务导出-2026-12-10.md");
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm vitest run tests/model/export.test.ts`
Expected: FAIL — new exports missing.

- [ ] **Step 3: Refactor `src/model/export.ts`**

Move the current `buildExportMarkdown` body into `buildExportDoc` (same filtering, grouping, status breakdown, `taskMetaLine`; description kept raw; logs filtered/ordered and images mapped to asset strings). `renderExportMarkdown` reproduces today's exact line building (`# title`, blank line, three header lines, `## date`, task blocks with 4/8/10-space nesting and `\r?\n → \n      ` in descriptions). `buildExportMarkdown` returns `renderExportMarkdown(buildExportDoc(input))`. Extract `exportBaseName`; `exportFileName` = `${exportBaseName(...)}.md`.

**Do not change any existing test expectation** — they pin the Markdown bytes.

- [ ] **Step 4: Run the full model suite and the check**

Run: `pnpm vitest run tests/model/export.test.ts && pnpm check`
Expected: PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src/model/export.ts tests/model/export.test.ts
git commit -m "refactor(export): build a doc model behind the markdown renderer"
```

---

### Task 3: Reference extraction and attribution

**Files:**
- Create: `src/model/exportAssets.ts`
- Test: `tests/model/exportAssets.test.ts`

**Interfaces:**
- Produces:
  - `export interface AssetRefHit { path: string; taskId: string; taskTitle: string; location: "description" | "progress" }`
  - `export function parseAssetDestination(raw: string): { path: string; leadingSlash: boolean } | null` — trims, unwraps `<…>`, strips one leading `/`, decodes percent-encoding (guarded), rejects `..` segments and backslashes, requires `assets/` prefix; returns the canonical decoded path (`assets/…`).
  - `export function encodeAssetPath(path: string): string` — each path segment `encodeURIComponent`, joined with `/`; the single shared rule for HTML `src`/`href` and `assetTransport.assetUrl`.
  - `export function extractAssetRefs(markdown: string): string[]` — ordered unique canonical paths from `](…)` link/image destinations in the text, ignoring fenced code blocks and inline code spans.
  - `export function diffAssetRefs(refs: string[], hits: AssetRefHit[]): string[]` — refs with no matching `hit.path`.
  - `export function collectDocAssetHits(doc: ExportDoc): AssetRefHit[]` — scans each task view's description (`"description"`), each update content (`"progress"`), and each update image path (`"progress"`), deduped by `(path, taskId, location)`.

Note: `collectDocAssetHits` consumes `ExportDoc` from Task 2 (defined above).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import {
    collectDocAssetHits, diffAssetRefs, encodeAssetPath, extractAssetRefs, parseAssetDestination
} from "@/model/exportAssets";
import type { ExportDoc } from "@/model/export";

describe("parseAssetDestination", () => {
    it("normalizes encoding, angle brackets and a leading slash", () => {
        expect(parseAssetDestination("assets/a.png")).toEqual({ path: "assets/a.png", leadingSlash: false });
        expect(parseAssetDestination("/assets/a%20b.pdf")).toEqual({ path: "assets/a b.pdf", leadingSlash: true });
        expect(parseAssetDestination("<assets/报告 2026.pdf>")).toEqual({ path: "assets/报告 2026.pdf", leadingSlash: false });
        expect(parseAssetDestination("https://x/y.png")).toBeNull();
        expect(parseAssetDestination("assets/../secret")).toBeNull();
        expect(parseAssetDestination("assets\\x.png")).toBeNull();
        expect(parseAssetDestination("assets/%E0%A4%A")).toBeNull(); // malformed encoding
    });

    it("encodes path segments for URLs and attributes", () => {
        expect(encodeAssetPath('assets/a"b&c#d.pdf')).toBe("assets/a%22b%26c%23d.pdf");
        expect(encodeAssetPath("assets/报告 2026.pdf")).toBe("assets/%E6%8A%A5%E5%91%8A%202026.pdf");
    });
});

describe("extractAssetRefs", () => {
    it("extracts images and links, dedupes decoded paths, ignores code", () => {
        const md = [
            "![](assets/a.png)",
            "[报表](assets/%E6%8A%A5%E8%A1%A8.pdf)",
            "![](/assets/a.png)",
            "```",
            "![](assets/ghost.png)",
            "```",
            "`![](assets/inline-ghost.png)`",
            "[外链](https://example.com/x.png)"
        ].join("\n");
        expect(extractAssetRefs(md)).toEqual(["assets/a.png", "assets/报表.pdf"]);
    });
});

describe("collectDocAssetHits / diffAssetRefs", () => {
    it("attributes description and progress references", () => {
        const doc = {
            title: "t", exportedAt: "", rangeLine: "", summary: "",
            days: [{
                date: "2026-12-10" as any,
                tasks: [{
                    task: { id: "t1", title: "写周报" } as any,
                    meta: "",
                    description: "![](assets/a.png)\n[表](assets/b.pdf)",
                    logs: [{ content: "[图](assets/c.png)", images: ["assets/d.png"] }]
                }]
            }]
        } as ExportDoc;
        expect(collectDocAssetHits(doc)).toEqual([
            { path: "assets/a.png", taskId: "t1", taskTitle: "写周报", location: "description" },
            { path: "assets/b.pdf", taskId: "t1", taskTitle: "写周报", location: "description" },
            { path: "assets/c.png", taskId: "t1", taskTitle: "写周报", location: "progress" },
            { path: "assets/d.png", taskId: "t1", taskTitle: "写周报", location: "progress" }
        ]);
        expect(diffAssetRefs(["assets/a.png", "assets/title-only.png"], collectDocAssetHits(doc)))
            .toEqual(["assets/title-only.png"]);
    });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run tests/model/exportAssets.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/model/exportAssets.ts`**

Algorithm notes the tests do not determine:
- Remove fenced blocks first with a line scanner: a line whose trimmed start is ```` ``` ```` or `~~~` toggles; skip lines inside. Then remove inline code spans with `` /(`+)([^`]*?)\1/g ``.
- Find links with `/(!?)\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)\s*\)/g` on the code-stripped text; pass the destination to `parseAssetDestination`.
- `parseAssetDestination`: trim; unwrap a single `<…>`; remember and strip one leading `/`; reject backslashes and any `..` path segment; `decodeURIComponent` inside try/catch and reject on failure; after decoding re-check `..` and backslashes; require `assets/` prefix.
- `encodeAssetPath`: split on `/`, `encodeURIComponent` each segment, join with `/` (no leading slash); shared by HTML `src`/`href` and `assetTransport.assetUrl`.
- `collectDocAssetHits`: scan `task.description` and each `log.content` with `extractAssetRefs`, map to hits; push each `log.images` path as a progress hit; dedupe with a `Set` of `path|taskId|location` in encounter order.

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm vitest run tests/model/exportAssets.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/model/exportAssets.ts tests/model/exportAssets.test.ts
git commit -m "feat(export): extract and attribute asset references"
```

---

### Task 4: Static HTML share page

**Files:**
- Create: `src/model/exportHtml.ts`
- Test: `tests/model/exportHtml.test.ts`

**Interfaces:**
- Produces:
  - `export function escapeHtml(text: string): string`
  - `export function renderRichText(text: string): string` — safe minimal renderer (images, asset/http links, newlines, simple lists)
  - `export function buildExportHtml(doc: ExportDoc): string`
  - Consumes `parseAssetDestination` + `encodeAssetPath` (Task 3) and `ExportDoc` (Task 2).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { buildExportHtml, escapeHtml, renderRichText } from "@/model/exportHtml";
import type { ExportDoc } from "@/model/export";

const doc: ExportDoc = {
    title: "日记任务导出",
    exportedAtLine: "导出时间：2026-12-10 21:30",
    rangeLine: "范围：全部任务",
    summaryLine: "共 1 个任务：未开始 1",
    days: [{
        date: "2026-12-07" as any,
        tasks: [{
            task: { id: "t1", title: "<script>alert(1)</script> & \"引号\"", status: "todo" } as any,
            meta: "状态：未开始",
            description: "![](assets/a.png)\n[报表](assets/%E6%8A%A5%E8%A1%A8.pdf)\n- 第一项",
            logs: [{ content: "![](assets/log.png) 看图](assets/x.png)", images: [] }]
        }]
    }]
};

it("escapes text before rendering the whitelist", () => {
    expect(escapeHtml(`<script>&"'`)).toBe("&lt;script&gt;&amp;&quot;&#39;");
    expect(renderRichText("a < b & [x](assets/y.pdf)")).not.toContain("<script");
    expect(renderRichText("<script>alert(1)</script>")).toContain("&lt;script&gt;");
    expect(renderRichText("![](assets/a.png)")).toContain('<img src="assets/a.png"');
    expect(renderRichText("![](/assets/a.png)")).toContain('<img src="assets/a.png"');
    expect(renderRichText("[报表](/assets/r.pdf)")).toContain('<a href="assets/r.pdf"');
    expect(renderRichText("[外链](https://example.com)")).toContain('<a href="https://example.com"');
    expect(renderRichText("[坏](javascript:alert(1))")).not.toContain("href=");
    expect(renderRichText("- a\n- b")).toBe("<ul><li>a</li><li>b</li></ul>");
});

it("encodes attribute paths before escaping", () => {
    expect(renderRichText('!["图"](<assets/a"b&c#d.png>)'))
        .toBe('<img src="assets/a%22b%26c%23d.png" alt="&quot;图&quot;">');
    expect(renderRichText('[报表](<assets/a"b&c#d.pdf>)'))
        .toBe('<a href="assets/a%22b%26c%23d.pdf">报表</a>');
});

it("builds a script-free page with the doc content in order", () => {
    const html = buildExportHtml(doc);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain("<style>");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/<(img|link)[^>]+https?:/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('<a href="assets/报表.pdf"');
    expect(html).toContain('<img src="assets/a.png"');
    expect(html.indexOf("2026-12-07")).toBeLessThan(html.indexOf("&lt;script&gt;"));
    expect(html).toContain("<ul><li>第一项</li></ul>");
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm vitest run tests/model/exportHtml.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/model/exportHtml.ts`**

Rules:
- `escapeHtml` maps `& < > " '` in that order.
- `renderRichText(text)`: normalize CRLF; split lines; a line matching a standalone image (`![]()` whose destination `parseAssetDestination` accepts, no leading slash in emitted `src`) becomes `<img src="{escapeHtml(encodeAssetPath(path))}" alt="{escapeHtml(alt)}">`; else consecutive `- ` / `* ` lines become `<ul><li>`; `\d+\. ` become `<ol>`; other lines are inline-rendered, joined with `<br>`.
- Inline renderer: walk the raw text with the link regex; append `escapeHtml` of plain segments; for each destination, if `parseAssetDestination` accepts emit `<a href="{escapeHtml(encodeAssetPath(relativePath))}">{escapeHtml(label)}</a>`, else if the destination matches `^https?://` emit `<a href="{escapeHtml(destination)}">…</a>`, otherwise append the original bracketed text escaped. Never emit any other scheme. A non-standalone `![](assets/…)` uses the same anchor path with its alt text (or the path) as the label.
- Page shell: `<!DOCTYPE html><html lang="en/zh-CN"><head><meta charset="utf-8"><meta name="viewport" …><title>{escaped title}</title><style>…</style></head><body><main>` with h1 title, the three header lines, then per day `<section><h2>date</h2>` and per task `<article>` with title (status marker), meta, description via `renderRichText`, then updates heading and `<ul>`/`<li>` of contents and `<img>` per update image; close tags. All doc text passes through `escapeHtml` or `renderRichText`. No `<script>`, no external `src`/`link`.
- CSS: a compact readable phone/desktop style (max-width 860px, system font, light/dark-friendly colors) inline in `<style>`.

- [ ] **Step 4: Run to verify passes**

Run: `pnpm vitest run tests/model/exportHtml.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/model/exportHtml.ts tests/model/exportHtml.test.ts
git commit -m "feat(export): render a static shareable HTML page"
```

---

### Task 5: Pack plan and asset probing

**Files:**
- Create: `src/model/exportPlan.ts`
- Test: `tests/model/exportPlan.test.ts`

**Interfaces:**
- Produces:
  - `export interface ExportPackPlan { doc: ExportDoc; markdown: string; refs: string[]; hits: AssetRefHit[]; unmatched: string[] }`
  - `export function buildExportPackPlan(input: BuildExportInput): ExportPackPlan`
  - `export type AssetProbe = { status: "ok"; size: number } | { status: "missing" } | { status: "unknown" }`
  - `export type AssetProbeFn = (path: string, signal?: AbortSignal) => Promise<AssetProbe>`
  - `export interface ExportPlanSummary { refCount: number; fileCount: number; missingCount: number; bytes: number; sizeKnown: boolean }`
  - `export async function probeExportAssets(refs: string[], probe: AssetProbeFn, options?: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void }): Promise<ExportPlanSummary>`
  - `export function formatBytes(bytes: number): string` (B/KB/MB, one decimal for KB/MB)
  - Uses `buildExportDoc` + `renderExportMarkdown` + `extractAssetRefs` + `collectDocAssetHits` + `diffAssetRefs`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it, vi } from "vitest";
import { buildExportPackPlan, formatBytes, probeExportAssets } from "@/model/exportPlan";

const PLAN_INPUT = { tasks: [], logsByTask: new Map(), range: { mode: "all", startYear: "2026", startMonth: "", endYear: "2026", endMonth: "" }, logOrder: "desc" as const, includeAuto: false, priorityLabels: { "0": "", "1": "", "2": "" } as any };

it("formats byte sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
});

it("builds refs, hits and unmatched from the doc", () => {
    const plan = buildExportPackPlan({
        ...PLAN_INPUT,
        tasks: [{ id: "t1", title: "写周报", start: "2026-12-07", end: "", status: "todo", priority: "2", created: "", docId: "d", docDate: "2026-12-07", logCount: 0, marker: " ", progress: 0, description: "![](assets/a.png)" } as any],
        logsByTask: new Map([["t1", [{ id: "l", content: "见 [报表](assets/b.pdf)", created: "1" }]]]),
        now: new Date(2026, 11, 10, 21, 30)
    });
    expect(plan.refs).toEqual(["assets/a.png", "assets/b.pdf"]);
    expect(plan.hits.map((h) => h.path)).toEqual(["assets/a.png", "assets/b.pdf"]);
    expect(plan.unmatched).toEqual([]);
});

it("aggregates probes and marks unknown sizes", async () => {
    const probe = vi.fn(async (path: string) =>
        path === "assets/big.png" ? { status: "ok" as const, size: 2048 } :
        path === "assets/gone.png" ? { status: "missing" as const } : { status: "unknown" as const });
    const summary = await probeExportAssets(["assets/big.png", "assets/gone.png", "assets/odd.png"], probe);
    expect(summary).toEqual({ refCount: 3, fileCount: 1, missingCount: 1, bytes: 2048, sizeKnown: false });
});

it("propagates abort", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeExportAssets(["assets/a.png"], async () => ({ status: "ok", size: 1 }), { signal: controller.signal }))
        .rejects.toMatchObject({ name: "AbortError" });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm vitest run tests/model/exportPlan.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/model/exportPlan.ts`**

`buildExportPackPlan`: doc → markdown → `extractAssetRefs(markdown)`; hits from `collectDocAssetHits(doc)`; `unmatched = diffAssetRefs(refs, hits)`. `probeExportAssets`: throw `DOMException(..., "AbortError")` on abort before each probe and after each await; count `ok` as files and sum sizes, `missing` separately, `unknown` sets `sizeKnown=false`; call progress after each.

- [ ] **Step 4: Run to verify passes**

Run: `pnpm vitest run tests/model/exportPlan.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/model/exportPlan.ts tests/model/exportPlan.test.ts
git commit -m "feat(export): plan and probe referenced assets"
```

---

### Task 6: Package builder with missing-file list

**Files:**
- Create: `src/model/exportPackage.ts`
- Test: `tests/model/exportPackage.test.ts`

**Interfaces:**
- Produces:
  - `export interface PackagedExport { zip: Uint8Array; fileName: string; fileCount: number; missingCount: number; bytes: number; missingHits: AssetRefHit[]; unmatchedMissing: string[] }`
  - `export function missingListText(hits: AssetRefHit[], unmatched: string[]): string`
  - `export interface BuildExportPackageInput { plan: ExportPackPlan; baseName: string; fetchAsset: (path: string, signal?: AbortSignal) => Promise<Uint8Array>; signal?: AbortSignal; onProgress?: (done: number, total: number) => void }`
  - `export async function buildExportPackage(input: BuildExportPackageInput): Promise<PackagedExport>`
  - Uses `buildExportHtml`, `buildZip`, `t`.

- [ ] **Step 1: Write the failing test**

```ts
import { unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import { buildExportPackage, missingListText } from "@/model/exportPackage";
import type { ExportPackPlan } from "@/model/exportPlan";
import type { AssetRefHit } from "@/model/exportAssets";

setMessages({
    exportMissingFileName: "缺失文件.txt",
    exportMissingListTitle: "缺失文件",
    exportMissingRefDescription: "描述",
    exportMissingRefProgress: "进展"
}, "zh-CN");

const HITS: AssetRefHit[] = [
    { path: "assets/gone.png", taskId: "t1", taskTitle: "写周报", location: "description" },
    { path: "assets/gone.png", taskId: "t1", taskTitle: "写周报", location: "progress" }
];

const PLAN: ExportPackPlan = {
    doc: {} as any, markdown: "# 导出\n", refs: ["assets/a.png", "assets/gone.png"],
    hits: HITS, unmatched: []
};

it("lists missing files with task and location", () => {
    const text = missingListText(HITS, ["assets/title-only.png"]);
    expect(text).toContain("assets/gone.png — 写周报（描述）");
    expect(text).toContain("assets/gone.png — 写周报（进展）");
    expect(text).toContain("assets/title-only.png");
});

it("packs md, html, existing assets and the missing list", async () => {
    const fetchAsset = vi.fn(async (path: string) => {
        if (path === "assets/gone.png") throw new Error("404");
        return new TextEncoder().encode("png");
    });
    const pkg = await buildExportPackage({
        plan: PLAN, baseName: "日记任务导出-2026-12-10", fetchAsset,
        onProgress: vi.fn()
    });
    expect(pkg.fileName).toBe("日记任务导出-2026-12-10.zip");
    expect(pkg.fileCount).toBe(1);
    expect(pkg.missingCount).toBe(1); // distinct missing paths; missingHits keeps both locations
    const files = unzipSync(pkg.zip);
    expect(Object.keys(files).sort()).toEqual([
        "日记任务导出-2026-12-10.html",
        "日记任务导出-2026-12-10.md",
        "assets/a.png",
        "缺失文件.txt"
    ].sort());
    expect(new TextDecoder().decode(files["缺失文件.txt"])).toContain("assets/gone.png");
});

it("still returns a zip when every asset is missing", async () => {
    const pkg = await buildExportPackage({
        plan: { ...PLAN, refs: ["assets/gone.png"] },
        baseName: "b", fetchAsset: async () => { throw new Error("404"); }
    });
    const files = unzipSync(pkg.zip);
    expect(Object.keys(files).sort()).toEqual(["b.html", "b.md", "缺失文件.txt"].sort());
    expect(pkg.fileCount).toBe(0);
});

it("propagates abort from the fetch", async () => {
    const controller = new AbortController();
    const pkg = buildExportPackage({
        plan: PLAN, baseName: "b", signal: controller.signal,
        fetchAsset: async () => { controller.abort(); throw new DOMException("x", "AbortError"); }
    });
    await expect(pkg).rejects.toMatchObject({ name: "AbortError" });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm vitest run tests/model/exportPackage.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/model/exportPackage.ts`**

- Fetch refs sequentially with the injected `fetchAsset`; on any error treat as missing (but rethrow when `signal?.aborted` or `err.name === "AbortError"`).
- Entries: `${base}.md` (plan.markdown), `${base}.html` (`buildExportHtml(plan.doc)`), each fetched asset at its canonical path, then `t("exportMissingFileName")` when `missingHits` or `unmatchedMissing` is non-empty. Build with `buildZip({ entries, signal, onProgress: done => input.onProgress?.(done, refs.length) })`. Call `input.onProgress(done, refs.length)` after **every** ref — fetched or failed/missing — so the reading progress reaches N/N even with missing files.
- Missing hits = `plan.hits.filter(h => missingPaths.has(h.path))`; unmatched = `plan.unmatched.filter(p => missingPaths.has(p))`. `missingCount` = distinct missing paths (dialog/summary semantics); `missingHits` may list one line per location.
- `missingListText`: title line + per hit `path — taskTitle（t("exportMissingRefDescription") or t("exportMissingRefProgress")）`; unmatched paths as their own lines. Keep hit order and dedupe by path+taskId+location.

- [ ] **Step 4: Run to verify passes**

Run: `pnpm vitest run tests/model/exportPackage.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/model/exportPackage.ts tests/model/exportPackage.test.ts
git commit -m "feat(export): package markdown, HTML and assets with a missing list"
```

---

### Task 7: Blob save helper

**Files:**
- Modify: `src/ui/saveFile.ts`
- Test: `tests/ui/saveFile.test.ts`

**Interfaces:**
- Produces:
  - `export interface SaveBlobOptions { mimeType: string; extension: string; description?: string }`
  - `export async function saveBlobFile(fileName: string, blob: Blob, options: SaveBlobOptions): Promise<SaveResult>`
  - `saveTextFile(fileName, text)` keeps its signature and delegates with `{ mimeType: "text/markdown;charset=utf-8", extension: ".md", description: "Markdown" }`.

- [ ] **Step 1: Write failing tests** (append to `tests/ui/saveFile.test.ts`)

```ts
import { saveBlobFile } from "@/ui/saveFile";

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
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm vitest run tests/ui/saveFile.test.ts`
Expected: FAIL — `saveBlobFile` missing.

- [ ] **Step 3: Implement**

Refactor the existing picker/anchor path to take a `Blob` and `SaveBlobOptions`; keep `isElectron()` and cancel semantics identical.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run tests/ui/saveFile.test.ts`
Expected: PASS (old + new).

- [ ] **Step 5: Commit**

```bash
git add src/ui/saveFile.ts tests/ui/saveFile.test.ts
git commit -m "feat(export): save arbitrary blobs through the picker or anchor"
```

---

### Task 8: i18n strings (zh/en)

**Files:**
- Modify: `i18n/zh_CN.json`, `i18n/en_US.json`

**Interfaces:** keys consumed by Tasks 5, 6, 9, 10.

- [ ] **Step 1: Add the keys (exact values)**

```json
"exportPackSection": "内容打包",
"exportPackSummary": "{files} 个文件 · 约 {size}",
"exportPackSummaryPartial": "{files} 个文件 · 大小计算中",
"exportPackPlanFailed": "统计文件失败。可重试，或直接导出为 Markdown。",
"exportPackRetry": "重试",
"exportPackMissing": "{missing} 个缺失",
"exportPackHint": "缺失不中断导出，完成后在包内「缺失文件.txt」中列出；同一文件只打包一次。",
"exportPackHtmlNote": "包内另含可直接双击打开的 HTML 分享页（无需 Markdown 软件）；Markdown 保留可再编辑。",
"exportPackCalculating": "正在统计文件…",
"exportConfirmFiles": "导出 {count} 个任务（含文件）",
"exportProgressReading": "正在读取文件 {done}/{total}…",
"exportProgressZipping": "正在生成 zip…",
"exportCancelled": "已取消导出",
"exportSuccessFiles": "已导出 {tasks} 个任务：{files} 个文件（{size}）",
"exportSuccessMissing": "；{missing} 个文件缺失，已列在「{fileName}」",
"exportMissingFileName": "缺失文件.txt",
"exportMissingListTitle": "缺失文件",
"exportMissingRefDescription": "描述",
"exportMissingRefProgress": "进展",
"exportLargePackConfirm": "将打包 {files} 个文件（约 {size}），继续导出？"
```

English counterparts in `i18n/en_US.json`:

```json
"exportPackSection": "Package contents",
"exportPackSummary": "{files} files · about {size}",
"exportPackSummaryPartial": "{files} files · size calculating",
"exportPackPlanFailed": "Failed to count files. Retry, or export Markdown only.",
"exportPackRetry": "Retry",
"exportPackMissing": "{missing} missing",
"exportPackHint": "Missing files do not stop the export; they are listed in \"missing-files.txt\" inside the zip. Each file is packaged once.",
"exportPackHtmlNote": "The zip also contains an HTML page you can open by double-clicking (no Markdown app needed); the Markdown stays editable.",
"exportPackCalculating": "Counting files…",
"exportConfirmFiles": "Export {count} tasks with files",
"exportProgressReading": "Reading files {done}/{total}…",
"exportProgressZipping": "Creating zip…",
"exportCancelled": "Export cancelled",
"exportSuccessFiles": "Exported {tasks} tasks: {files} files ({size})",
"exportSuccessMissing": "; {missing} files missing, listed in \"{fileName}\"",
"exportMissingFileName": "missing-files.txt",
"exportMissingListTitle": "Missing files",
"exportMissingRefDescription": "description",
"exportMissingRefProgress": "update",
"exportLargePackConfirm": "Package {files} files (about {size})? Continue?"
```

- [ ] **Step 2: Verify JSON parses**

Run: `node -e "JSON.parse(require('fs').readFileSync('i18n/zh_CN.json','utf8')); JSON.parse(require('fs').readFileSync('i18n/en_US.json','utf8'))"`
Expected: no output.

- [ ] **Step 3: Commit**

```bash
git add i18n/zh_CN.json i18n/en_US.json
git commit -m "i18n(export): package, progress and missing-file strings"
```

---

### Task 9: Export dialog packaging section, progress and cancel

**Files:**
- Modify: `src/ui/ExportDialog.svelte`
- Test: `tests/ui/ExportDialog.test.ts`

**Interfaces:**
- Consumes: `ExportOptions`, `ExportProgress` (define in `src/model/export.ts`: `export type ExportProgress = { stage: "reading"; done: number; total: number } | { stage: "zipping" }`), `ExportPlanSummary` (Task 5), strings (Task 8).
- Produces (props):
  - `onPlan?: (options: ExportOptions, signal: AbortSignal) => Promise<ExportPlanSummary>`
  - `onSubmit(options: ExportOptions, hooks: { signal: AbortSignal; onProgress(progress: ExportProgress): void }): Promise<boolean>`
  - Keep `open`, `tasks`, `today`, `onCancel`.

- [ ] **Step 1: Write failing dialog tests** (add to `tests/ui/ExportDialog.test.ts`)

```ts
const PLAN = { refCount: 2, fileCount: 1, missingCount: 1, bytes: 12345, sizeKnown: true };

it("shows package stats, zip name and the files button", async () => {
    const onPlan = vi.fn().mockResolvedValue(PLAN);
    const { getByTestId, getByText } = render(ExportDialog, {
        props: baseProps({ onPlan, onSubmit: vi.fn().mockResolvedValue(true) } as any)
    });
    await waitFor(() => expect(getByText("1 个文件 · 约 12.1 KB")).toBeTruthy());
    expect(getByText("1 个缺失")).toBeTruthy();
    expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.zip");
    expect(getByTestId("export-confirm-button").textContent).toContain("含文件");
});

it("shows a calculating size instead of a full number when sizes are unknown", async () => {
    const onPlan = vi.fn().mockResolvedValue({ ...PLAN, sizeKnown: false });
    const { getByText, queryByText } = render(ExportDialog, { props: baseProps({ onPlan } as any) });
    await waitFor(() => expect(getByText("1 个文件 · 大小计算中")).toBeTruthy());
    expect(queryByText(/约 /)).toBeNull();
});

it("keeps the old md behavior without onPlan", () => {
    const { getByTestId } = render(ExportDialog, { props: baseProps() });
    expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.md");
});

it("disables export while the plan is loading", async () => {
    let resolvePlan!: (value: typeof PLAN) => void;
    const onPlan = vi.fn().mockReturnValue(new Promise((resolve) => { resolvePlan = resolve; }));
    const { getByTestId } = render(ExportDialog, { props: baseProps({ onPlan } as any) });
    expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(onPlan).toHaveBeenCalled());
    resolvePlan(PLAN);
    await waitFor(() => expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false));
});

it("shows a plan error with retry and falls back to the md name", async () => {
    const onPlan = vi.fn().mockRejectedValueOnce(new Error("logs unavailable")).mockResolvedValueOnce(PLAN);
    const { getByTestId, getByText } = render(ExportDialog, { props: baseProps({ onPlan } as any) });
    await waitFor(() => expect(getByText(/统计文件失败/)).toBeTruthy());
    expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.md");
    expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false);
    await fireEvent.click(getByText("重试"));
    await waitFor(() => expect(getByTestId("export-filename").textContent).toBe("日记任务导出-2026-12-10.zip"));
    expect(onPlan).toHaveBeenCalledTimes(2);
});

it("passes an abort signal and shows reading/zipping progress", async () => {
    let hooks: any;
    const onSubmit = vi.fn(async (_o: any, h: any) => { hooks = h; h.onProgress({ stage: "reading", done: 1, total: 2 }); return new Promise(() => {}); });
    const { getByTestId, getByText } = render(ExportDialog, { props: baseProps({ onPlan: vi.fn().mockResolvedValue(PLAN), onSubmit } as any) });
    await waitFor(() => expect(getByText(/个文件/)).toBeTruthy());
    await fireEvent.click(getByTestId("export-confirm-button"));
    await waitFor(() => expect(getByText("正在读取文件 1/2…")).toBeTruthy());
    hooks.onProgress({ stage: "zipping" });
    await waitFor(() => expect(getByText("正在生成 zip…")).toBeTruthy());
    expect(hooks.signal).toBeInstanceOf(AbortSignal);
});

it("aborts the running export from the cancel button", async () => {
    let hooks: any;
    const onSubmit = vi.fn(async (_o: any, h: any) => { hooks = h; return new Promise(() => {}); });
    const onCancel = vi.fn();
    const { getByTestId } = render(ExportDialog, { props: baseProps({ onPlan: vi.fn().mockResolvedValue(PLAN), onSubmit, onCancel } as any) });
    await fireEvent.click(getByTestId("export-confirm-button"));
    await fireEvent.click(getByTestId("export-cancel-button"));
    expect(hooks.signal.aborted).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm vitest run tests/ui/ExportDialog.test.ts`
Expected: FAIL — packaging UI missing; existing tests may fail on prop types until updated.

- [ ] **Step 3: Implement the dialog changes**

- Add `plan`, `planLoading`, `planError`, `progress`, `runController`, `planTimer` state. `$effect` on `open`/options (a derived signature string): if `open && onPlan`, abort the previous controller, clear `planError`, set `planLoading`, debounce `onPlan({range, logOrder, includeAuto}, signal)` by ~250 ms (clear the timer on option change/open flip), ignore `AbortError`; on success store the result; on any other error set `planError=true` and `plan=null` (never leave `planLoading` true). Reset `plan`/`planError` when `open` flips. A `重试` button re-runs the request immediately (no debounce).
- Render a `内容打包` section only when `onPlan` is provided: while `planLoading` show `exportPackCalculating`; when `planError` show `exportPackPlanFailed` + a `重试` button; otherwise show the stats line (`exportPackSummary` when `sizeKnown`, else `exportPackSummaryPartial` — never a full size), optional `exportPackMissing` with warning style, `exportPackHint`, `exportPackHtmlNote`.
- Filename = `${exportBaseName(range, today)}${plan?.refCount ? ".zip" : ".md"}`; with `planError`/`plan=null` it stays `.md` (fallback name).
- Confirm text = `tf("exportConfirmFiles", {count})` when `plan?.refCount`, else existing; while submitting show `progress` text (`exportProgressReading`/`exportProgressZipping`) else `exporting`. Disable the confirm button while `onPlan` is provided and `planLoading` is true (in addition to the existing disabled conditions).
- Submit creates `new AbortController()`, passes `{signal, onProgress: p => progress = p}`; on completion `submitting=false` and clear `progress`. Cancel button: if submitting → `runController.abort()`; else `onCancel()`.
- The plan error path keeps submit enabled: the parent recomputes on submit; if it fails there, the existing `exportFailed` message appears. Retry is the safe fallback — an md-only export still needs the logs, so the dialog must not silently drop progress data.
- Ensure closing/opening the dialog never resets the success toast (it is owned by the parent; this task only avoids clearing any parent state).

- [ ] **Step 4: Run dialog tests**

Run: `pnpm vitest run tests/ui/ExportDialog.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/ExportDialog.svelte tests/ui/ExportDialog.test.ts
git commit -m "feat(export): package stats, progress and cancel in the dialog"
```

---

### Task 10: Asset transport and KanbanTab wiring

**Files:**
- Create: `src/ui/assetTransport.ts`
- Modify: `src/ui/KanbanTab.svelte`
- Test: `tests/ui/assetTransport.test.ts`, `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Produces:
  - `export function assetUrl(path: string): string` — `/` + `encodeAssetPath(path)` (Task 3), the same per-segment encoding rule as the HTML attributes.
  - `export async function probeAsset(path: string, signal?: AbortSignal): Promise<AssetProbe>` — HEAD; 404/410 → `{status:"missing"}`; ok with Content-Length → `{status:"ok", size}`; ok without length → `{status:"unknown"}`; other failures → `{status:"unknown"}`.
  - `export async function fetchAssetBytes(path: string, signal?: AbortSignal): Promise<Uint8Array>` — GET; non-ok → throw; `new Uint8Array(await response.arrayBuffer())`.
- KanbanTab consumes all of the above plus Tasks 5/6/7.

- [ ] **Step 1: Write failing transport tests**

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { assetUrl, fetchAssetBytes, probeAsset } from "@/ui/assetTransport";

afterEach(() => vi.unstubAllGlobals());

it("encodes each path segment", () => {
    expect(assetUrl("assets/报告 2026.pdf")).toBe("/assets/%E6%8A%A5%E5%91%8A%202026.pdf");
});

it("probes HEAD sizes and missing files", async () => {
    const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(null, { status: 200, headers: { "Content-Length": "1234" } }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(probeAsset("assets/a.png")).resolves.toEqual({ status: "ok", size: 1234 });
    await expect(probeAsset("assets/b.png")).resolves.toEqual({ status: "missing" });
    expect(fetchMock.mock.calls[0][0]).toBe("/assets/a.png");
    expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ method: "HEAD" }));
});

it("reads bytes and throws on non-ok", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(new Uint8Array([1, 2]), { status: 200 })));
    await expect(fetchAssetBytes("assets/a.png")).resolves.toEqual(new Uint8Array([1, 2]));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 })));
    await expect(fetchAssetBytes("assets/gone.png")).rejects.toThrow();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm vitest run tests/ui/assetTransport.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement transport, then wire KanbanTab**

`src/ui/assetTransport.ts`: as above (`response.headers.get("content-length")`, parse int; `Number.isFinite`).

KanbanTab:
- Imports: `buildExportPackPlan`, `probeExportAssets`, `buildExportPackage`, `exportBaseName`, `saveBlobFile`, transport functions, types.
- `let exportLogsByTask: Map<string, LogEntry[]> | null = null;`
- `handleExportOpen`: set `exportOpen = true` and `exportLogsByTask = null`.
- `async function exportPackPlanFor(options: ExportOptions): Promise<ExportPackPlan>`: load logs once via `loadLogsForTasks(board.tasks.map(t => t.id))`, cache, build the plan with `board.tasks`, `settings.priorityLabels`; when `plan.unmatched.length > 0`, `console.warn("export asset refs outside task fragments", plan.unmatched.slice(0, 5))` so real-machine debugging sees the first few paths.
- `handleExportPlan(options, signal)`: build plan; return `probeExportAssets(plan.refs, probeAsset, { signal })`.
- `handleExportSubmit(options, { signal, onProgress })`:
  1. plan = await `exportPackPlanFor(options)`; `base = exportBaseName(options.range, filter.today)`.
  2. If `plan.refs.length === 0`: `await saveTextFile("${base}.md", plan.markdown)`; on `"saved"` close dialog + `showMessage(tf("exportSuccess", {count, fileName}), 6000)`; return true (keep current semantics).
  3. Summary = await `probeExportAssets(plan.refs, probeAsset, { signal })`; **only when `summary.sizeKnown && summary.bytes > 100 * 1024 * 1024`** ask via `confirm()` wrapper (`导出大文件` title, `exportLargePackConfirm` text) and return false when declined. Unknown sizes never block the export.
  4. `const pkg = await buildExportPackage({ plan, baseName: base, fetchAsset: fetchAssetBytes, signal, onProgress: (done, total) => { onProgress(done === plan.refs.length ? { stage: "zipping" } : { stage: "reading", done, total }); } })`;
  5. onProgress zipping before save; `const blob = new Blob([pkg.zip], { type: "application/zip" })`; `const result = await saveBlobFile(...)`; close the dialog in both cases; on `"saved"` show the success message `tf("exportSuccessFiles", {tasks, files: pkg.fileCount, size: formatBytes(pkg.bytes)})` + `tf("exportSuccessMissing", {...})` when `pkg.missingCount > 0` with `missingFileName = t("exportMissingFileName")` (duration 6000); on `"cancelled"` show `t("exportCancelled")` (not a failure).
  6. Catch: on `AbortError` → `showMessage(t("exportCancelled"), 4000)` and return false (dialog stays open); other errors → existing `exportFailed` message.
- Dialog `onCancel`: close and clear `exportLogsByTask`.
- KanbanTab tests mock `@/ui/assetTransport` and `@/ui/saveFile` only; run the real plan/package with a tiny fixture. For the asset case, use a task description with `![](assets/a.png)`, have `fetchAssetBytes` return bytes, and assert `saveBlobFile` receives a zip blob plus the success message.

Add KanbanTab tests:
- "exports a zip when tasks reference assets": click export, wait dialog, click confirm (wait for plan stats), expect `saveBlobFile` called with `*.zip`, `showMessage` contains `已导出` + files.
- "keeps md behavior without references": existing test remains (no assets) → `saveTextFile` call.
- "shows cancelled and keeps the dialog open on abort": transport `fetchAssetBytes` rejects with AbortError after signal aborted; click submit then cancel; expect `showMessage` called with 已取消导出 and dialog still present.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run tests/ui/assetTransport.test.ts tests/ui/KanbanTab.test.ts tests/ui/ExportDialog.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/assetTransport.ts src/ui/KanbanTab.svelte tests/ui/assetTransport.test.ts tests/ui/KanbanTab.test.ts
git commit -m "feat(export): wire asset probing, packaging and saving into the tab"
```

---

### Task 11: Docs, version 1.5.0 and release notes (publish gated)

**Files:**
- Modify: `package.json`, `plugin.json`, `README.md`, `README.zh-CN.md`
- Create (outside the repo or untracked): release-notes temp file

**Interfaces:** none.

- [ ] **Step 1: Update version references**

`package.json`/`plugin.json` → `1.5.0`; README version lines → 1.5.0; add a version-history row in both READMEs: "Export packages images and file attachments with a shareable HTML page; missing files listed" / "导出打包图片与附件，附带可直接打开的 HTML 分享页；缺失文件列出清单".

- [ ] **Step 2: Update the export description in both READMEs**

Replace the single-Markdown export bullet with: exports `<base>.zip` (`.md` + `.html` share page + `assets/…`), single `.md` when there are no referenced files, missing files listed in the zip.

- [ ] **Step 3: Draft release notes (do not publish)**

Use the `siyuan-plugin-release` body rules: `## V1.5.0`, entry instructions first (top-bar icon / Alt+Shift+P / plugin settings), 新增 (asset packaging, HTML share page, missing list), 其他 (export becomes zip when files exist; 100 MB confirmation), minimum SiYuan 3.8.3 and the final test count. Keep it with the release artifacts.

- [ ] **Step 4: Run the full gate**

Run: `pnpm test && pnpm check && pnpm build`
Expected: all tests pass, 0 check errors, `package.zip` built with `plugin.json` 1.5.0.

- [ ] **Step 5: Commit (do NOT tag or publish)**

```bash
git add package.json plugin.json README.md README.zh-CN.md
git commit -m "chore(release): v1.5.0 docs and version"
```

Publishing (tag, GitHub Release, bazaar) follows `siyuan-plugin-release` only after the owner explicitly approves the release.

---

### Task 12: Real-machine acceptance (manual)

**Files:** none (verification)

- [ ] **Step 1: Build and install locally**

`pnpm build`; install `package.zip` into `C:\Users\wunian\SiYuan\data\plugins\daily-todo-kanban` (back up the current 1.4.2 first); reload the plugin.

- [ ] **Step 2: Prepare fixtures**

A task with two description images, one update image, and a `[对账单.pdf](<assets/对账单 2026.pdf>)` link (angle brackets required for the space; also acceptable: `assets/%E5%AF%B9%E8%B4%A6%E5%8D%95%202026.pdf`); an asset whose filename contains `&`, `#` and spaces (e.g. `assets/报价 A&B #1.pdf`, linked as `[报价](<assets/报价 A&B #1.pdf>)`) — Windows forbids `"` in file names, so the quote case stays in the Task 4 unit tests (and may be re-run on macOS); a second task referencing the same image; a fenced code block containing `![](assets/ghost.png)`; a deliberately deleted referenced asset; a task with no references.

- [ ] **Step 3: Run the acceptance matrix**

Export all → verify: zip contains md/html/assets; Windows Explorer shows Chinese/space names correctly; open the md in a non-SiYuan editor — images render; double-click the html — tasks, images, attachment links visible, no script runs on a `<script>` title; missing list names the task and location; code-block asset not packaged; no-reference export is a single md; cancel during export leaves no file and the dialog usable; a >100 MB **known** estimate asks before packaging (unknown sizes never prompt); export leaves notes/assets unchanged. **Tricky filename row:** for the asset whose name contains `&`/`#`/space (plus `"` where the OS allows it) — HTML page structure stays intact, image/attachment opens, `src`/`href` are the correctly encoded path, and the md link remains exactly as written in SiYuan.

- [ ] **Step 4: Hand off**

Post evidence (zip tree, screenshots, test counts) in `#思源开发:#11` for Prd walkthrough → Cindy terminal verification → owner acceptance → release per the rules.

---

## Self-Review

- **Spec coverage:** §2 package structure → Tasks 6, 2; §3 reference rules → Task 3; §4 dialog → Task 9; §5 missing → Task 6; §6 progress/cancel/threshold → Tasks 6, 9, 10; §7 save → Task 7; §8 edge cases → Tasks 2, 6, 10; §9 i18n → Task 8; §10 acceptance → Task 12; §11 B out of scope; §12/§13 technical and leading-slash rules → Tasks 3, 4.
- **Type consistency:** `ExportDoc` (Task 2) is consumed by Tasks 3/4/5; `AssetRefHit` (Task 3) by 5/6; `ExportPlanSummary`/`AssetProbe` (Task 5) by 9/10; `PackagedExport` (Task 6) by 10; `ExportOptions` (Task 2)/`ExportProgress` (Task 9) by 9/10.
- **Review Focus tests:** Markdown regression (Task 2 existing tests), ghost refs (Task 3), HTML safety + attribute encoding (Task 4), missing/all-missing (Task 6), cancel/large/UTF-8 (Tasks 1, 9, 10, 12), plan failure/unknown size/loading disable (Task 9).
