import { beforeEach, describe, expect, it, vi } from "vitest";
import { showMessage } from "siyuan";
import { setMessages } from "@/i18n";
import type { ExportOptions } from "@/model/export";
import { loadLogsForTasks } from "@/model/logs";
import type { Task } from "@/model/tasks";
import { fetchAssetBytes, probeAsset } from "@/ui/assetTransport";
import { createExportRunner } from "@/ui/exportRunner";
import { saveBlobFile, saveBlobFileMobile, saveTextFile } from "@/ui/saveFile";

vi.mock("siyuan", () => ({ showMessage: vi.fn() }));
vi.mock("@/model/logs", () => ({ loadLogsForTasks: vi.fn() }));
vi.mock("@/ui/assetTransport", () => ({
    probeAsset: vi.fn(),
    fetchAssetBytes: vi.fn()
}));
vi.mock("@/ui/saveFile", () => ({
    saveTextFile: vi.fn(),
    saveBlobFile: vi.fn(),
    saveBlobFileMobile: vi.fn()
}));

setMessages(
    {
        exportDescription: "描述：{text}",
        exportLogsHeading: "进展：",
        exportSuccess: "已导出 {count} 个任务：{fileName}",
        exportCancelled: "已取消导出",
        exportFailed: "导出失败",
        exportSuccessFiles: "已导出 {tasks} 个任务：{files} 个文件（{size}）",
        exportSuccessMissing: "；{missing} 个文件缺失，已列在「{fileName}」",
        exportMissingFileName: "缺失文件.txt",
        exportLargePackTitle: "导出大文件",
        exportLargePackConfirm: "将打包 {files} 个文件（约 {size}），继续导出？",
        mobileExportCopied: "已复制 Markdown 到剪贴板",
        mobileExportCopyFailed: "复制 Markdown 失败",
        mobileExportZipFallback: "手机端暂不能直接保存压缩包，已复制 Markdown（不含附件）"
    },
    "zh-CN"
);

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "写周报",
        start: "2026-12-05",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-05 10:00",
        docId: "doc-1",
        docDate: "2026-12-05",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function options(): ExportOptions {
    return {
        range: {
            mode: "all",
            startYear: "",
            startMonth: "",
            endYear: "",
            endMonth: ""
        },
        logOrder: "desc",
        includeAuto: true
    };
}

const writeText = vi.fn();

function runner(
    overrides: Partial<Parameters<typeof createExportRunner>[0]> = {}
) {
    return createExportRunner({
        getTasks: () => [task()],
        getToday: () => "2026-12-12",
        getPriorityLabels: () => ({ "0": "", "1": "", "2": "" }),
        isMobile: () => false,
        close: vi.fn(),
        confirmLarge: async () => true,
        ...overrides
    });
}

const hooks = {
    signal: new AbortController().signal,
    onProgress: vi.fn()
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(loadLogsForTasks).mockResolvedValue(new Map());
    vi.mocked(probeAsset).mockResolvedValue({ status: "ok", size: 3 });
    vi.mocked(fetchAssetBytes).mockResolvedValue(new Uint8Array([1, 2, 3]));
    Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true
    });
});

describe("createExportRunner", () => {
    it("saves markdown through the desktop path and closes the dialog", async () => {
        const close = vi.fn();
        vi.mocked(saveTextFile).mockResolvedValue("saved");
        const exportRunner = runner({ close });

        await expect(exportRunner.submit(options(), hooks)).resolves.toBe(true);

        expect(saveTextFile).toHaveBeenCalledWith(
            "日记任务导出-2026-12-12.md",
            expect.stringContaining("- [ ] 写周报")
        );
        expect(saveBlobFileMobile).not.toHaveBeenCalled();
        expect(close).toHaveBeenCalledTimes(1);
        expect(showMessage).toHaveBeenCalledWith(
            expect.stringContaining("已导出"),
            4000
        );
    });

    it("saves markdown through the mobile bridge", async () => {
        vi.mocked(saveBlobFileMobile).mockResolvedValue("saved");
        const exportRunner = runner({ isMobile: () => true });

        await exportRunner.submit(options(), hooks);

        expect(saveBlobFileMobile).toHaveBeenCalledTimes(1);
        const [fileName, blob] = vi.mocked(saveBlobFileMobile).mock.calls[0];
        expect(fileName).toBe("日记任务导出-2026-12-12.md");
        expect(await (blob as Blob).text()).toContain("- [ ] 写周报");
        expect(saveTextFile).not.toHaveBeenCalled();
    });

    it("falls back to copying markdown when the mobile bridge is unavailable", async () => {
        vi.mocked(saveBlobFileMobile).mockResolvedValue("unavailable");
        writeText.mockResolvedValue(undefined);
        const exportRunner = runner({ isMobile: () => true });

        await exportRunner.submit(options(), hooks);

        expect(writeText).toHaveBeenCalledTimes(1);
        expect(writeText.mock.calls[0][0]).toContain("- [ ] 写周报");
        expect(showMessage).toHaveBeenCalledWith("已复制 Markdown 到剪贴板", 5000);
    });

    it("reports a cancel from the mobile bridge without copying", async () => {
        vi.mocked(saveBlobFileMobile).mockResolvedValue("cancelled");
        const exportRunner = runner({ isMobile: () => true });

        await exportRunner.submit(options(), hooks);

        expect(writeText).not.toHaveBeenCalled();
        expect(showMessage).toHaveBeenCalledWith("已取消导出", 4000);
    });

    it("copies markdown with the zip fallback note when a mobile zip cannot be saved", async () => {
        vi.mocked(saveBlobFileMobile).mockResolvedValue("unavailable");
        writeText.mockResolvedValue(undefined);
        const exportRunner = runner({
            isMobile: () => true,
            getTasks: () => [task({ description: "![](assets/a.png)" })]
        });

        await exportRunner.submit(options(), hooks);

        expect(writeText.mock.calls[0][0]).toContain("- [ ] 写周报");
        expect(showMessage).toHaveBeenCalledWith(
            "手机端暂不能直接保存压缩包，已复制 Markdown（不含附件）",
            6000
        );
    });

    it("keeps the desktop cancelled message for a cancelled zip", async () => {
        vi.mocked(saveBlobFile).mockResolvedValue("cancelled");
        const exportRunner = runner({
            getTasks: () => [task({ description: "![](assets/a.png)" })]
        });

        await exportRunner.submit(options(), hooks);

        expect(saveBlobFile).toHaveBeenCalledTimes(1);
        expect(showMessage).toHaveBeenCalledWith("已取消导出", 4000);
    });

    it("re-reads logs after a reset instead of reusing the cached read", async () => {
        const exportRunner = runner();
        const planOptions = options();

        await exportRunner.plan(planOptions, hooks.signal);
        await exportRunner.plan(planOptions, hooks.signal);
        expect(loadLogsForTasks).toHaveBeenCalledTimes(1);

        exportRunner.reset();
        await exportRunner.plan(planOptions, hooks.signal);
        expect(loadLogsForTasks).toHaveBeenCalledTimes(2);
    });
});
