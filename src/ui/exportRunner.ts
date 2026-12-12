import { showMessage } from "siyuan";
import { t, tf } from "@/i18n";
import { filterTasksByRange, exportBaseName } from "@/model/export";
import type { ExportOptions, ExportProgress } from "@/model/export";
import { buildExportPackage } from "@/model/exportPackage";
import { buildExportPackPlan, formatBytes, probeExportAssets } from "@/model/exportPlan";
import type { ExportPackPlan, ExportPlanSummary } from "@/model/exportPlan";
import { loadLogsForTasks } from "@/model/logs";
import type { LogEntry } from "@/model/logs";
import type { PriorityLabels } from "@/model/settings";
import type { Task } from "@/model/tasks";
import { fetchAssetBytes, probeAsset } from "@/ui/assetTransport";
import { saveBlobFile, saveBlobFileMobile, saveTextFile } from "@/ui/saveFile";

export interface ExportRunnerHooks {
    signal: AbortSignal;
    onProgress(progress: ExportProgress): void;
}

export interface ExportRunnerDeps {
    getTasks(): Task[];
    getToday(): string;
    getPriorityLabels(): PriorityLabels;
    /** Mobile frontend: save through the native bridge with a fallback. */
    isMobile(): boolean;
    /** Close the export dialog after an attempt finishes. */
    close(): void;
    confirmLarge(title: string, text: string): Promise<boolean>;
}

export interface ExportRunner {
    plan(options: ExportOptions, signal: AbortSignal): Promise<ExportPlanSummary>;
    submit(options: ExportOptions, hooks: ExportRunnerHooks): Promise<boolean>;
    /** Drops the cached log read (dialog opened or closed). */
    reset(): void;
}

/**
 * The export pipeline shared by the desktop board dialog and the mobile
 * settings entry: read logs, build the pack plan, save md or zip, and close
 * the dialog. A mobile save that the native bridge cannot handle degrades to
 * copying the Markdown (spec §9.3) instead of failing silently.
 */
export function createExportRunner(deps: ExportRunnerDeps): ExportRunner {
    let logsByTask: Map<string, LogEntry[]> | null = null;
    let busy = false;

    async function packPlanFor(
        options: ExportOptions,
        refreshLogs = false
    ): Promise<ExportPackPlan> {
        if (refreshLogs) {
            logsByTask = null;
        }
        const tasks = deps.getTasks();
        if (logsByTask === null) {
            logsByTask = await loadLogsForTasks(tasks.map((task) => task.id));
        }
        const plan = buildExportPackPlan({
            tasks,
            logsByTask,
            range: options.range,
            logOrder: options.logOrder,
            includeAuto: options.includeAuto,
            priorityLabels: deps.getPriorityLabels()
        });
        if (plan.unmatched.length > 0) {
            console.warn(
                "export asset refs outside task fragments",
                plan.unmatched.slice(0, 5)
            );
        }
        return plan;
    }

    async function copyMarkdownFallback(markdown: string): Promise<boolean> {
        try {
            await navigator.clipboard.writeText(markdown);
            showMessage(t("mobileExportCopied", "已复制 Markdown 到剪贴板"), 5000);
            return true;
        } catch {
            showMessage(t("mobileExportCopyFailed", "复制 Markdown 失败"), 6000, "error");
            return false;
        }
    }

    async function saveMarkdown(
        fileName: string,
        markdown: string
    ): Promise<"saved" | "cancelled" | "unavailable"> {
        if (!deps.isMobile()) {
            return saveTextFile(fileName, markdown);
        }
        const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
        return saveBlobFileMobile(fileName, blob);
    }

    return {
        reset(): void {
            logsByTask = null;
        },

        async plan(
            options: ExportOptions,
            signal: AbortSignal
        ): Promise<ExportPlanSummary> {
            const plan = await packPlanFor(options);
            return probeExportAssets(plan.refs, probeAsset, { signal });
        },

        async submit(options: ExportOptions, hooks: ExportRunnerHooks): Promise<boolean> {
            if (busy) {
                return false;
            }
            const tasks = deps.getTasks();
            const filtered = filterTasksByRange(tasks, options.range);
            if (filtered.length === 0) {
                return false;
            }
            busy = true;
            try {
                // Submit re-reads logs so a just-added update is never dropped.
                const plan = await packPlanFor(options, true);
                if (hooks.signal.aborted) {
                    throw new DOMException("Export cancelled", "AbortError");
                }
                const base = exportBaseName(options.range, deps.getToday());
                if (plan.refs.length === 0) {
                    const fileName = `${base}.md`;
                    const result = await saveMarkdown(fileName, plan.markdown);
                    deps.close();
                    if (result === "saved") {
                        showMessage(
                            tf("exportSuccess", {
                                count: filtered.length,
                                fileName
                            }),
                            4000
                        );
                    } else if (result === "cancelled") {
                        showMessage(t("exportCancelled"), 4000);
                    } else {
                        await copyMarkdownFallback(plan.markdown);
                    }
                    return true;
                }

                const summary = await probeExportAssets(plan.refs, probeAsset, {
                    signal: hooks.signal
                });
                if (summary.sizeKnown && summary.bytes > 100 * 1024 * 1024) {
                    const proceed = await deps.confirmLarge(
                        t("exportLargePackTitle", "导出大文件"),
                        tf("exportLargePackConfirm", {
                            files: summary.fileCount,
                            size: formatBytes(summary.bytes)
                        })
                    );
                    if (!proceed) {
                        return false;
                    }
                }

                const pkg = await buildExportPackage({
                    plan,
                    baseName: base,
                    fetchAsset: fetchAssetBytes,
                    signal: hooks.signal,
                    onProgress: (done, total) => {
                        hooks.onProgress(
                            done === plan.refs.length
                                ? { stage: "zipping" }
                                : { stage: "reading", done, total }
                        );
                    }
                });
                hooks.onProgress({ stage: "zipping" });
                // `Uint8Array` is ArrayBuffer-backed here; the DOM lib's generic
                // BlobPart typing does not express that relationship.
                const blob = new Blob([pkg.zip as unknown as BlobPart], {
                    type: "application/zip"
                });
                const result = deps.isMobile()
                    ? await saveBlobFileMobile(pkg.fileName, blob)
                    : await saveBlobFile(pkg.fileName, blob, {
                          mimeType: "application/zip",
                          extension: ".zip",
                          description: "ZIP"
                      });
                deps.close();
                if (result === "saved") {
                    let message = tf("exportSuccessFiles", {
                        tasks: filtered.length,
                        files: pkg.fileCount,
                        size: formatBytes(pkg.bytes)
                    });
                    if (pkg.missingCount > 0) {
                        message += tf("exportSuccessMissing", {
                            missing: pkg.missingCount,
                            fileName: t("exportMissingFileName")
                        });
                    }
                    showMessage(message, 6000);
                } else if (result === "cancelled") {
                    showMessage(t("exportCancelled"), 4000);
                } else if (deps.isMobile()) {
                    await copyMarkdownFallback(plan.markdown);
                    showMessage(
                        t(
                            "mobileExportZipFallback",
                            "手机端暂不能直接保存压缩包，已复制 Markdown（不含附件）"
                        ),
                        6000
                    );
                } else {
                    showMessage(t("exportCancelled"), 4000);
                }
                return true;
            } catch (err) {
                if (
                    hooks.signal.aborted ||
                    (err as { name?: string } | null)?.name === "AbortError"
                ) {
                    showMessage(t("exportCancelled"), 4000);
                    return false;
                }
                showMessage(`${t("exportFailed")}: ${String(err)}`, 5000, "error");
                return false;
            } finally {
                busy = false;
            }
        }
    };
}
