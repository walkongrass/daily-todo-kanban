import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { get, writable } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { todayStr } from "@/model/dates";
import type { LogEntry } from "@/model/logs";
import type { Task } from "@/model/tasks";
import type { CreateTaskInput } from "@/model/taskActions";
import { confirm, openMobileFileById, openTab, showMessage } from "siyuan";
import type { App } from "siyuan";
import { getBlockRootId } from "@/api";
import { createPluginUpdateController, UPDATE_SUCCESS_KEY, type CacheStorage } from "@/model/pluginUpdate";

// The kernel-facing modules are mocked; the container wiring (store updates,
// id handoff and log reloading) is what this test verifies.
vi.mock("siyuan", () => ({
    showMessage: vi.fn(),
    confirm: vi.fn(),
    openTab: vi.fn(),
    openMobileFileById: vi.fn(),
    getFrontend: () => "desktop"
}));

// System verification defaults to the non-desktop outcome in jsdom; the privacy tests override it.
const systemVerifyMock = vi.hoisted(() => ({
    checkSystemVerifyAvailability: vi.fn(
        async (): Promise<
            "available" | "not-configured" | "device-not-present" | "disabled-by-policy" | "unsupported"
        > => "unsupported"
    ),
    verifyWithSystem: vi.fn(
        async (
            _reason: string
        ): Promise<
            { status: "ok" } | { status: "cancelled" } | { status: "unavailable" } | { status: "error"; message: string }
        > => ({ status: "unavailable" })
    )
}));
vi.mock("@/ui/systemVerify", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/ui/systemVerify")>();
    return {
        ...actual,
        checkSystemVerifyAvailability: systemVerifyMock.checkSystemVerifyAvailability,
        verifyWithSystem: systemVerifyMock.verifyWithSystem
    };
});

vi.mock("@/api", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/api")>();
    return { ...actual, getBlockRootId: vi.fn() };
});

vi.mock("@/model/tasks", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/tasks")>();
    return { ...actual, loadTasks: vi.fn() };
});

vi.mock("@/stores/taskStore", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/stores/taskStore")>();
    return { ...actual, scheduleRefresh: vi.fn() };
});

// Fixed wall clock so reminder acknowledgment on detail open is deterministic.
vi.mock("@/stores/nowStore", () => ({
    nowStore: writable(new Date(2026, 11, 9, 9, 0, 0))
}));

vi.mock("@/model/logs", () => ({
    loadLogs: vi.fn(),
    loadLogsForTasks: vi.fn(),
    addLog: vi.fn(),
    addAutoLog: vi.fn(),
    appendLogImages: vi.fn()
}));

vi.mock("@/ui/saveFile", () => ({
    saveTextFile: vi.fn(),
    saveBlobFile: vi.fn(),
    saveBlobFileMobile: vi.fn()
}));

vi.mock("@/ui/assetTransport", () => ({
    assetUrl: vi.fn(),
    probeAsset: vi.fn(),
    fetchAssetBytes: vi.fn()
}));

vi.mock("@/model/taskActions", () => ({
    createTask: vi.fn(),
    deleteTask: vi.fn(),
    detachTask: vi.fn(),
    resolveCreatePrivate: vi.fn((input: CreateTaskInput, privacyEnabled: boolean) => {
        if (privacyEnabled && input.private === true) {
            return input;
        }
        const { private: _dropped, ...rest } = input;
        return rest;
    }),
    saveTaskDescription: vi.fn(),
    setTaskDates: vi.fn(),
    setTaskPriority: vi.fn(),
    setTaskProgress: vi.fn(),
    setTaskRemindAck: vi.fn(),
    setTaskPrivate: vi.fn(),
    setTaskStatus: vi.fn(),
    updateTaskTitle: vi.fn()
}));

// The calendar surface is mocked at the kernel boundary: these tests cover the
// container's panel coordination, not CalDAV I/O.
vi.mock("@/model/calendar/meetings", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/calendar/meetings")>();
    return {
        ...actual,
        readMeetingDetail: vi.fn(),
        readConclusionArea: vi.fn(),
        saveConclusion: vi.fn(),
        addActionItem: vi.fn(),
        convertActionItem: vi.fn(),
        getMeetingSummary: vi.fn()
    };
});

vi.mock("@/model/calendar/runtime", () => ({
    calendarScheduler: { boardOpened: vi.fn() },
    runCalendarSync: vi.fn()
}));

// The history panel queries the kernel index; these tests cover the container
// wiring around it, so the index and status reads are mocked at the model edge.
vi.mock("@/model/calendar/history", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/calendar/history")>();
    return {
        ...actual,
        loadHistoryMeetings: vi.fn(),
        readHistoryStatuses: vi.fn()
    };
});

// Today's meeting reload reads kernel documents; the container tests only
// need the store wiring, so keep that read empty.
vi.mock("@/stores/calendarStore", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/stores/calendarStore")>();
    return { ...actual, loadWindowMeetings: vi.fn(async () => []) };
});

import { configureAssetUpload } from "@/api";
import { setMessages } from "@/i18n";
import {
    loadHistoryMeetings,
    readHistoryStatuses,
    type HistoryMeeting
} from "@/model/calendar/history";
import {
    convertActionItem,
    getMeetingSummary,
    readConclusionArea,
    readMeetingDetail,
    type StoredMeeting
} from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import {
    addAutoLog,
    addLog,
    appendLogImages,
    loadLogs,
    loadLogsForTasks
} from "@/model/logs";
import {
    configurePrivacyStore,
    createPrivacyRecord,
    lockPrivacySession,
    privacySession,
    resetPrivacySession,
    savePrivacySystemVerify,
    unlockPrivacySession,
    type PrivacyPluginLike
} from "@/model/privacy";
import { settingsStore, DEFAULT_SETTINGS } from "@/model/settings";
import {
    createTask,
    resolveCreatePrivate,
    saveTaskDescription,
    setTaskPrivate,
    setTaskProgress,
    setTaskRemindAck,
    setTaskStatus
} from "@/model/taskActions";
import { loadTasks } from "@/model/tasks";
import { calendarStore, EMPTY_CALENDAR_VIEW } from "@/stores/calendarStore";
import { scheduleRefresh, taskState } from "@/stores/taskStore";
import KanbanTab from "@/ui/KanbanTab.svelte";
import { fetchAssetBytes, probeAsset } from "@/ui/assetTransport";
import { saveBlobFile, saveTextFile } from "@/ui/saveFile";

setMessages({
    updateTo: "更新到 v{version}",
    updateShort: "更新 v{version}",
    updateHint: "更新到 v{version}（不会影响看板与任务数据）",
    updateInProgress: "正在更新…",
    updateRetry: "重试更新",
    updateRetryAria: "重试更新到 v{version}",
    updateFailed: "更新到 v{version} 失败：{reason}",
    updateFailedNoReason: "更新到 v{version} 失败，请稍后重试",
    updateSuccess: "已更新到 v{version}",
    topBarTitle: "任务看板",
    filterAll: "全部",
    filterToday: "今天",
    filterWeek: "本周",
    filterOverdue: "逾期",
    priorityAll: "全部优先级",
    priority0: "P0 高",
    priority1: "P1 中",
    priority2: "P2 低",
    searchPlaceholder: "搜索任务…",
    columnTodo: "未开始",
    columnDoing: "进行中",
    columnDone: "已完成",
    columnCancelled: "已取消",
    noTasks: "暂无任务",
    refresh: "刷新",
    export: "导出",
    exportDialogTitle: "导出日记任务",
    exportConfirm: "导出 {count} 个任务",
    exportCount: "将导出 {tasks} 个任务，来自 {notes} 篇日记",
    exportRangeAll: "全部任务",
    exportRangeCustom: "指定范围",
    exportFileBase: "日记任务导出",
    exportDocTitle: "日记任务导出",
    exportedAt: "导出时间：{time}",
    exportRangeLine: "范围：{range}",
    exportSummary: "共 {count} 个任务：{breakdown}",
    exportMetaStatus: "状态：{status}",
    exportMetaPriority: "优先级：{priority}",
    exportMetaDate: "日期：{date}",
    exportMetaSpan: "起止：{start} → {end}",
    exportMetaProgress: "进度：{progress}%",
    exportDescription: "描述：{text}",
    exportLogsHeading: "进展：",
    exportSuccess: "已导出 {count} 个任务：{fileName}",
    exportFailed: "导出失败",
    exportDialogSubtitle: "按任务所在日记的日期筛选，导出为 Markdown 与附件文件（zip）。",
    exportPackSection: "内容打包",
    exportPackSummary: "{files} 个文件 · 约 {size}",
    exportPackSummaryPartial: "{files} 个文件 · 大小计算中",
    exportPackPlanFailed: "统计文件失败。可重试，或直接导出为 Markdown。",
    exportPackRetry: "重试",
    exportPackMissing: "{missing} 个缺失",
    exportPackHint: "缺失不中断导出，完成后在包内「缺失文件.txt」中列出；同一文件只打包一次。",
    exportPackHtmlNote: "包内另含可直接双击打开的 HTML 分享页（无需 Markdown 软件）；Markdown 保留可再编辑。",
    exportPackCalculating: "正在统计文件…",
    exportConfirmFiles: "导出 {count} 个任务（含文件）",
    exportProgressReading: "正在读取文件 {done}/{total}…",
    exportProgressZipping: "正在生成 zip…",
    exportCancelled: "已取消导出",
    exportSuccessFiles: "已导出 {tasks} 个任务：{files} 个文件（{size}）",
    exportSuccessMissing: "；{missing} 个文件缺失，已列在「{fileName}」",
    exportMissingFileName: "缺失文件.txt",
    exportLargePackTitle: "导出大文件",
    exportLargePackConfirm: "将打包 {files} 个文件（约 {size}），继续导出？",
    newTask: "新建任务",
    loading: "加载中…",
    loadFailed: "加载失败",
    retry: "重试",
    notebookNotConfigured: "请先选择并配置日记笔记本",
    openSettings: "打开设置",
    create: "创建",
    cancel: "取消",
    title: "标题",
    description: "描述",
    descriptionPlaceholder: "添加描述…",
    saveDescription: "保存描述",
    startDate: "开始日期",
    endDate: "结束日期（可选）",
    priority: "优先级",
    progress: "进度",
    taskDetail: "任务详情",
    status: "状态",
    close: "关闭",
    logs: "进展",
    noLogs: "暂无进展",
    addLog: "添加进展",
    logPlaceholder: "写点什么…",
    logDisabled: "任务已完成或已取消，不能添加进展",
    autoLogStatus: "状态：{from} → {to}",
    autoLogProgress: "进度：{from}% → {to}%",
    showAllLogs: "展开全部动态（{count}）",
    showManualLogs: "只看我添加的",
    openSource: "打开源日记",
    detach: "解除任务管理",
    delete: "删除任务",
    updateDescriptionFailed: "更新任务描述失败",
    addLogFailed: "添加进展失败",
    privacyLockedAria: "隐私任务（已锁定）",
    privacyUnlockedBadge: "已解锁",
    privacyLockNow: "已解锁 · 上锁",
    privacyLockedToast: "已上锁",
    privacyUnlockNow: "解锁",
    privacyUnlockNowAria: "解锁隐私任务",
    privacyMark: "设为隐私任务",
    privacyMarked: "已设为隐私任务",
    privacyUnmark: "取消隐私任务",
    privacyUnmarkTitle: "取消隐私任务",
    privacyUnmarkConfirm: "取消后该任务恢复正常显示，不再锁定。",
    privacyUnmarked: "已取消隐私任务",
    privacyUnlockTitle: "解锁隐私任务",
    privacyUnlock: "解锁",
    privacyWrongPassword: "密码不对，请重试",
    privacyCooldown: "请 {s} 秒后再试",
    privacyForgot: "忘记密码？",
    privacyResetTitle: "重置隐私密码",
    privacyResetBody: "重置说明",
    privacyReset: "重置隐私密码",
    privacyResetDone: "已重置隐私密码"
});

const APP = {} as unknown as App;

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "写周报",
        start: "2026-12-07",
        end: "",
        status: "todo",
        priority: "2",
        created: "2026-12-07 10:00",
        docId: "doc-1",
        docDate: "2026-12-07",
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function log(id: string, content: string, auto = false): LogEntry {
    return { id, content, created: "2026-12-07 10:00", auto };
}

function meeting(overrides: Partial<MeetingEvent> = {}): StoredMeeting {
    return {
        blockId: "c1",
        docId: "doc-1",
        titleBlockId: null,
        event: {
            accountId: "a1",
            calendarHref: "https://cal.example/dav/c1/",
            uid: "uid-1",
            recurrenceId: "",
            href: "https://cal.example/dav/c1/e1.ics",
            date: "2026-12-09",
            start: "2026-12-09 10:00",
            end: "2026-12-09 11:00",
            allDay: false,
            title: "周会",
            location: "",
            attendees: [],
            status: "confirmed",
            rrule: "",
            ...overrides
        },
        hasConclusion: false,
        reschedulePending: false,
        actionItems: []
    };
}

/** Makes the meeting column visible and seeds the calendar view store. */
function arrangeCalendar(meetings: StoredMeeting[]): void {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        dailyNoteNotebook: "nb",
        calendar: {
            accounts: [
                {
                    id: "a1",
                    name: "工作",
                    serverUrl: "https://cal.example/dav/",
                    username: "u",
                    password: "p",
                    enabled: true,
                    calendars: [
                        {
                            href: "https://cal.example/dav/c1/",
                            displayName: "工作日历",
                            selected: true
                        }
                    ]
                }
            ],
            autoSyncOnOpen: false,
            syncInterval: "30min",
            backfillDays: 7,
            forwardDays: 0,
            includeAllDay: false,
            autoCreateDailyNote: true
        }
    });
    calendarStore.set({
        ...EMPTY_CALENDAR_VIEW,
        visible: true,
        meetings,
        pending: [],
        accountCount: 1
    });
}

function renderTab() {
    return render(KanbanTab, {
        props: { app: APP, onOpenSettings: vi.fn() }
    });
}

function flushPromises(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function imageFile(type = "image/png", name = "shot.png"): File {
    return new File([new Uint8Array(8)], name, { type });
}

let autoSeq = 0;

beforeEach(() => {
    vi.resetAllMocks();
    autoSeq = 0;
    vi.mocked(resolveCreatePrivate).mockImplementation(
        (input, privacyEnabled) =>
            privacyEnabled && (input as { private?: unknown }).private === true
                ? { ...input, private: true }
                : (() => {
                      const { private: _dropped, ...rest } = input as CreateTaskInput & { private?: unknown };
                      return rest;
                  })()
    );
    settingsStore.set({ ...DEFAULT_SETTINGS, dailyNoteNotebook: "nb" });
    taskState.set({ tasks: [], loading: false, error: "" });
    calendarStore.set({ ...EMPTY_CALENDAR_VIEW });
    vi.mocked(readMeetingDetail).mockResolvedValue(null);
    vi.mocked(readConclusionArea).mockResolvedValue("");
    vi.mocked(loadHistoryMeetings).mockResolvedValue([]);
    vi.mocked(readHistoryStatuses).mockResolvedValue({});
    vi.mocked(getMeetingSummary).mockResolvedValue(null);
    vi.mocked(loadTasks).mockResolvedValue([]);
    vi.mocked(loadLogs).mockResolvedValue([]);
    vi.mocked(loadLogsForTasks).mockResolvedValue(new Map());
    vi.mocked(saveTextFile).mockResolvedValue("saved");
    vi.mocked(addLog).mockImplementation(async (_taskId, text) => log("manual", text));
    vi.mocked(addAutoLog).mockImplementation(async (_taskId, text) =>
        log(`auto-${++autoSeq}`, text, true)
    );
    vi.mocked(setTaskStatus).mockImplementation(async (task, status) => {
        const progress =
            status === "done" ? 100 : status === "todo" ? 0 : task.progress;
        const marker: " " | "x" = status === "done" ? "x" : " ";
        return { ...task, status, progress, marker };
    });
    vi.mocked(setTaskRemindAck).mockResolvedValue(undefined);
});

afterEach(() => {
    vi.useRealTimers();
    configureAssetUpload(null);
});

describe("KanbanTab", () => {
    it("opens the source note when a card is double-clicked", async () => {
        const base = task();
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(openTab).mockResolvedValue({} as never);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());

        await fireEvent.dblClick(getByTestId("task-t1"));

        await waitFor(() =>
            expect(openTab).toHaveBeenCalledWith({
                app: APP,
                doc: { id: "t1", action: ["cb-get-focus"] }
            })
        );
        // A double-click opens the source note, not the detail drawer.
        expect(queryByTestId("detail-description-input")).toBeNull();
    });

    it("acknowledges a due reminder when the detail opens", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task({ remind: "2026-12-09 08:30" })]);

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        expect(getByTestId("card-reminder-t1")).toBeTruthy();

        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());

        await waitFor(() =>
            expect(setTaskRemindAck).toHaveBeenCalledWith("t1", "2026-12-09 08:30")
        );
    });

    it("does not acknowledge a reminder that is not due yet", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task({ remind: "2026-12-09 10:00" })]);

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());

        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());

        expect(setTaskRemindAck).not.toHaveBeenCalled();
    });

    it("closes the detail drawer when blank board space is clicked", async () => {
        const base = task();
        vi.mocked(loadTasks).mockResolvedValue([base]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() =>
            expect(getByTestId("detail-description-input")).toBeTruthy()
        );

        await fireEvent.click(getByTestId("column-todo"));
        await waitFor(() => expect(queryByTestId("detail-description-input")).toBeNull());
    });

    it("creates a task with a description, applies it and schedules reconciliation", async () => {
        const created = task({ id: "created", description: "第一行\n第二行" });
        vi.mocked(createTask).mockResolvedValue(created);
        const { getByTestId } = renderTab();

        // Let the mount refresh settle so it cannot overwrite the optimistic
        // apply that follows the create.
        await waitFor(() => expect(get(taskState).loading).toBe(false));

        await fireEvent.click(getByTestId("create-button"));
        await fireEvent.input(getByTestId("title-input"), {
            target: { value: "写周报" }
        });
        await fireEvent.input(getByTestId("description-input"), {
            target: { value: "第一行\n第二行" }
        });
        await fireEvent.click(getByTestId("submit-button"));

        await waitFor(() =>
            expect(createTask).toHaveBeenCalledWith("nb", {
                title: "写周报",
                start: todayStr(),
                end: "",
                priority: "2",
                description: "第一行\n第二行"
            })
        );
        expect(get(taskState).tasks.map((item) => item.id)).toContain("created");
        expect(scheduleRefresh).toHaveBeenCalledWith("nb", 3500);
    });

    it("saves the description and progress from the detail drawer", async () => {
        const base = task({ status: "doing" });
        const described = { ...base, description: "新的描述" };
        const progressed = { ...described, progress: 60 };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(saveTaskDescription).mockResolvedValue(described);
        vi.mocked(setTaskProgress).mockResolvedValue(progressed);

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());

        await fireEvent.input(getByTestId("detail-description-input"), {
            target: { value: "新的描述" }
        });
        await fireEvent.click(getByTestId("save-description-button"));

        await waitFor(() =>
            expect(saveTaskDescription).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1" }),
                "新的描述"
            )
        );
        expect(get(taskState).tasks[0].description).toBe("新的描述");

        await fireEvent.change(getByTestId("detail-progress"), {
            target: { value: "60" }
        });

        await waitFor(() =>
            expect(setTaskProgress).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1", description: "新的描述" }),
                60
            )
        );
        expect(get(taskState).tasks[0].progress).toBe(60);
        expect(scheduleRefresh).toHaveBeenCalledWith("nb", 3500);
    });

    it("reports a failed description save and keeps the draft for a retry", async () => {
        const base = task();
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(saveTaskDescription).mockRejectedValue(new Error("invalid markdown"));

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());

        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新的描述" } });
        await fireEvent.click(getByTestId("save-description-button"));

        // The container returns false and surfaces the failure; nothing is
        // applied optimistically.
        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith(
                expect.stringContaining("更新任务描述失败"),
                5000,
                "error"
            )
        );
        expect(get(taskState).tasks[0].description).toBe("");
        expect(input.value).toBe("新的描述");

        // Because the callback reported failure, the saved value did not
        // advance: clicking save again retries the same draft.
        await flushPromises();
        await fireEvent.click(getByTestId("save-description-button"));
        await waitFor(() => expect(saveTaskDescription).toHaveBeenCalledTimes(2));
        expect(saveTaskDescription).toHaveBeenLastCalledWith(
            expect.objectContaining({ id: "t1" }),
            "新的描述"
        );
        expect(input.value).toBe("新的描述");
    });

    it("handles a status change that rebuilds the task under a new id", async () => {
        const base = task({ logCount: 1 });
        const rebuilt = {
            ...base,
            id: "t2",
            status: "done" as const,
            progress: 100,
            marker: "x" as const
        };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(loadLogs)
            .mockResolvedValueOnce([log("l1", "旧进展")])
            .mockResolvedValueOnce([log("l1", "旧进展"), log("l2", "新进展")]);
        vi.mocked(setTaskStatus).mockResolvedValue(rebuilt);

        const { getByTestId, getByText, queryByText } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByText("旧进展")).toBeTruthy());
        expect(loadLogs).toHaveBeenCalledWith("t1");

        await fireEvent.change(getByTestId("detail-status"), {
            target: { value: "done" }
        });

        await waitFor(() =>
            expect(setTaskStatus).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1" }),
                "done",
                "nb"
            )
        );
        // R35: the old in-flight log request must not leave the remounted
        // drawer stuck; the new id's timeline is loaded instead.
        await waitFor(() => expect(loadLogs).toHaveBeenCalledWith("t2"));
        await waitFor(() => expect(getByText("新进展")).toBeTruthy());
        expect(queryByText("加载中…")).toBeNull();

        const ids = get(taskState).tasks.map((item) => item.id);
        expect(ids).not.toContain("t1");
        expect(ids).toContain("t2");
        expect(scheduleRefresh).toHaveBeenCalledWith("nb", 3500);
    });

    it("writes an automatic status update after a status change", async () => {
        const base = task({ status: "todo" });
        const updated = { ...base, status: "doing" as const };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskStatus).mockResolvedValue(updated);

        const { getByTestId, getByText, queryByText } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-status")).toBeTruthy());

        await fireEvent.change(getByTestId("detail-status"), { target: { value: "doing" } });

        await waitFor(() =>
            expect(addAutoLog).toHaveBeenCalledWith("t1", "状态：未开始 → 进行中")
        );
        expect(addAutoLog).toHaveBeenCalledTimes(1);
        expect(get(taskState).tasks[0].logCount).toBe(1);
        expect(queryByText("状态：未开始 → 进行中")).toBeNull();
        await fireEvent.click(getByTestId("toggle-logs-button"));
        await waitFor(() => expect(getByText("状态：未开始 → 进行中")).toBeTruthy());
    });

    it("keeps the status change when the automatic log fails", async () => {
        const base = task({ status: "todo" });
        const updated = { ...base, status: "doing" as const };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskStatus).mockResolvedValue(updated);
        vi.mocked(addAutoLog).mockRejectedValue(new Error("kernel down"));

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-status")).toBeTruthy());

        await fireEvent.change(getByTestId("detail-status"), { target: { value: "doing" } });

        await waitFor(() => expect(get(taskState).tasks[0].status).toBe("doing"));
        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith(
                expect.stringContaining("添加进展失败"),
                5000,
                "error"
            )
        );
        expect(get(taskState).tasks[0].logCount).toBe(0);
    });

    it("writes an automatic progress update after a progress change", async () => {
        const base = task({ status: "doing", progress: 0 });
        const updated = { ...base, progress: 60 };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskProgress).mockResolvedValue(updated);

        const { getByTestId, getByText, queryByText } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-progress")).toBeTruthy());

        await fireEvent.change(getByTestId("detail-progress"), { target: { value: "60" } });

        await waitFor(() => expect(addAutoLog).toHaveBeenCalledWith("t1", "进度：0% → 60%"));
        expect(setTaskStatus).not.toHaveBeenCalled();
        expect(get(taskState).tasks[0].logCount).toBe(1);
        expect(queryByText("进度：0% → 60%")).toBeNull();
        await fireEvent.click(getByTestId("toggle-logs-button"));
        await waitFor(() => expect(getByText("进度：0% → 60%")).toBeTruthy());
    });

    it("changes a todo task to doing when progress is dragged above zero", async () => {
        const base = task({ status: "todo", progress: 0 });
        const doing = { ...base, status: "doing" as const };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskStatus).mockResolvedValue(doing);
        vi.mocked(setTaskProgress).mockImplementation(async (task, value) => ({
            ...task,
            progress: value
        }));

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-progress")).toBeTruthy());

        await fireEvent.change(getByTestId("detail-progress"), { target: { value: "60" } });

        await waitFor(() =>
            expect(setTaskStatus).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1" }),
                "doing",
                "nb"
            )
        );
        await waitFor(() =>
            expect(setTaskProgress).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1", status: "doing" }),
                60
            )
        );
        await waitFor(() =>
            expect(addAutoLog).toHaveBeenCalledWith("t1", "状态：未开始 → 进行中")
        );
        await waitFor(() =>
            expect(addAutoLog).toHaveBeenCalledWith("t1", "进度：0% → 60%")
        );
        expect(addAutoLog).toHaveBeenCalledTimes(2);
        expect(get(taskState).tasks[0].status).toBe("doing");
        expect(get(taskState).tasks[0].progress).toBe(60);
        expect(get(taskState).tasks[0].logCount).toBe(2);
    });

    it("completes a task when progress reaches 100", async () => {
        const base = task({ status: "doing", progress: 40 });
        const done = {
            ...base,
            status: "done" as const,
            progress: 100,
            marker: "x" as const,
            end: "2026-12-07"
        };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskStatus).mockResolvedValue(done);
        vi.mocked(setTaskProgress).mockImplementation(async (task, value) => ({
            ...task,
            progress: value
        }));

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-progress")).toBeTruthy());

        await fireEvent.change(getByTestId("detail-progress"), {
            target: { value: "100" }
        });

        await waitFor(() =>
            expect(setTaskStatus).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1" }),
                "done",
                "nb"
            )
        );
        await waitFor(() =>
            expect(addAutoLog).toHaveBeenCalledWith("t1", "状态：进行中 → 已完成")
        );
        expect(addAutoLog).toHaveBeenCalledTimes(1);
        expect(get(taskState).tasks[0].status).toBe("done");
        expect(get(taskState).tasks[0].progress).toBe(100);
        expect(get(taskState).tasks[0].logCount).toBe(1);
    });

    it("reopens a done task when progress is dragged below 100", async () => {
        const base = task({ status: "done", progress: 100 });
        const doing = { ...base, status: "doing" as const };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskStatus).mockResolvedValue(doing);
        vi.mocked(setTaskProgress).mockImplementation(async (task, value) => ({
            ...task,
            progress: value
        }));

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-progress")).toBeTruthy());

        await fireEvent.change(getByTestId("detail-progress"), { target: { value: "60" } });

        await waitFor(() =>
            expect(setTaskStatus).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1" }),
                "doing",
                "nb"
            )
        );
        await waitFor(() =>
            expect(addAutoLog).toHaveBeenCalledWith("t1", "状态：已完成 → 进行中")
        );
        await waitFor(() =>
            expect(addAutoLog).toHaveBeenCalledWith("t1", "进度：100% → 60%")
        );
        expect(addAutoLog).toHaveBeenCalledTimes(2);
        expect(get(taskState).tasks[0].status).toBe("doing");
        expect(get(taskState).tasks[0].progress).toBe(60);
        expect(get(taskState).tasks[0].logCount).toBe(2);
    });

    it("does not write a progress update when the value did not change", async () => {
        const base = task({ status: "doing", progress: 40 });
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskProgress).mockResolvedValue(base);

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-progress")).toBeTruthy());

        await fireEvent.change(getByTestId("detail-progress"), { target: { value: "40" } });

        expect(setTaskProgress).not.toHaveBeenCalled();
        expect(setTaskStatus).not.toHaveBeenCalled();
        expect(addLog).not.toHaveBeenCalled();
        expect(addAutoLog).not.toHaveBeenCalled();
    });

    it("keeps an automatic entry when the reloaded timeline lags", async () => {
        const base = task({ id: "t1", logCount: 1 });
        const rebuilt = {
            ...base,
            id: "t2",
            status: "done" as const,
            progress: 100,
            marker: "x" as const
        };
        let resolveReload: (entries: LogEntry[]) => void = () => {};
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskStatus).mockResolvedValue(rebuilt);
        vi.mocked(loadLogs).mockImplementation((taskId) => {
            if (taskId === "t1") {
                return Promise.resolve([log("l1", "旧进展")]);
            }
            return new Promise<LogEntry[]>((resolve) => {
                resolveReload = resolve;
            });
        });

        const { getByTestId, getByText } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByText("旧进展")).toBeTruthy());

        await fireEvent.change(getByTestId("detail-status"), { target: { value: "done" } });
        await waitFor(() =>
            expect(addAutoLog).toHaveBeenCalledWith("t2", "状态：未开始 → 已完成")
        );

        // The SQL index has not caught up: the rebuilt task's reload omits the
        // entry that was just written.
        resolveReload([log("l1", "旧进展")]);

        await waitFor(() => expect(getByTestId("toggle-logs-button")).toBeTruthy());
        await fireEvent.click(getByTestId("toggle-logs-button"));
        await waitFor(() => expect(getByText("状态：未开始 → 已完成")).toBeTruthy());
    });

    it("keeps automatic entries when a manual add-log reload lags", async () => {
        const base = task({ status: "todo" });
        const updated = { ...base, status: "doing" as const };
        let resolveManualReload: (entries: LogEntry[]) => void = () => {};
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskStatus).mockResolvedValue(updated);
        vi.mocked(loadLogs)
            .mockResolvedValueOnce([])
            .mockImplementationOnce(
                () =>
                    new Promise<LogEntry[]>((resolve) => {
                        resolveManualReload = resolve;
                    })
            );

        const { getByTestId, getByText, queryByText } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("log-input")).toBeTruthy());

        await fireEvent.input(getByTestId("log-input"), {
            target: { value: "手动进展" }
        });
        await fireEvent.click(getByTestId("add-log-button"));
        await waitFor(() => expect(addLog).toHaveBeenCalledWith("t1", "手动进展"));
        await waitFor(() => expect(getByText("手动进展")).toBeTruthy());

        // The manual reload is still in flight when an automatic entry lands.
        await fireEvent.change(getByTestId("detail-status"), { target: { value: "doing" } });
        await waitFor(() =>
            expect(addAutoLog).toHaveBeenCalledWith("t1", "状态：未开始 → 进行中")
        );
        expect(queryByText("状态：未开始 → 进行中")).toBeNull();

        // The lagging reload returns only the old (empty) timeline.
        resolveManualReload([]);

        // The automatic entry must survive the manual reload's merge.
        await waitFor(() => expect(getByTestId("toggle-logs-button")).toBeTruthy());
        await fireEvent.click(getByTestId("toggle-logs-button"));
        await waitFor(() => expect(getByText("状态：未开始 → 进行中")).toBeTruthy());
        expect(getByText("手动进展")).toBeTruthy();
    });

    it("retries the log reload once after the SQL index lag when an image is appended", async () => {
        vi.useFakeTimers();
        configureAssetUpload(async () => "assets/2.png");

        const base = task({ logCount: 1 });
        const stale: LogEntry[] = [
            {
                id: "l1",
                content: "带图日志",
                created: "",
                images: [{ id: "i1", asset: "assets/1.png" }]
            }
        ];
        const fresh: LogEntry[] = [
            {
                id: "l1",
                content: "带图日志",
                created: "",
                images: [
                    { id: "i1", asset: "assets/1.png" },
                    { id: "i2", asset: "assets/2.png" }
                ]
            }
        ];
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(loadLogs)
            .mockResolvedValueOnce(stale) // opening the drawer
            .mockResolvedValueOnce(stale) // immediate reload: index has not caught up
            .mockResolvedValueOnce(fresh); // delayed retry: the block is indexed now
        vi.mocked(appendLogImages).mockResolvedValue([{ id: "i2", asset: "assets/2.png" }]);

        const { getByTestId, getAllByTestId } = renderTab();
        await vi.advanceTimersByTimeAsync(0);
        await fireEvent.click(getByTestId("task-t1"));
        await vi.advanceTimersByTimeAsync(250); // board click-open delay
        await tick();

        expect(getAllByTestId("log-thumb")).toHaveLength(1);

        const entry = getByTestId("log-entry");
        await fireEvent.click(
            entry.querySelector('[data-testid="log-add-image"]') as HTMLElement
        );
        await fireEvent.change(getByTestId("log-legacy-file-input"), {
            target: { files: [imageFile()] }
        });
        await vi.advanceTimersByTimeAsync(10); // upload, append and immediate reload
        await tick();

        expect(appendLogImages).toHaveBeenCalledWith("t1", "l1", ["assets/2.png"], "i1");
        // The immediate reload ran while the SQL index still lacked the new block.
        expect(getAllByTestId("log-thumb")).toHaveLength(1);
        expect(loadLogs).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(3500); // one delayed retry
        await tick();

        expect(loadLogs).toHaveBeenCalledTimes(3);
        expect(getAllByTestId("log-thumb")).toHaveLength(2);

        // A retry, not a poll: nothing more reloads afterwards.
        await vi.advanceTimersByTimeAsync(3500);
        await tick();
        expect(loadLogs).toHaveBeenCalledTimes(3);
    });

    it("opens the export dialog and saves the generated Markdown", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task({ title: "写周报" })]);
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());

        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        expect(getByTestId("export-range-count").textContent).toContain(
            "1 个任务"
        );

        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));
        await waitFor(() => expect(saveTextFile).toHaveBeenCalledTimes(1));
        expect(loadLogsForTasks).toHaveBeenCalledWith(["t1"]);
        const [fileName, markdown] = vi.mocked(saveTextFile).mock.calls[0];
        expect(fileName).toBe(`日记任务导出-${todayStr()}.md`);
        expect(markdown).toContain("- [ ] 写周报");
        await waitFor(() => expect(showMessage).toHaveBeenCalled());
    });

    it("exports a zip when tasks reference assets", async () => {
        vi.mocked(loadTasks).mockResolvedValue([
            task({ title: "写周报", description: "![](assets/a.png)" })
        ]);
        vi.mocked(probeAsset).mockResolvedValue({ status: "ok", size: 3 });
        vi.mocked(fetchAssetBytes).mockResolvedValue(new Uint8Array([1, 2, 3]));
        vi.mocked(saveBlobFile).mockResolvedValue("saved");
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());

        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));

        await waitFor(() => expect(saveBlobFile).toHaveBeenCalledTimes(1));
        const [fileName, blob] = vi.mocked(saveBlobFile).mock.calls[0];
        expect(fileName).toBe(`日记任务导出-${todayStr()}.zip`);
        expect(blob).toBeInstanceOf(Blob);
        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith(
                expect.stringContaining("已导出"),
                6000
            )
        );
    });

    it("shows cancelled and keeps the dialog open on abort", async () => {
        vi.mocked(loadTasks).mockResolvedValue([
            task({ title: "写周报", description: "![](assets/a.png)" })
        ]);
        vi.mocked(probeAsset).mockResolvedValue({ status: "ok", size: 3 });
        vi.mocked(fetchAssetBytes).mockImplementation(
            (_path, signal) =>
                new Promise<Uint8Array>((_resolve, reject) => {
                    signal?.addEventListener("abort", () =>
                        reject(new DOMException("aborted", "AbortError"))
                    );
                })
        );
        vi.mocked(saveBlobFile).mockResolvedValue("saved");
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());

        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));
        await waitFor(() => expect(fetchAssetBytes).toHaveBeenCalled());
        await fireEvent.click(getByTestId("export-cancel-button"));

        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith("已取消导出", 4000)
        );
        expect(getByTestId("export-dialog")).toBeTruthy();
    });

    it("reloads logs at submit so an update added while the dialog is open is exported", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task({ title: "写周报" })]);
        vi.mocked(loadLogsForTasks)
            .mockResolvedValueOnce(new Map())
            .mockResolvedValueOnce(new Map<string, LogEntry[]>([
                ["t1", [log("l1", "刚加的进展")]]
            ]));
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));

        await waitFor(() => expect(saveTextFile).toHaveBeenCalledTimes(1));
        const [, markdown] = vi.mocked(saveTextFile).mock.calls[0];
        expect(markdown).toContain("刚加的进展");
        expect(loadLogsForTasks).toHaveBeenCalledTimes(2);
    });

    it("asks before packaging a known 100MB+ export and continues when accepted", async () => {
        vi.mocked(loadTasks).mockResolvedValue([
            task({ title: "大包", description: "![](assets/big.bin)" })
        ]);
        vi.mocked(probeAsset).mockResolvedValue({ status: "ok", size: 200 * 1024 * 1024 });
        vi.mocked(fetchAssetBytes).mockResolvedValue(new Uint8Array([1]));
        vi.mocked(saveBlobFile).mockResolvedValue("saved");
        vi.mocked(confirm).mockImplementation(
            ((_title: string, _text: string, ok?: () => void) => ok?.()) as any
        );
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));

        await waitFor(() =>
            expect(confirm).toHaveBeenCalledWith(
                "导出大文件",
                expect.stringContaining("200.0 MB"),
                expect.any(Function),
                expect.any(Function)
            )
        );
        await waitFor(() => expect(saveBlobFile).toHaveBeenCalledTimes(1));
    });

    it("does not package a 100MB+ export when the confirmation is declined", async () => {
        vi.mocked(loadTasks).mockResolvedValue([
            task({ title: "大包", description: "![](assets/big.bin)" })
        ]);
        vi.mocked(probeAsset).mockResolvedValue({ status: "ok", size: 200 * 1024 * 1024 });
        vi.mocked(saveBlobFile).mockResolvedValue("saved");
        vi.mocked(confirm).mockImplementation(
            ((_title: string, _text: string, _ok?: () => void, cancel?: () => void) => cancel?.()) as any
        );
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));

        await waitFor(() => expect(confirm).toHaveBeenCalled());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        expect(saveBlobFile).not.toHaveBeenCalled();
        expect(getByTestId("export-dialog")).toBeTruthy();
    });

    it("does not prompt for the large-pack confirmation when sizes are unknown", async () => {
        vi.mocked(loadTasks).mockResolvedValue([
            task({ title: "未知大小", description: "![](assets/odd.bin)" })
        ]);
        vi.mocked(probeAsset).mockResolvedValue({ status: "unknown" });
        vi.mocked(fetchAssetBytes).mockResolvedValue(new Uint8Array([1]));
        vi.mocked(saveBlobFile).mockResolvedValue("saved");
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));

        await waitFor(() => expect(saveBlobFile).toHaveBeenCalledTimes(1));
        expect(confirm).not.toHaveBeenCalled();
    });

    it("does not save when cancelled while the submit log reload is in flight", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task({ title: "写周报" })]);
        let resolveReload: (value: Map<string, LogEntry[]>) => void = () => {};
        vi.mocked(loadLogsForTasks)
            .mockResolvedValueOnce(new Map())
            .mockImplementationOnce(
                () =>
                    new Promise<Map<string, LogEntry[]>>((resolve) => {
                        resolveReload = resolve;
                    })
            );
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));
        await waitFor(() => expect(loadLogsForTasks).toHaveBeenCalledTimes(2));

        await fireEvent.click(getByTestId("export-cancel-button"));
        resolveReload(new Map());

        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith("已取消导出", 4000)
        );
        expect(saveTextFile).not.toHaveBeenCalled();
    });

    it("keeps the dialog open when saving fails", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task()]);
        vi.mocked(saveTextFile).mockRejectedValue(new Error("disk full"));
        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("export-button"));
        await waitFor(() => expect(getByTestId("export-dialog")).toBeTruthy());
        await waitFor(() =>
            expect((getByTestId("export-confirm-button") as HTMLButtonElement).disabled).toBe(false)
        );
        await fireEvent.click(getByTestId("export-confirm-button"));
        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith(
                expect.stringContaining("导出失败"),
                5000,
                "error"
            )
        );
        expect(getByTestId("export-dialog")).toBeTruthy();
    });

    it("refuses to open export without a configured notebook", async () => {
        settingsStore.set({ ...DEFAULT_SETTINGS });
        const { getByTestId, queryByTestId } = renderTab();
        await fireEvent.click(getByTestId("export-button"));
        expect(queryByTestId("export-dialog")).toBeNull();
        expect(showMessage).toHaveBeenCalledWith(
            "请先选择并配置日记笔记本",
            4000,
            "error"
        );
    });
});

describe("meeting detail and task detail exclusivity", () => {
    it("closes the meeting panel when a task detail opens", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("meeting-card-c1")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-card-c1"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());

        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
        expect(queryByTestId("meeting-detail")).toBeNull();
    });

    it("closes the task detail when a meeting opens", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());

        await fireEvent.click(getByTestId("meeting-card-c1"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        expect(queryByTestId("detail-description-input")).toBeNull();
    });

    it("switches from the task detail's meeting link to the meeting panel", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(getMeetingSummary).mockResolvedValue({
            title: "周会",
            date: "2026-12-09"
        });
        vi.mocked(loadTasks).mockResolvedValue([task({ meetingId: "c1" })]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
        await waitFor(() => expect(getByTestId("task-open-meeting")).toBeTruthy());

        await fireEvent.click(getByTestId("task-open-meeting"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        expect(queryByTestId("detail-description-input")).toBeNull();
    });

    it("closes the meeting panel when blank board space is clicked", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("meeting-card-c1")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-card-c1"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());

        await fireEvent.click(getByTestId("column-todo"));
        await waitFor(() => expect(queryByTestId("meeting-detail")).toBeNull());
    });

    it("switches meetings inside the open panel", async () => {
        const first = meeting();
        const second: StoredMeeting = {
            ...meeting(),
            blockId: "c2",
            event: {
                ...meeting().event,
                uid: "uid-2",
                href: "https://cal.example/dav/c1/e2.ics",
                start: "2026-12-09 14:00",
                end: "2026-12-09 15:00",
                title: "评审"
            }
        };
        arrangeCalendar([first, second]);
        vi.mocked(readMeetingDetail).mockImplementation(async (blockId) =>
            blockId === "c2" ? second : first
        );
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("meeting-card-c1")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-card-c1"));
        await waitFor(() =>
            expect(getByTestId("meeting-detail").textContent).toContain("周会")
        );

        await fireEvent.click(getByTestId("meeting-card-c2"));
        await waitFor(() =>
            expect(getByTestId("meeting-detail").textContent).toContain("评审")
        );
    });

    it("closes the meeting panel when a task opens from the timeline", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("meeting-card-c1")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-card-c1"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());

        await fireEvent.click(getByTestId("view-timeline"));
        await waitFor(() => expect(getByTestId("timeline-task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("timeline-task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
        expect(queryByTestId("meeting-detail")).toBeNull();
    });
});

function renderMobileTab(onClose = vi.fn()) {
    return render(KanbanTab, {
        props: { app: APP, onOpenSettings: vi.fn(), mobile: true, onClose }
    });
}

describe("KanbanTab mobile", () => {
    it("renders the mobile board instead of the desktop board", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task()]);
        const { getByTestId, queryByTestId, container } = renderMobileTab();

        await waitFor(() => expect(getByTestId("mobile-kanban")).toBeTruthy());
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        expect(container.querySelector(".kanban-topbar")).toBeNull();
        expect(queryByTestId("column-todo")).toBeNull();
        expect(queryByTestId("mobile-fab")).not.toBeNull();
    });

    it("closes the mobile board from the header", async () => {
        vi.mocked(loadTasks).mockResolvedValue([]);
        const onClose = vi.fn();
        const { getByTestId } = renderMobileTab(onClose);

        await waitFor(() => expect(getByTestId("mobile-back")).toBeTruthy());
        await fireEvent.click(getByTestId("mobile-back"));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("opens the task detail from a mobile card tap", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task()]);
        const { getByTestId } = renderMobileTab();

        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
    });

    it("moves a task through the long-press sheet", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task()]);
        const { getByTestId, queryByTestId } = renderMobileTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());

        vi.useFakeTimers();
        await fireEvent.pointerDown(getByTestId("task-t1"), { clientX: 5, clientY: 5 });
        vi.advanceTimersByTime(500);
        vi.useRealTimers();

        await waitFor(() => expect(getByTestId("mobile-move-sheet")).toBeTruthy());
        await fireEvent.click(getByTestId("move-status-done"));
        await waitFor(() => expect(setTaskStatus).toHaveBeenCalled());
        expect(vi.mocked(setTaskStatus).mock.calls[0][1]).toBe("done");
        await waitFor(() => expect(queryByTestId("mobile-move-sheet")).toBeNull());
    });

    it("completes a task from the mobile completion circle", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task()]);
        const { getByTestId } = renderMobileTab();

        await waitFor(() => expect(getByTestId("card-done-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("card-done-t1"));
        await waitFor(() => expect(setTaskStatus).toHaveBeenCalled());
        expect(vi.mocked(setTaskStatus).mock.calls[0][1]).toBe("done");
    });

    it("opens the source note through openMobileFileById on mobile", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task()]);
        vi.mocked(getBlockRootId).mockResolvedValue("doc-9");
        const { getByTestId } = renderMobileTab();

        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("open-source-button")).toBeTruthy());
        await fireEvent.click(getByTestId("open-source-button"));
        await waitFor(() => expect(openMobileFileById).toHaveBeenCalled());
        expect(vi.mocked(openMobileFileById).mock.calls[0][1]).toBe("doc-9");
        expect(openTab).not.toHaveBeenCalled();
    });
});

describe("historical pending meetings", () => {
    it("removes the pending entry as soon as its conclusion is saved", async () => {
        const historical = {
            ...meeting({
                date: "2026-12-08",
                start: "2026-12-08 10:00",
                end: "2026-12-08 11:00",
                title: "历史会"
            }),
            blockId: "h1"
        };
        arrangeCalendar([]);
        calendarStore.update((state) => ({
            ...state,
            pending: [{ blockId: "h1", date: "2026-12-08", title: "历史会" }],
            pendingCount: 1
        }));
        vi.mocked(readMeetingDetail).mockResolvedValue({ ...historical, hasConclusion: true });

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() =>
            expect(getByTestId("meeting-pending-history-item")).toBeTruthy()
        );
        await fireEvent.click(getByTestId("meeting-pending-history-item"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        await fireEvent.input(getByTestId("meeting-conclusion-input"), {
            target: { value: "会议已开，结论如下" }
        });
        await fireEvent.click(getByTestId("meeting-save-conclusion"));

        await waitFor(() =>
            expect(queryByTestId("meeting-pending-history-item")).toBeNull()
        );
        expect(get(calendarStore).pending).toEqual([]);
        expect(get(calendarStore).pendingCount).toBe(0);
    });

    it("brings the entry back when the open meeting's conclusion is cleared", async () => {
        const historical = {
            ...meeting({
                date: "2026-12-08",
                start: "2026-12-08 10:00",
                end: "2026-12-08 11:00",
                title: "历史会"
            }),
            blockId: "h1"
        };
        arrangeCalendar([]);
        calendarStore.update((state) => ({
            ...state,
            pending: [{ blockId: "h1", date: "2026-12-08", title: "历史会" }],
            pendingCount: 1
        }));
        // Open reads no conclusion; the first save writes one; clearing it
        // writes none again.
        vi.mocked(readMeetingDetail)
            .mockResolvedValueOnce(historical)
            .mockResolvedValueOnce({ ...historical, hasConclusion: true })
            .mockResolvedValue({ ...historical, hasConclusion: false });

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() =>
            expect(getByTestId("meeting-pending-history-item")).toBeTruthy()
        );
        await fireEvent.click(getByTestId("meeting-pending-history-item"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        await fireEvent.input(getByTestId("meeting-conclusion-input"), {
            target: { value: "结论" }
        });
        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() =>
            expect(queryByTestId("meeting-pending-history-item")).toBeNull()
        );

        await fireEvent.input(getByTestId("meeting-conclusion-input"), {
            target: { value: "" }
        });
        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() =>
            expect(getByTestId("meeting-pending-history-item")).toBeTruthy()
        );
        expect(get(calendarStore).pending).toEqual([
            { blockId: "h1", date: "2026-12-08", title: "历史会" }
        ]);
    });
});

describe("meeting history panel", () => {
    function historyEntry(
        blockId: string,
        overrides: Partial<MeetingEvent> = {}
    ): HistoryMeeting {
        return {
            blockId,
            event: {
                accountId: "a1",
                calendarHref: "https://cal.example/dav/c1/",
                uid: `uid-${blockId}`,
                recurrenceId: "",
                href: "",
                date: "2026-12-08",
                start: "2026-12-08 10:00",
                end: "2026-12-08 11:00",
                allDay: false,
                title: "历史会",
                location: "",
                attendees: [],
                status: "confirmed",
                rrule: "",
                ...overrides
            }
        };
    }

    function storedFrom(entry: HistoryMeeting, hasConclusion: boolean): StoredMeeting {
        return {
            blockId: entry.blockId,
            docId: `doc-${entry.blockId}`,
            titleBlockId: null,
            event: entry.event,
            hasConclusion,
            reschedulePending: false,
            actionItems: []
        };
    }

    it("opens on demand from the meeting column entry, not when the board mounts", async () => {
        arrangeCalendar([]);
        vi.mocked(loadHistoryMeetings).mockResolvedValue([
            historyEntry("h1", { title: "历史会" })
        ]);
        vi.mocked(readHistoryStatuses).mockResolvedValue({ h1: false });
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("meeting-history-entry")).toBeTruthy());
        expect(loadHistoryMeetings).not.toHaveBeenCalled();
        expect(queryByTestId("meeting-history-panel")).toBeNull();

        await fireEvent.click(getByTestId("meeting-history-entry"));
        await waitFor(() => expect(getByTestId("meeting-history-item-h1")).toBeTruthy());
        expect(loadHistoryMeetings).toHaveBeenCalledTimes(1);
        expect(vi.mocked(loadHistoryMeetings).mock.calls[0][0]).toBe("nb");
        // nowStore is pinned to 2026-12-09 in this suite.
        expect(vi.mocked(loadHistoryMeetings).mock.calls[0][2]).toBe("2026-12-09");
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h1").textContent).toBe("待补结论")
        );

        await fireEvent.click(getByTestId("meeting-history-close"));
        await waitFor(() => expect(queryByTestId("meeting-history-panel")).toBeNull());
    });

    it("opens a past meeting in the existing detail and returns to the list on close", async () => {
        arrangeCalendar([]);
        const entry = historyEntry("h1", { title: "历史会" });
        vi.mocked(loadHistoryMeetings).mockResolvedValue([entry]);
        vi.mocked(readHistoryStatuses).mockResolvedValue({ h1: false });
        vi.mocked(readMeetingDetail).mockResolvedValue(storedFrom(entry, false));
        vi.mocked(readConclusionArea).mockResolvedValue("");
        const { getByTestId, queryByTestId } = renderTab();

        await waitFor(() => expect(getByTestId("meeting-history-entry")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-history-entry"));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h1").textContent).toBe("待补结论")
        );
        await fireEvent.click(getByTestId("meeting-history-item-h1"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        expect(readMeetingDetail).toHaveBeenCalledWith("h1");
        expect(getByTestId("meeting-history-panel")).toBeTruthy();

        await fireEvent.click(getByTestId("meeting-close"));
        await waitFor(() => expect(queryByTestId("meeting-detail")).toBeNull());
        expect(getByTestId("meeting-history-panel")).toBeTruthy();
        expect(getByTestId("meeting-history-item-h1")).toBeTruthy();
    });

    it("updates the row badge after saving and clearing a conclusion and syncs the in-window pending list", async () => {
        arrangeCalendar([]);
        const entry = historyEntry("h1", { title: "历史会" });
        vi.mocked(loadHistoryMeetings).mockResolvedValue([entry]);
        vi.mocked(readHistoryStatuses).mockResolvedValue({ h1: false });
        vi.mocked(readMeetingDetail)
            .mockResolvedValueOnce(storedFrom(entry, false))
            .mockResolvedValueOnce(storedFrom(entry, true))
            .mockResolvedValue(storedFrom(entry, false));
        vi.mocked(readConclusionArea).mockResolvedValue("");
        const { getByTestId, queryByTestId } = renderTab();

        await waitFor(() => expect(getByTestId("meeting-history-entry")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-history-entry"));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h1").textContent).toBe("待补结论")
        );
        await fireEvent.click(getByTestId("meeting-history-item-h1"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());

        await fireEvent.input(getByTestId("meeting-conclusion-input"), {
            target: { value: "结论" }
        });
        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h1").textContent).toBe("已记录结论")
        );
        expect(get(calendarStore).pending).toEqual([]);

        await fireEvent.input(getByTestId("meeting-conclusion-input"), {
            target: { value: "" }
        });
        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-h1").textContent).toBe("待补结论")
        );
        await waitFor(() =>
            expect(get(calendarStore).pending).toEqual([
                { blockId: "h1", date: "2026-12-08", title: "历史会" }
            ])
        );
        expect(queryByTestId("meeting-pending-history-item")).toBeTruthy();
    });

    it("only changes the badge when a conclusion outside the sync window is cleared", async () => {
        arrangeCalendar([]);
        const entry = historyEntry("old", {
            date: "2026-11-20",
            start: "2026-11-20 10:00",
            end: "2026-11-20 11:00",
            title: "旧会议"
        });
        vi.mocked(loadHistoryMeetings).mockResolvedValue([entry]);
        vi.mocked(readHistoryStatuses).mockResolvedValue({ old: true });
        vi.mocked(readMeetingDetail)
            .mockResolvedValueOnce(storedFrom(entry, true))
            .mockResolvedValue(storedFrom(entry, false));
        vi.mocked(readConclusionArea).mockResolvedValueOnce("旧结论").mockResolvedValue("");
        const { getByTestId } = renderTab();

        await waitFor(() => expect(getByTestId("meeting-history-entry")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-history-entry"));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-old").textContent).toBe("已记录结论")
        );
        await fireEvent.click(getByTestId("meeting-history-item-old"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        await fireEvent.input(getByTestId("meeting-conclusion-input"), {
            target: { value: "" }
        });
        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() =>
            expect(getByTestId("meeting-history-badge-old").textContent).toBe("待补结论")
        );
        expect(get(calendarStore).pending).toEqual([]);
        expect(get(calendarStore).pendingCount).toBe(0);
    });

    it("converts an action item of a past meeting into a task starting on the meeting date", async () => {
        arrangeCalendar([]);
        const entry = historyEntry("h1", { title: "历史会" });
        vi.mocked(loadHistoryMeetings).mockResolvedValue([entry]);
        vi.mocked(readHistoryStatuses).mockResolvedValue({ h1: false });
        vi.mocked(readMeetingDetail).mockResolvedValue({
            ...storedFrom(entry, false),
            actionItems: [{ id: "a1", text: "跟进事项", taskId: null, done: false }]
        });
        vi.mocked(readConclusionArea).mockResolvedValue("");
        const { getByTestId } = renderTab();

        await waitFor(() => expect(getByTestId("meeting-history-entry")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-history-entry"));
        await waitFor(() => expect(getByTestId("meeting-history-item-h1")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-history-item-h1"));
        await waitFor(() => expect(getByTestId("meeting-convert-a1")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-convert-a1"));

        await waitFor(() => expect(convertActionItem).toHaveBeenCalledTimes(1));
        expect(vi.mocked(convertActionItem).mock.calls[0][0]).toBe("h1");
        expect(vi.mocked(convertActionItem).mock.calls[0][1]).toBe("a1");
        // The task start date follows the meeting date, even for past meetings.
        expect(vi.mocked(convertActionItem).mock.calls[0][3]).toBe("2026-12-08");
    });

    it("shows the history panel full-screen on mobile from the grouped entry", async () => {
        arrangeCalendar([]);
        vi.mocked(loadHistoryMeetings).mockResolvedValue([historyEntry("h1")]);
        vi.mocked(readHistoryStatuses).mockResolvedValue({ h1: false });
        const { getByTestId } = renderMobileTab();
        await waitFor(() => expect(getByTestId("mobile-history-entry")).toBeTruthy());
        await fireEvent.click(getByTestId("mobile-history-entry"));
        await waitFor(() => expect(getByTestId("meeting-history-item-h1")).toBeTruthy());
        expect(getByTestId("meeting-history-panel").classList.contains("is-mobile")).toBe(true);
    });
});

describe("meeting conclusion unsaved changes guard", () => {
    function secondMeeting(): StoredMeeting {
        return {
            ...meeting(),
            blockId: "c2",
            event: {
                ...meeting().event,
                uid: "uid-2",
                href: "https://cal.example/dav/c1/e2.ics",
                start: "2026-12-09 14:00",
                end: "2026-12-09 15:00",
                title: "评审"
            }
        };
    }

    async function openFirstAndEdit(getByTestId: (id: string) => HTMLElement): Promise<void> {
        await waitFor(() => expect(getByTestId("meeting-card-c1")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-card-c1"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        await fireEvent.input(getByTestId("meeting-conclusion-input"), {
            target: { value: "未保存修改" }
        });
        await tick();
        vi.mocked(confirm).mockClear();
    }

    it("asks before switching to another meeting and stays on cancel", async () => {
        const first = meeting();
        const second = secondMeeting();
        arrangeCalendar([first, second]);
        vi.mocked(readMeetingDetail).mockImplementation(async (blockId) =>
            blockId === "c2" ? second : first
        );
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId } = renderTab();
        await openFirstAndEdit(getByTestId);

        await fireEvent.click(getByTestId("meeting-card-c2"));
        await waitFor(() => expect(confirm).toHaveBeenCalled());
        expect(vi.mocked(confirm).mock.calls[0][0]).toBe("放弃未保存的修改？");
        expect(vi.mocked(confirm).mock.calls[0][1]).toBe("结论有未保存的修改，关闭后将丢失。");
        expect(getByTestId("meeting-detail").textContent).toContain("周会");
        const cancel = vi.mocked(confirm).mock.calls[0][3] as () => void;
        cancel();
        await flushPromises();
        expect(getByTestId("meeting-detail").textContent).toContain("周会");

        await fireEvent.click(getByTestId("meeting-card-c2"));
        await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
        const accept = vi.mocked(confirm).mock.calls[1][2] as () => void;
        accept();
        await waitFor(() =>
            expect(getByTestId("meeting-detail").textContent).toContain("评审")
        );
    });

    it("asks before a task card replaces the dirty meeting drawer", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId, queryByTestId } = renderTab();
        await openFirstAndEdit(getByTestId);

        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(confirm).toHaveBeenCalled());
        expect(getByTestId("meeting-detail")).toBeTruthy();
        expect(queryByTestId("detail-description-input")).toBeNull();

        const accept = vi.mocked(confirm).mock.calls[0][2] as () => void;
        accept();
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
        expect(queryByTestId("meeting-detail")).toBeNull();
    });

    it("asks before a blank board click closes the dirty meeting drawer", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId, queryByTestId } = renderTab();
        await openFirstAndEdit(getByTestId);

        await fireEvent.click(getByTestId("column-todo"));
        await waitFor(() => expect(confirm).toHaveBeenCalled());
        expect(getByTestId("meeting-detail")).toBeTruthy();

        const accept = vi.mocked(confirm).mock.calls[0][2] as () => void;
        accept();
        await waitFor(() => expect(queryByTestId("meeting-detail")).toBeNull());
    });

    it("replaces the draft with the normalized read-back after saving", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(loadTasks).mockResolvedValue([task()]);
        vi.mocked(readConclusionArea)
            .mockResolvedValueOnce("")
            .mockResolvedValueOnce("**回读**");

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("meeting-card-c1")).toBeTruthy());
        await fireEvent.click(getByTestId("meeting-card-c1"));
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        const input = getByTestId("meeting-conclusion-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新结论" } });
        expect(getByTestId("meeting-conclusion-dirty")).toBeTruthy();
        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() => expect(input.value).toBe("**回读**"));
        expect(queryByTestId("meeting-conclusion-dirty")).toBeNull();
        expect(getByTestId("meeting-conclusion-saved")).toBeTruthy();
    });
});

describe("task description and progress rich-text container wiring", () => {
    it("saves the description and applies the normalized read-back to the drawer", async () => {
        const base = task();
        const saved = { ...base, description: "**回读**" };
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(saveTaskDescription).mockResolvedValue(saved);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());

        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新描述" } });
        expect(getByTestId("description-dirty")).toBeTruthy();
        await fireEvent.click(getByTestId("save-description-button"));

        await waitFor(() =>
            expect(saveTaskDescription).toHaveBeenCalledWith(
                expect.objectContaining({ id: "t1" }),
                "新描述"
            )
        );
        await waitFor(() => expect(input.value).toBe("**回读**"));
        expect(queryByTestId("description-dirty")).toBeNull();
        expect(getByTestId("description-saved")).toBeTruthy();
        expect(get(taskState).tasks[0].description).toBe("**回读**");
    });

    it("asks before switching tasks with an unsaved description and stays on cancel", async () => {
        const first = task();
        const second = task({ id: "t2", title: "第二个任务" });
        vi.mocked(loadTasks).mockResolvedValue([first, second]);

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
        await fireEvent.input(getByTestId("detail-description-input"), {
            target: { value: "未保存草稿" }
        });
        await tick();
        vi.mocked(confirm).mockClear();

        await fireEvent.click(getByTestId("task-t2"));
        await waitFor(() => expect(confirm).toHaveBeenCalled());
        expect(vi.mocked(confirm).mock.calls[0][0]).toBe("放弃未保存的修改？");
        expect(vi.mocked(confirm).mock.calls[0][1]).toBe(
            "描述或进展草稿尚未保存，关闭后将丢失。"
        );
        expect(
            (getByTestId("detail-description-input") as HTMLTextAreaElement).value
        ).toBe("未保存草稿");
        const cancel = vi.mocked(confirm).mock.calls[0][3] as () => void;
        cancel();
        await flushPromises();
        expect(
            (getByTestId("detail-description-input") as HTMLTextAreaElement).value
        ).toBe("未保存草稿");

        await fireEvent.click(getByTestId("task-t2"));
        await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
        const accept = vi.mocked(confirm).mock.calls[1][2] as () => void;
        accept();
        await waitFor(() =>
            expect(
                (getByTestId("detail-title-input") as HTMLInputElement).value
            ).toBe("第二个任务")
        );
    });

    it("asks before opening a meeting replaces a dirty task drawer", async () => {
        const m = meeting();
        arrangeCalendar([m]);
        vi.mocked(readMeetingDetail).mockResolvedValue(m);
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
        await fireEvent.input(getByTestId("detail-description-input"), {
            target: { value: "未保存草稿" }
        });
        await tick();
        vi.mocked(confirm).mockClear();

        await fireEvent.click(getByTestId("meeting-card-c1"));
        await waitFor(() => expect(confirm).toHaveBeenCalled());
        expect(vi.mocked(confirm).mock.calls[0][1]).toBe(
            "描述或进展草稿尚未保存，关闭后将丢失。"
        );
        expect(queryByTestId("meeting-detail")).toBeNull();
        expect(getByTestId("detail-description-input")).toBeTruthy();

        const accept = vi.mocked(confirm).mock.calls[0][2] as () => void;
        accept();
        await waitFor(() => expect(getByTestId("meeting-detail")).toBeTruthy());
        expect(queryByTestId("detail-description-input")).toBeNull();
    });

    it("asks before a blank board click closes a dirty task drawer", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task()]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
        await fireEvent.input(getByTestId("log-input"), {
            target: { value: "进展草稿" }
        });
        await tick();
        vi.mocked(confirm).mockClear();

        await fireEvent.click(getByTestId("column-todo"));
        await waitFor(() => expect(confirm).toHaveBeenCalled());
        expect(vi.mocked(confirm).mock.calls[0][1]).toBe(
            "描述或进展草稿尚未保存，关闭后将丢失。"
        );
        expect(getByTestId("detail-description-input")).toBeTruthy();

        const accept = vi.mocked(confirm).mock.calls[0][2] as () => void;
        accept();
        await waitFor(() => expect(queryByTestId("detail-description-input")).toBeNull());
    });

    it("adds a rich progress entry through the container and clears the draft on success", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task()]);
        vi.mocked(addLog).mockResolvedValue({
            id: "manual",
            content: "2026-12-09 09:00",
            created: "",
            body: "**进展**",
            parts: []
        });
        vi.mocked(loadLogs).mockResolvedValue([]);

        const { getByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("log-input")).toBeTruthy());

        await fireEvent.input(getByTestId("log-input"), {
            target: { value: "**进展**" }
        });
        await fireEvent.click(getByTestId("add-log-button"));

        await waitFor(() => expect(addLog).toHaveBeenCalledWith("t1", "**进展**"));
        await waitFor(() =>
            expect((getByTestId("log-input") as HTMLTextAreaElement).value).toBe("")
        );
    });
});

describe("KanbanTab plugin update pill", () => {
    function updatedPackage(current = "1.5.6", latest = "1.5.7") {
        return {
            plugins: [
                {
                    installed: { name: "daily-todo-kanban", version: current, disallowUpdate: false },
                    available: { name: "daily-todo-kanban", version: latest, disallowUpdate: false }
                }
            ]
        };
    }

    function memoryStorage(initial: Record<string, string> = {}): CacheStorage & { store: Record<string, string> } {
        const store = { ...initial };
        return {
            store,
            getItem: (key: string) => (key in store ? store[key] : null),
            setItem: (key: string, value: string) => {
                store[key] = value;
            },
            removeItem: (key: string) => {
                delete store[key];
            }
        };
    }

    function makeController(
        updateImpl: () => Promise<unknown>,
        storage: CacheStorage = memoryStorage(),
        log?: string[]
    ) {
        return createPluginUpdateController({
            currentVersion: "1.5.6",
            frontend: "desktop",
            now: () => new Date("2026-12-16T05:10:00.000Z"),
            storage,
            transport: async (url: string) => {
                log?.push(url);
                if (url === "/api/bazaar/getUpdatedPackage") {
                    return updatedPackage();
                }
                return updateImpl();
            }
        });
    }

    function renderWithUpdate(update: ReturnType<typeof makeController>) {
        return render(KanbanTab, {
            props: { app: APP, onOpenSettings: vi.fn(), update }
        });
    }

    it("shows the pill right after the settings gear and updates directly to success", async () => {
        vi.mocked(loadTasks).mockResolvedValue([]);
        const log: string[] = [];
        const storage = memoryStorage();
        const controller = makeController(async () => null, storage, log);
        const { getByTestId, queryByTestId } = renderWithUpdate(controller);

        await waitFor(() => expect(getByTestId("update-pill")).toBeTruthy());
        const settings = getByTestId("open-settings");
        expect(settings.nextElementSibling?.getAttribute("data-testid")).toBe("update-pill");
        const pill = getByTestId("update-pill") as HTMLButtonElement;
        expect(pill.textContent?.trim()).toBe("更新到 v1.5.7");
        expect(pill.dataset.state).toBe("available");
        expect(pill.title).toBe("更新到 v1.5.7（不会影响看板与任务数据）");

        await fireEvent.click(pill);
        await waitFor(() => expect(showMessage).toHaveBeenCalledWith("已更新到 v1.5.7", 5000), {
            timeout: 3000
        });
        await waitFor(() => expect(queryByTestId("update-pill")).toBeNull());
        expect(log).toEqual(["/api/bazaar/getUpdatedPackage", "/api/bazaar/updateBazaarPackage"]);
        // The marker is consumed exactly once by the success toast.
        expect(storage.store[UPDATE_SUCCESS_KEY]).toBeUndefined();
    });

    it("toasts the kernel reason on failure, shows the retry pill and retries on click", async () => {
        vi.mocked(loadTasks).mockResolvedValue([]);
        let attempts = 0;
        const controller = makeController(async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("marketplace package update not allowed");
            }
            return null;
        });
        const { getByTestId, queryByTestId } = renderWithUpdate(controller);
        await waitFor(() => expect(getByTestId("update-pill")).toBeTruthy());

        await fireEvent.click(getByTestId("update-pill"));
        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith(
                "更新到 v1.5.7 失败：marketplace package update not allowed",
                6000,
                "error"
            )
        );
        const retry = getByTestId("update-pill") as HTMLButtonElement;
        expect(retry.dataset.state).toBe("failed");
        expect(retry.textContent?.trim()).toBe("重试更新");
        expect(retry.getAttribute("aria-label")).toBe("重试更新到 v1.5.7");
        expect(retry.classList.contains("is-failed")).toBe(true);

        vi.mocked(showMessage).mockClear();
        await fireEvent.click(retry);
        await waitFor(() => expect(showMessage).toHaveBeenCalledWith("已更新到 v1.5.7", 5000), {
            timeout: 3000
        });
        await waitFor(() => expect(queryByTestId("update-pill")).toBeNull());
        expect(attempts).toBe(2);
    });

    it("shows the success toast once for a marker left by the reloaded plugin", async () => {
        vi.mocked(loadTasks).mockResolvedValue([]);
        const storage = memoryStorage({
            [UPDATE_SUCCESS_KEY]: JSON.stringify({ version: "1.5.7", at: "2026-12-16T05:10:00.000Z" })
        });
        const controller = createPluginUpdateController({
            currentVersion: "1.5.7",
            frontend: "desktop",
            transport: async () => ({ plugins: [] }),
            storage
        });
        renderWithUpdate(controller);
        await waitFor(() => expect(showMessage).toHaveBeenCalledWith("已更新到 v1.5.7", 5000));
        expect(storage.store[UPDATE_SUCCESS_KEY]).toBeUndefined();
        expect(controller.consumeSuccessNotice()).toBeNull();
    });

    it("re-checks for updates when the desktop refresh button is clicked", async () => {
        vi.mocked(loadTasks).mockResolvedValue([]);
        const log: string[] = [];
        const controller = makeController(async () => null, memoryStorage(), log);
        const { getByTestId } = renderWithUpdate(controller);
        await waitFor(() => expect(getByTestId("update-pill")).toBeTruthy());
        expect(log.filter((url) => url === "/api/bazaar/getUpdatedPackage")).toHaveLength(1);

        await fireEvent.click(getByTestId("refresh-button"));
        await waitFor(() =>
            expect(log.filter((url) => url === "/api/bazaar/getUpdatedPackage")).toHaveLength(2)
        );
    });

    it("stays hidden without an update and in mobile layout shows the mobile pill", async () => {
        vi.mocked(loadTasks).mockResolvedValue([]);
        const hidden = createPluginUpdateController({
            currentVersion: "1.5.7",
            frontend: "desktop",
            transport: async () => ({ plugins: [] }),
            storage: memoryStorage()
        });
        const desktop = render(KanbanTab, {
            props: { app: APP, onOpenSettings: vi.fn(), update: hidden }
        });
        await waitFor(() => expect(desktop.getByTestId("open-settings")).toBeTruthy());
        await tick();
        expect(desktop.queryByTestId("update-pill")).toBeNull();
        expect(desktop.getByTestId("open-settings").previousElementSibling?.getAttribute("data-testid")).not.toBe("update-pill");
        desktop.unmount();

        const mobileController = makeController(async () => null);
        const mobileRender = render(KanbanTab, {
            props: { app: APP, onOpenSettings: vi.fn(), mobile: true, onClose: vi.fn(), update: mobileController }
        });
        await waitFor(() => expect(mobileRender.getByTestId("mobile-update-pill")).toBeTruthy());
        const pill = mobileRender.getByTestId("mobile-update-pill") as HTMLButtonElement;
        expect(pill.textContent?.trim()).toBe("更新 v1.5.7");
        expect(pill.getAttribute("aria-label")).toBe("更新到 v1.5.7");
        expect(pill.previousElementSibling?.getAttribute("data-testid")).toBe("mobile-layout-toggle");
        expect(pill.nextElementSibling?.getAttribute("data-testid")).toBe("mobile-settings");
    });
});

describe("KanbanTab privacy tasks", () => {
    class FakePrivacyPlugin implements PrivacyPluginLike {
        readonly files = new Map<string, any>();
        async loadData(name: string): Promise<any> {
            return this.files.has(name) ? JSON.parse(JSON.stringify(this.files.get(name))) : "";
        }
        async saveData(name: string, data: any): Promise<any> {
            this.files.set(name, JSON.parse(JSON.stringify(data)));
            return { code: 0 };
        }
        async removeData(name: string): Promise<any> {
            this.files.delete(name);
            return { code: 0 };
        }
    }

    let plugin: FakePrivacyPlugin;

    async function seedPrivacyRecord(): Promise<void> {
        plugin.files.set(
            "privacy.json",
            await createPrivacyRecord("secret1", { iterations: 1000 })
        );
    }

    function enablePrivacy(on: boolean): void {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            dailyNoteNotebook: "nb",
            privacyEnabled: on
        });
    }

    beforeEach(() => {
        plugin = new FakePrivacyPlugin();
        configurePrivacyStore(plugin);
        resetPrivacySession();
        vi.mocked(confirm).mockReset();
        systemVerifyMock.checkSystemVerifyAvailability.mockReset();
        systemVerifyMock.checkSystemVerifyAvailability.mockResolvedValue("unsupported");
        systemVerifyMock.verifyWithSystem.mockReset();
        systemVerifyMock.verifyWithSystem.mockResolvedValue({ status: "unavailable" });
        delete (window as any).require;
    });

    afterEach(() => {
        configurePrivacyStore(null);
        resetPrivacySession();
        settingsStore.set({ ...DEFAULT_SETTINGS });
        delete (window as any).require;
        document.body.querySelectorAll(".privacy-dialog-host").forEach((el) => el.remove());
    });

    it("asks to unlock before opening a locked private task, then opens its detail", async () => {
        await seedPrivacyRecord();
        enablePrivacy(true);
        const priv = task({
            private: true,
            title: "去医院复查报告",
            description: "秘密描述"
        });
        vi.mocked(loadTasks).mockResolvedValue([priv]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        expect(getByTestId("card-lock-t1")).toBeTruthy();
        expect(getByTestId("task-t1").textContent).toContain("去医＊＊＊报告");

        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() =>
            expect(document.body.querySelector('[data-testid="privacy-unlock-dialog"]')).not.toBeNull()
        );
        // No detail opened and no logs requested while locked.
        expect(queryByTestId("detail-title-input")).toBeNull();
        expect(loadLogs).not.toHaveBeenCalled();

        // Wrong password keeps the dialog open.
        const input = document.body.querySelector<HTMLInputElement>(
            '[data-testid="privacy-unlock-input"]'
        )!;
        await fireEvent.input(input, { target: { value: "wrong-pw" } });
        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-submit"]')!);
        await waitFor(() =>
            expect(document.body.querySelector('[data-testid="privacy-unlock-error"]')).not.toBeNull()
        );
        expect(queryByTestId("detail-title-input")).toBeNull();

        // Right password unlocks the session and continues with the normal open path.
        await fireEvent.input(input, { target: { value: "secret1" } });
        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-submit"]')!);
        await waitFor(() => expect(getByTestId("detail-title-input")).toBeTruthy());
        expect(loadLogs).toHaveBeenCalledWith("t1");
        expect(get(privacySession).unlocked).toBe(true);
        expect(document.body.querySelector('[data-testid="privacy-unlock-dialog"]')).toBeNull();
        await waitFor(() => expect(getByTestId("card-unlocked-t1")).toBeTruthy());
    });

    it("opens nothing when the unlock dialog is cancelled", async () => {
        await seedPrivacyRecord();
        enablePrivacy(true);
        vi.mocked(loadTasks).mockResolvedValue([task({ private: true })]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() =>
            expect(document.body.querySelector('[data-testid="privacy-unlock-cancel"]')).not.toBeNull()
        );
        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-cancel"]')!);
        expect(queryByTestId("detail-title-input")).toBeNull();
        expect(loadLogs).not.toHaveBeenCalled();
        expect(get(privacySession).unlocked).toBe(false);
    });

    it("shows the lock-now button while unlocked and locks everything, closing a private drawer", async () => {
        enablePrivacy(true);
        unlockPrivacySession();
        vi.mocked(loadTasks).mockResolvedValue([
            task({ private: true, title: "去医院复查报告" })
        ]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        expect(getByTestId("card-unlocked-t1")).toBeTruthy();
        expect(getByTestId("privacy-lock-now")).toBeTruthy();

        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-title-input")).toBeTruthy());
        expect(document.body.querySelector('[data-testid="privacy-unlock-dialog"]')).toBeNull();

        await fireEvent.click(getByTestId("privacy-lock-now"));
        await waitFor(() => expect(queryByTestId("detail-title-input")).toBeNull());
        expect(get(privacySession).unlocked).toBe(false);
        expect(showMessage).toHaveBeenCalledWith("已上锁", 3000);
        await waitFor(() => expect(getByTestId("card-lock-t1")).toBeTruthy());
        expect(queryByTestId("privacy-lock-now")).toBeNull();
    });

    it("re-locks the session when the board unmounts (closing / refreshing the panel)", async () => {
        enablePrivacy(true);
        unlockPrivacySession();
        vi.mocked(loadTasks).mockResolvedValue([
            task({ private: true, title: "去医院复查报告" })
        ]);

        const { getByTestId, unmount } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await waitFor(() => expect(getByTestId("privacy-lock-now")).toBeTruthy());
        expect(get(privacySession).unlocked).toBe(true);

        unmount();
        expect(get(privacySession)).toEqual({ unlocked: false, failures: 0, cooldownUntil: 0 });
    });

    it("hides the lock-now button without private tasks", async () => {
        enablePrivacy(true);
        unlockPrivacySession();
        vi.mocked(loadTasks).mockResolvedValue([task({ title: "普通任务" })]);
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        expect(queryByTestId("privacy-lock-now")).toBeNull();
    });

    it("creates a task private from the new-task dialog and shows the locked card at once, without confirm or drawer", async () => {
        enablePrivacy(true);
        const created = task({ id: "created", title: "去医院复查报告", private: true });
        vi.mocked(createTask).mockResolvedValue(created);
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(get(taskState).loading).toBe(false));

        await fireEvent.click(getByTestId("create-button"));
        await fireEvent.input(getByTestId("title-input"), { target: { value: "去医院复查报告" } });
        await fireEvent.click(getByTestId("create-private"));
        expect((getByTestId("create-private") as HTMLInputElement).checked).toBe(true);
        await fireEvent.click(getByTestId("submit-button"));

        await waitFor(() =>
            expect(createTask).toHaveBeenCalledWith(
                "nb",
                expect.objectContaining({ title: "去医院复查报告", private: true })
            )
        );
        // 1.7.0 semantics: marking private applies directly — no confirm dialog.
        expect(confirm).not.toHaveBeenCalled();
        // No second write through setTaskPrivate; the drawer does not open on its own.
        expect(setTaskPrivate).not.toHaveBeenCalled();
        expect(queryByTestId("detail-title-input")).toBeNull();
        await waitFor(() => expect(getByTestId("card-lock-created")).toBeTruthy());
        expect(getByTestId("task-created").textContent).toContain("去医＊＊＊报告");
    });

    it("creates a task private when the session is unlocked and shows the unlocked badge", async () => {
        enablePrivacy(true);
        unlockPrivacySession();
        const created = task({ id: "created", title: "去医院复查报告", private: true });
        vi.mocked(createTask).mockResolvedValue(created);
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(get(taskState).loading).toBe(false));

        await fireEvent.click(getByTestId("create-button"));
        await fireEvent.input(getByTestId("title-input"), { target: { value: "去医院复查报告" } });
        await fireEvent.click(getByTestId("create-private"));
        await fireEvent.click(getByTestId("submit-button"));

        await waitFor(() => expect(createTask).toHaveBeenCalledWith("nb", expect.objectContaining({ private: true })));
        await waitFor(() => expect(getByTestId("card-unlocked-created")).toBeTruthy());
        expect(queryByTestId("card-lock-created")).toBeNull();
        expect(queryByTestId("detail-title-input")).toBeNull();
    });

    it("does not mark the created task private when the master switch is off (no checkbox, private stripped)", async () => {
        enablePrivacy(false);
        const created = task({ id: "created", title: "写周报" });
        vi.mocked(createTask).mockResolvedValue(created);
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(get(taskState).loading).toBe(false));

        await fireEvent.click(getByTestId("create-button"));
        expect(queryByTestId("create-private")).toBeNull();
        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.click(getByTestId("submit-button"));

        await waitFor(() => expect(createTask).toHaveBeenCalledWith("nb", {
            title: "写周报",
            start: todayStr(),
            end: "",
            priority: "2",
            description: ""
        }));
        expect("private" in vi.mocked(createTask).mock.calls.at(-1)![1]).toBe(false);
        expect(queryByTestId("card-lock-created")).toBeNull();
        expect(getByTestId("task-created")).toBeTruthy();
    });

    it("double-click quick-add in the todo column opens the same dialog with the private checkbox", async () => {
        enablePrivacy(true);
        const created = task({ id: "created", title: "快速添加隐私任务", private: true });
        vi.mocked(createTask).mockResolvedValue(created);
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(get(taskState).loading).toBe(false));

        const columnBody = getByTestId("column-todo").querySelector(".kanban-column-body");
        expect(columnBody).not.toBeNull();
        await fireEvent.dblClick(columnBody!);
        await waitFor(() => expect(getByTestId("create-task-form")).toBeTruthy());
        await fireEvent.input(getByTestId("title-input"), { target: { value: "快速添加隐私任务" } });
        await fireEvent.click(getByTestId("create-private"));
        await fireEvent.click(getByTestId("submit-button"));

        await waitFor(() =>
            expect(createTask).toHaveBeenCalledWith(
                "nb",
                expect.objectContaining({ title: "快速添加隐私任务", private: true })
            )
        );
        expect(confirm).not.toHaveBeenCalled();
        expect(queryByTestId("detail-title-input")).toBeNull();
        await waitFor(() => expect(getByTestId("card-lock-created")).toBeTruthy());
    });

    it("strips an already-private input when the master switch turns off before submit", async () => {
        enablePrivacy(true);
        const created = task({ id: "created", title: "写周报" });
        vi.mocked(createTask).mockResolvedValue(created);
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(get(taskState).loading).toBe(false));
        await fireEvent.click(getByTestId("create-button"));
        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.click(getByTestId("create-private"));

        // The master switch goes off while the dialog is open (another window / settings panel).
        enablePrivacy(false);
        await waitFor(() => expect(queryByTestId("create-private")).toBeNull());
        // The draft survives the settings update; the hidden checkbox no longer marks the task.
        expect((getByTestId("title-input") as HTMLInputElement).value).toBe("写周报");
        await fireEvent.click(getByTestId("submit-button"));

        await waitFor(() => expect(createTask).toHaveBeenCalledWith("nb", expect.objectContaining({ title: "写周报" })));
        expect("private" in vi.mocked(createTask).mock.calls.at(-1)![1]).toBe(false);
    });

    it("creates a task normally when the master switch is on but the box is left unchecked", async () => {
        enablePrivacy(true);
        const created = task({ id: "created", title: "写周报" });
        vi.mocked(createTask).mockResolvedValue(created);
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(get(taskState).loading).toBe(false));

        await fireEvent.click(getByTestId("create-button"));
        expect((getByTestId("create-private") as HTMLInputElement).checked).toBe(false);
        await fireEvent.input(getByTestId("title-input"), { target: { value: "写周报" } });
        await fireEvent.click(getByTestId("submit-button"));

        await waitFor(() => expect(createTask).toHaveBeenCalledWith("nb", expect.objectContaining({ title: "写周报" })));
        expect("private" in vi.mocked(createTask).mock.calls.at(-1)![1]).toBe(false);
        expect(queryByTestId("card-lock-created")).toBeNull();
    });

    it("marks a task private from its detail without any confirm dialog and closes the drawer while the session is locked", async () => {
        enablePrivacy(true);
        const base = task({ title: "去医院复查报告", description: "秘密描述" });
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskPrivate).mockImplementation(async (target, isPrivate) =>
            isPrivate ? { ...target, private: true } : (() => {
                const { private: _dropped, ...rest } = target;
                return rest;
            })()
        );

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-title-input")).toBeTruthy());
        expect(getByTestId("privacy-mark")).toBeTruthy();
        expect(queryByTestId("privacy-unmark")).toBeNull();

        await fireEvent.click(getByTestId("privacy-mark"));
        await waitFor(() =>
            expect(setTaskPrivate).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }), true)
        );
        // 1.7.0 §23.5.1 / AC-36: no confirmation dialog — the mark applies directly.
        expect(confirm).not.toHaveBeenCalled();
        // Locked session: the mark takes effect at once — the drawer closes and the card locks.
        await waitFor(() => expect(queryByTestId("detail-title-input")).toBeNull());
        expect(showMessage).toHaveBeenCalledWith("已设为隐私任务", 3000);
        await waitFor(() => expect(getByTestId("card-lock-t1")).toBeTruthy());
    });

    it("keeps the drawer open when marking a task private while unlocked, then allows unmarking (confirm kept, AC-37)", async () => {
        enablePrivacy(true);
        unlockPrivacySession();
        const base = task({ title: "去医院复查报告", description: "秘密描述" });
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(confirm).mockImplementation((_title, _text, ok) => {
            ok?.({} as never);
        });
        vi.mocked(setTaskPrivate).mockImplementation(async (target, isPrivate) =>
            isPrivate ? { ...target, private: true } : (() => {
                const { private: _dropped, ...rest } = target;
                return rest;
            })()
        );

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-title-input")).toBeTruthy());

        await fireEvent.click(getByTestId("privacy-mark"));
        await waitFor(() => expect(getByTestId("privacy-unmark")).toBeTruthy());
        expect(confirm).not.toHaveBeenCalled();
        // Unlocked: the task stays open and shows the unlocked badge on the card.
        expect(getByTestId("detail-title-input")).toBeTruthy();
        await waitFor(() => expect(getByTestId("card-unlocked-t1")).toBeTruthy());

        await fireEvent.click(getByTestId("privacy-unmark"));
        expect(confirm).toHaveBeenCalledWith(
            "取消隐私任务",
            "取消后该任务恢复正常显示，不再锁定。",
            expect.any(Function)
        );
        await waitFor(() =>
            expect(setTaskPrivate).toHaveBeenLastCalledWith(
                expect.objectContaining({ id: "t1", private: true }),
                false
            )
        );
        expect(showMessage).toHaveBeenCalledWith("已取消隐私任务", 3000);
        await waitFor(() => expect(queryByTestId("card-unlocked-t1")).toBeNull());
        expect(getByTestId("detail-title-input")).toBeTruthy();
        expect(getByTestId("privacy-mark")).toBeTruthy();
    });

    it("keeps the task private when the unmark confirmation is declined", async () => {
        enablePrivacy(true);
        unlockPrivacySession();
        const base = task({ title: "去医院复查报告", private: true, description: "秘密描述" });
        vi.mocked(loadTasks).mockResolvedValue([base]);
        // The confirm mock declines by never invoking its callback.
        vi.mocked(confirm).mockImplementation(() => undefined);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-title-input")).toBeTruthy());

        await fireEvent.click(getByTestId("privacy-unmark"));
        expect(confirm).toHaveBeenCalledWith(
            "取消隐私任务",
            "取消后该任务恢复正常显示，不再锁定。",
            expect.any(Function)
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(setTaskPrivate).not.toHaveBeenCalled();
        expect(showMessage).not.toHaveBeenCalledWith("已取消隐私任务", 3000);
        expect(getByTestId("privacy-unmark")).toBeTruthy();
        expect(queryByTestId("privacy-mark")).toBeNull();
    });

    it("hides the privacy buttons while the master switch is off", async () => {
        vi.mocked(loadTasks).mockResolvedValue([task({ private: true })]);
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("detail-title-input")).toBeTruthy());
        expect(queryByTestId("privacy-mark")).toBeNull();
        expect(queryByTestId("privacy-unmark")).toBeNull();
    });

    it("shows the 🔒 解锁 toolbar button while locked with a private task and unlocks through the dialog, swapping the slot", async () => {
        await seedPrivacyRecord();
        enablePrivacy(true);
        vi.mocked(loadTasks).mockResolvedValue([task({ private: true, title: "去医院复查报告" })]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        const button = await waitFor(() => getByTestId("privacy-unlock-now"));
        expect(button.textContent).toContain("解锁");
        expect(button.getAttribute("aria-label")).toBe("解锁隐私任务");
        expect(queryByTestId("privacy-lock-now")).toBeNull();

        await fireEvent.click(button);
        await waitFor(() =>
            expect(document.body.querySelector('[data-testid="privacy-unlock-input"]')).not.toBeNull()
        );
        await fireEvent.input(document.body.querySelector('[data-testid="privacy-unlock-input"]')!, {
            target: { value: "secret1" }
        });
        await fireEvent.click(document.body.querySelector('[data-testid="privacy-unlock-submit"]')!);
        await waitFor(() => expect(getByTestId("privacy-lock-now")).toBeTruthy());
        expect(queryByTestId("privacy-unlock-now")).toBeNull();
        expect(get(privacySession).unlocked).toBe(true);

        // Locking again swaps the slot back to 「🔒 解锁」.
        await fireEvent.click(getByTestId("privacy-lock-now"));
        await waitFor(() => expect(getByTestId("privacy-unlock-now")).toBeTruthy());
        expect(queryByTestId("privacy-lock-now")).toBeNull();
    });

    it("hides both toolbar buttons without private tasks or with the master switch off", async () => {
        enablePrivacy(true);
        vi.mocked(loadTasks).mockResolvedValue([task({ title: "普通任务" })]);
        const first = renderTab();
        await waitFor(() => expect(first.getByTestId("task-t1")).toBeTruthy());
        expect(first.queryByTestId("privacy-unlock-now")).toBeNull();
        expect(first.queryByTestId("privacy-lock-now")).toBeNull();
        first.unmount();

        enablePrivacy(false);
        vi.mocked(loadTasks).mockResolvedValue([task({ private: true, title: "去医院复查报告" })]);
        const second = renderTab();
        await waitFor(() => expect(second.getByTestId("task-t1")).toBeTruthy());
        expect(second.queryByTestId("privacy-unlock-now")).toBeNull();
        expect(second.queryByTestId("privacy-lock-now")).toBeNull();
    });

    it("one-tap: with an active binding and an available verifier, clicking 解锁 unlocks through the OS prompt without a dialog", async () => {
        await seedPrivacyRecord();
        (window as any).require = (moduleName: string) =>
            moduleName === "@electron/remote"
                ? {
                      safeStorage: {
                          isEncryptionAvailable: () => true,
                          encryptString: (plain: string) => Buffer.from(`enc:${plain}`, "utf8"),
                          decryptString: (payload: Uint8Array) => {
                              const text = Buffer.from(payload).toString("utf8");
                              if (!text.startsWith("enc:")) {
                                  throw new Error("unexpected ciphertext");
                              }
                              return text.slice(4);
                          }
                      }
                  }
                : undefined;
        await expect(savePrivacySystemVerify()).resolves.toBe(true);
        systemVerifyMock.checkSystemVerifyAvailability.mockResolvedValue("available");
        systemVerifyMock.verifyWithSystem.mockResolvedValue({ status: "ok" });
        enablePrivacy(true);
        vi.mocked(loadTasks).mockResolvedValue([task({ private: true, title: "去医院复查报告" })]);

        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        const button = await waitFor(() => getByTestId("privacy-unlock-now"));
        await fireEvent.click(button);

        await waitFor(() => expect(getByTestId("privacy-lock-now")).toBeTruthy());
        expect(systemVerifyMock.verifyWithSystem).toHaveBeenCalledWith("解锁隐私任务");
        expect(get(privacySession)).toEqual({ unlocked: true, failures: 0, cooldownUntil: 0 });
        expect(document.body.querySelector('[data-testid="privacy-unlock-dialog"]')).toBeNull();
        expect(queryByTestId("privacy-unlock-now")).toBeNull();
    });

    it("shows 🔒 解锁 as soon as a task is marked private while the session is locked", async () => {
        enablePrivacy(true);
        const base = task({ title: "去医院复查报告", description: "秘密描述" });
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(setTaskPrivate).mockImplementation(async (target, isPrivate) =>
            isPrivate ? { ...target, private: true } : (() => {
                const { private: _dropped, ...rest } = target;
                return rest;
            })()
        );
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        expect(queryByTestId("privacy-unlock-now")).toBeNull();

        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("privacy-mark")).toBeTruthy());
        await fireEvent.click(getByTestId("privacy-mark"));
        await waitFor(() => expect(getByTestId("privacy-unlock-now")).toBeTruthy());
        expect(queryByTestId("privacy-lock-now")).toBeNull();
    });

    it("hides the toolbar buttons again when the last private mark is removed", async () => {
        enablePrivacy(true);
        unlockPrivacySession();
        const base = task({ title: "去医院复查报告", private: true, description: "秘密描述" });
        vi.mocked(loadTasks).mockResolvedValue([base]);
        vi.mocked(confirm).mockImplementation((_title, _text, ok) => {
            ok?.({} as never);
        });
        vi.mocked(setTaskPrivate).mockImplementation(async (target, isPrivate) =>
            isPrivate ? { ...target, private: true } : (() => {
                const { private: _dropped, ...rest } = target;
                return rest;
            })()
        );
        const { getByTestId, queryByTestId } = renderTab();
        await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
        await waitFor(() => expect(getByTestId("privacy-lock-now")).toBeTruthy());

        await fireEvent.click(getByTestId("task-t1"));
        await waitFor(() => expect(getByTestId("privacy-unmark")).toBeTruthy());
        await fireEvent.click(getByTestId("privacy-unmark"));
        await waitFor(() => expect(queryByTestId("privacy-lock-now")).toBeNull());
        expect(queryByTestId("privacy-unlock-now")).toBeNull();
    });
});
