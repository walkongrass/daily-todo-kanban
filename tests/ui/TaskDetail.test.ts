import { act, fireEvent, render, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirm, showMessage } from "siyuan";

import { configureAssetUpload } from "@/api";

vi.mock("siyuan", () => ({ confirm: vi.fn(), showMessage: vi.fn() }));
import { setMessages } from "@/i18n";
import type { LogEntry } from "@/model/logs";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Priority, Task, TaskStatus } from "@/model/tasks";
import TaskDetail from "@/ui/TaskDetail.svelte";

setMessages({
    taskDetail: "任务详情",
    close: "关闭",
    title: "标题",
    startDate: "开始日期",
    endDate: "结束日期（可选）",
    status: "状态",
    priority: "优先级",
    columnTodo: "未开始",
    columnDoing: "进行中",
    columnDone: "已完成",
    columnCancelled: "已取消",
    priority0: "P0 高",
    priority1: "P1 中",
    priority2: "P2 低",
    description: "描述",
    descriptionPlaceholder: "添加描述…",
    saveDescription: "保存描述",
    progress: "进度",
    logs: "进展",
    noLogs: "暂无进展",
    loading: "加载中…",
    logPlaceholder: "写点什么…",
    logDisabled: "任务已完成或已取消，不能添加进展",
    addLog: "添加进展",
    showAllLogs: "展开全部动态（{count}）",
    showManualLogs: "只看我添加的",
    orderNewest: "最新在前",
    orderOldest: "最早在前",
    logSortLabel: "进展排序",
    openSource: "打开源日记",
    detach: "解除任务管理",
    delete: "删除任务",
    reminderLabel: "到期提醒",
    reminderNone: "不提醒",
    reminderAtDue: "到期当天 09:00",
    reminderDayBefore: "提前 1 天 09:00",
    reminderCustom: "自定义时间…",
    reminderNoEnd: "先设置结束日期后才能设置到期提醒",
    reminderScheduled: "将在 {time} 提醒你",
    reminderSent: "已提醒",
    reminderClosed: "已完成，提醒已关闭",
    imageAdd: "添加图片",
    imagePasteHint: "可直接粘贴截图",
    imageCount: "图片 {n}",
    imageUploading: "上传中…",
    imageUploadFailed: "上传失败",
    imageRetry: "重试",
    imageRemove: "移除",
    imageDelete: "删除图片",
    imageDeleted: "已删除图片",
    imageTypeError: "仅支持 PNG / JPG / WebP 图片，其他格式请先转换。",
    imageSizeError: "图片超过 5MB（当前 {size}MB），请压缩后再试。",
    imageUploadError: "图片上传失败，请检查网络后重试。",
    imageMissing: "图片不存在：{asset}",
    logImageAlt: "进展图片",
    logDelete: "删除",
    logDeleteTitle: "删除进展",
    logDeleteWithLabels: "",
    logDeleteWithImages: "该进展附有 {count} 张图片，将一起删除。",
    logDeleted: "已删除进展",
    logImagesUploading: "图片还在上传，稍等一下再记录。",
    logImagesFailed: "有图片上传失败，先重试或移除再记录。",
    logTextRequired: "先写一句进展或添加图片再记录。",
    logImageOnly: "图片",
    imageSourceDescription: "描述",
    imageSourceLog: "进展",
    taskFromMeeting: "来自会议：{title}（{date}）",
    taskOpenMeeting: "打开会议",
    meetingConclusionEdit: "编辑",
    meetingConclusionPreview: "预览",
    meetingConclusionPreviewEmpty: "还没有可预览的内容",
    meetingConclusionHint: "支持 Markdown；可直接粘贴或拖拽图片",
    meetingConclusionImagesNote: "点缩略图查看；可直接粘贴或拖拽图片",
    meetingConclusionDropImage: "松开上传图片",
    meetingConclusionDirty: "未保存",
    meetingConclusionSaved: "已保存",
    meetingSavingConclusion: "保存中…",
    meetingSaveFailed: "保存失败，请重试。",
    meetingDiscardTitle: "放弃未保存的修改？",
    markdownImagesUploadingSave: "图片还在上传，稍等一下再保存。",
    markdownImagesFailedSave: "有图片上传失败，先重试或移除再保存。",
    taskDiscardMessage: "描述或进展草稿尚未保存，关闭后将丢失。",
    logSubmitting: "记录中…",
    meetingToolbarHeading: "标题",
    meetingToolbarBold: "粗体",
    meetingToolbarItalic: "斜体",
    meetingToolbarBulletList: "无序列表",
    meetingToolbarOrderedList: "有序列表",
    meetingToolbarLink: "链接",
    meetingToolbarImage: "插入图片",
    meetingLinkText: "链接文字"
});

interface DetailProps {
    task: Task;
    logs: LogEntry[];
    logsLoading: boolean;
    onClose: () => void;
    onSaveTitle: (title: string) => void;
    onSaveDescription: (text: string) => Promise<string | false | void> | string | false | void;
    onChangeStatus: (status: TaskStatus) => void;
    onChangeDates: (start: string, end: string) => void;
    onChangePriority: (priority: Priority) => void;
    onChangeProgress: (progress: number) => void;
    onChangeRemind?: (remind: string) => void;
    onAddLog: (markdown: string) => Promise<boolean | void> | boolean | void;
    onAddLogImages?: (log: LogEntry, assets: string[]) => void;
    onDeleteLog?: (log: LogEntry) => void;
    onDeleteLogImage?: (log: LogEntry, imageId: string) => void;
    onRestoreLog?: (snapshot: { content: string; auto: boolean; images: string[]; body?: string }) => void;
    onOpenSource: () => void;
    onDetach: () => void;
    onDelete: () => void;
    meetingLink?: { title: string; date: string } | null;
    onOpenMeeting?: () => void;
    onDirtyChange?: (dirty: boolean) => void;
    mobile?: boolean;
}

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "写周报",
        start: "2026-12-05",
        end: "2026-12-08",
        status: "doing",
        priority: "1",
        created: "2026-12-05 10:00",
        docId: "doc-1",
        docDate: "2026-12-05",
        logCount: 2,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function logEntries(): LogEntry[] {
    return [
        { id: "l1", content: "调研竞品", created: "2026-12-05 11:00" },
        { id: "l2", content: "整理提纲", created: "2026-12-06 09:30" }
    ];
}

function flushPromises(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function baseProps(overrides: Partial<DetailProps> = {}): DetailProps {
    return {
        task: task(),
        logs: logEntries(),
        logsLoading: false,
        onClose: vi.fn(),
        onSaveTitle: vi.fn(),
        onSaveDescription: vi.fn(),
        onChangeStatus: vi.fn(),
        onChangeDates: vi.fn(),
        onChangePriority: vi.fn(),
        onChangeProgress: vi.fn(),
        onChangeRemind: vi.fn(),
        onAddLog: vi.fn(),
        onOpenSource: vi.fn(),
        onDetach: vi.fn(),
        onDelete: vi.fn(),
        ...overrides
    };
}

beforeEach(() => {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
});

describe("TaskDetail", () => {
    it("renders title, dates, status, priority and the progress timeline", () => {
        const { getByTestId, getAllByTestId, getByText } = render(TaskDetail, {
            props: baseProps()
        });

        expect((getByTestId("detail-title-input") as HTMLInputElement).value).toBe("写周报");
        expect((getByTestId("detail-start") as HTMLInputElement).value).toBe("2026-12-05");
        expect((getByTestId("detail-end") as HTMLInputElement).value).toBe("2026-12-08");
        expect((getByTestId("detail-status") as HTMLSelectElement).value).toBe("doing");
        expect((getByTestId("detail-priority") as HTMLSelectElement).value).toBe("1");

        expect(getAllByTestId("log-entry")).toHaveLength(2);
        expect(getByText("调研竞品")).toBeTruthy();
        expect(getByText("整理提纲")).toBeTruthy();
    });

    it("offers only no-reminder and custom without an end date", () => {
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ end: "" }) })
        });
        const select = getByTestId("detail-remind") as HTMLSelectElement;
        expect(select.disabled).toBe(false);
        expect(Array.from(select.options).map((option) => option.value)).toEqual([
            "none",
            "custom"
        ]);
    });

    it("sets the default 09:00 reminders from the select", async () => {
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onChangeRemind }) });
        const select = getByTestId("detail-remind") as HTMLSelectElement;
        expect(select.value).toBe("none");

        await fireEvent.change(select, { target: { value: "due" } });
        expect(onChangeRemind).toHaveBeenCalledWith("2026-12-08 09:00");

        await fireEvent.change(getByTestId("detail-remind"), {
            target: { value: "dayBefore" }
        });
        expect(onChangeRemind).toHaveBeenLastCalledWith("2026-12-07 09:00");

        await fireEvent.change(getByTestId("detail-remind"), {
            target: { value: "none" }
        });
        expect(onChangeRemind).toHaveBeenLastCalledWith("");
    });

    it("shows the scheduled hint and disables reminders for finished tasks", () => {
        const scheduled = render(TaskDetail, {
            props: baseProps({ task: task({ remind: "2026-12-08 09:00" }) })
        });
        expect(scheduled.getByTestId("detail-remind-hint").textContent).toContain(
            "2026-12-08 09:00"
        );
        expect((scheduled.getByTestId("detail-remind") as HTMLSelectElement).value).toBe(
            "due"
        );
        scheduled.unmount();

        const done = render(TaskDetail, {
            props: baseProps({
                task: task({ status: "done", marker: "x", remind: "2026-12-08 09:00" })
            })
        });
        expect((done.getByTestId("detail-remind") as HTMLSelectElement).disabled).toBe(
            true
        );
        expect(done.getByTestId("detail-remind-hint").textContent).toContain("已完成");
    });

    it("renders custom priority names", () => {
        settingsStore.set({
            ...DEFAULT_SETTINGS,
            priorityLabels: { "0": "紧急", "1": "高", "2": "普通" }
        });
        const { getByTestId } = render(TaskDetail, { props: baseProps() });
        const select = getByTestId("detail-priority") as HTMLSelectElement;

        expect(select.options[0].textContent).toBe("紧急");
        expect(select.options[1].textContent).toBe("高");
        expect(select.options[2].textContent).toBe("普通");
    });

    it("saves a non-empty title on Enter", async () => {
        const onSaveTitle = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onSaveTitle }) });
        const input = getByTestId("detail-title-input");

        await fireEvent.input(input, { target: { value: "新标题" } });
        await fireEvent.keyDown(input, { key: "Enter" });

        expect(onSaveTitle).toHaveBeenCalledWith("新标题");
    });

    it("does not save on Enter while an IME composition is active", async () => {
        const onSaveTitle = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onSaveTitle }) });
        const input = getByTestId("detail-title-input");

        await fireEvent.input(input, { target: { value: "新标题" } });
        // Enter confirming an IME candidate must not persist a half-composed
        // title, which would also block the later blur save.
        await fireEvent.keyDown(input, { key: "Enter", isComposing: true });

        expect(onSaveTitle).not.toHaveBeenCalled();
    });

    it("does not save on the legacy IME keyCode 229", async () => {
        const onSaveTitle = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onSaveTitle }) });
        const input = getByTestId("detail-title-input");

        await fireEvent.input(input, { target: { value: "新标题" } });
        await fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });

        expect(onSaveTitle).not.toHaveBeenCalled();
    });

    it("saves a non-empty title on blur", async () => {
        const onSaveTitle = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onSaveTitle }) });
        const input = getByTestId("detail-title-input");

        await fireEvent.input(input, { target: { value: "新标题" } });
        await fireEvent.blur(input);

        expect(onSaveTitle).toHaveBeenCalledWith("新标题");
    });

    it("does not save an empty or whitespace-only title", async () => {
        const onSaveTitle = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onSaveTitle }) });
        const input = getByTestId("detail-title-input");

        await fireEvent.input(input, { target: { value: "   " } });
        await fireEvent.keyDown(input, { key: "Enter" });
        await fireEvent.blur(input);

        expect(onSaveTitle).not.toHaveBeenCalled();
    });

    it("adds a rich progress entry and clears the editor after success", async () => {
        const onAddLog = vi.fn().mockResolvedValue(true);
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onAddLog }) });
        const input = getByTestId("log-input") as HTMLTextAreaElement;

        await fireEvent.input(input, { target: { value: "**新的进展**\n\n- 项一" } });
        await fireEvent.click(getByTestId("add-log-button"));

        await waitFor(() =>
            expect(onAddLog).toHaveBeenCalledWith("**新的进展**\n\n- 项一")
        );
        await waitFor(() =>
            expect((getByTestId("log-input") as HTMLTextAreaElement).value).toBe("")
        );
    });

    it("pastes an image into the log draft and submits the markdown with it", async () => {
        configureAssetUpload(async () => "assets/log.png");
        const onAddLog = vi.fn().mockResolvedValue(true);
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onAddLog }) });

        pasteFiles(getByTestId("log-input"), [imageFile()]);
        await waitFor(() => expect(getByTestId("log-compose-thumb")).toBeTruthy());

        await fireEvent.click(getByTestId("add-log-button"));

        await waitFor(() => expect(onAddLog).toHaveBeenCalledWith("![](assets/log.png)"));
        await waitFor(() =>
            expect((getByTestId("log-input") as HTMLTextAreaElement).value).toBe("")
        );
    });

    it("shows 记录中… while adding and keeps the draft when the add fails", async () => {
        let resolveAdd: (ok: boolean) => void = () => {};
        const onAddLog = vi.fn(
            () =>
                new Promise<boolean>((resolve) => {
                    resolveAdd = resolve;
                })
        );
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onAddLog }) });
        const input = getByTestId("log-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "失败了要保留" } });
        const button = getByTestId("add-log-button") as HTMLButtonElement;
        await fireEvent.click(button);
        await tick();
        expect(button.disabled).toBe(true);
        expect(button.textContent?.trim()).toBe("记录中…");
        await act(async () => {
            resolveAdd(false);
            await flushPromises();
        });
        expect(button.disabled).toBe(false);
        expect(input.value).toBe("失败了要保留");
    });

    it("does not add progress from empty text", async () => {
        const onAddLog = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onAddLog }) });

        await fireEvent.click(getByTestId("add-log-button"));

        expect(onAddLog).not.toHaveBeenCalled();
    });

    it("renders progress entries newest first", () => {
        const { getAllByTestId } = render(TaskDetail, {
            props: baseProps({ logs: logEntries() })
        });

        const entries = getAllByTestId("log-entry").map((entry) => entry.querySelector(".task-log-content")?.textContent);
        expect(entries).toEqual(["整理提纲", "调研竞品"]);
    });

    it("places the progress composer above the progress entries", () => {
        const { getByTestId, getAllByTestId } = render(TaskDetail, {
            props: baseProps()
        });
        const input = getByTestId("log-input");
        const firstEntry = getAllByTestId("log-entry")[0];

        expect(
            input.compareDocumentPosition(firstEntry) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it("shows only manual updates by default and expands to all updates", async () => {
        const logs: LogEntry[] = [
            { id: "l1", content: "手动一", created: "2026-12-05 11:00", auto: false },
            { id: "l2", content: "自动一", created: "2026-12-06 09:30", auto: true },
            { id: "l3", content: "手动二", created: "2026-12-07 10:00", auto: false }
        ];
        const { getAllByTestId, getByTestId, queryByText } = render(TaskDetail, {
            props: baseProps({ logs })
        });

        expect(getAllByTestId("log-entry").map((entry) => entry.querySelector(".task-log-content")?.textContent)).toEqual([
            "手动二",
            "手动一"
        ]);
        expect(queryByText("自动一")).toBeNull();

        await fireEvent.click(getByTestId("toggle-logs-button"));

        expect(getAllByTestId("log-entry").map((entry) => entry.querySelector(".task-log-content")?.textContent)).toEqual([
            "手动二",
            "自动一",
            "手动一"
        ]);

        await fireEvent.click(getByTestId("toggle-logs-button"));
        expect(queryByText("自动一")).toBeNull();
    });

    it("does not offer the all-updates toggle without automatic updates", () => {
        const { queryByTestId } = render(TaskDetail, { props: baseProps() });

        expect(queryByTestId("toggle-logs-button")).toBeNull();
    });

    it.each(["done", "cancelled"] as const)(
        "hides description save and the progress composer when the task is %s",
        (status) => {
            const { queryByTestId, queryByText, getByTestId } = render(TaskDetail, {
                props: baseProps({
                    task: task({ status, description: "现有描述" })
                })
            });

            expect(queryByTestId("detail-description-input")).toBeNull();
            expect(queryByTestId("save-description-button")).toBeNull();
            expect(queryByTestId("log-input")).toBeNull();
            expect(queryByTestId("add-log-button")).toBeNull();
            expect(queryByText("任务已完成或已取消，不能添加进展")).toBeNull();
            expect(getByTestId("detail-description-readonly").textContent).toContain(
                "现有描述"
            );
        }
    );

    it("keeps description and progress editing for an active task", () => {
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ status: "doing" }) })
        });

        expect(getByTestId("detail-description-input")).toBeTruthy();
        expect(getByTestId("save-description-button")).toBeTruthy();
        expect(getByTestId("log-input")).toBeTruthy();
        expect(getByTestId("add-log-button")).toBeTruthy();
    });

    it("restores description and progress editing when a finished task is reopened", async () => {
        const { queryByTestId, getByTestId, rerender } = render(TaskDetail, {
            props: baseProps({ task: task({ status: "done" }) })
        });
        expect(queryByTestId("detail-description-input")).toBeNull();
        expect(queryByTestId("add-log-button")).toBeNull();

        await rerender({ task: task({ status: "doing" }) });

        await waitFor(() => expect(getByTestId("detail-description-input")).toBeTruthy());
        expect(getByTestId("add-log-button")).toBeTruthy();
    });

    it("shows a loading state while logs are loading", () => {
        const { queryAllByTestId, getByText } = render(TaskDetail, {
            props: baseProps({ logsLoading: true })
        });

        expect(getByText("加载中…")).toBeTruthy();
        expect(queryAllByTestId("log-entry")).toHaveLength(0);
    });

    it("calls the action callbacks without confirming", async () => {
        const onOpenSource = vi.fn();
        const onDetach = vi.fn();
        const onDelete = vi.fn();
        const onClose = vi.fn();
        const { getByTestId, getByLabelText } = render(TaskDetail, {
            props: baseProps({ onOpenSource, onDetach, onDelete, onClose })
        });

        await fireEvent.click(getByTestId("open-source-button"));
        await fireEvent.click(getByTestId("detach-button"));
        await fireEvent.click(getByTestId("delete-button"));
        await fireEvent.click(getByLabelText("关闭"));

        expect(onOpenSource).toHaveBeenCalledTimes(1);
        expect(onDetach).toHaveBeenCalledTimes(1);
        expect(onDelete).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("emits status, priority and date changes", async () => {
        const onChangeStatus = vi.fn();
        const onChangePriority = vi.fn();
        const onChangeDates = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onChangeStatus, onChangePriority, onChangeDates })
        });

        await fireEvent.change(getByTestId("detail-status"), { target: { value: "done" } });
        expect(onChangeStatus).toHaveBeenCalledWith("done");

        await fireEvent.change(getByTestId("detail-priority"), { target: { value: "0" } });
        expect(onChangePriority).toHaveBeenCalledWith("0");

        await fireEvent.change(getByTestId("detail-start"), {
            target: { value: "2026-12-06" }
        });
        expect(onChangeDates).toHaveBeenCalledWith("2026-12-06", "2026-12-08");

        // The end date may be cleared; the container validates/moves it.
        await fireEvent.change(getByTestId("detail-end"), { target: { value: "" } });
        expect(onChangeDates).toHaveBeenCalledWith("2026-12-06", "");
    });

    it("renders the description and progress values", () => {
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ description: "现有描述", progress: 45 }) })
        });

        expect(
            (getByTestId("detail-description-input") as HTMLTextAreaElement).value
        ).toBe("现有描述");
        expect((getByTestId("detail-progress") as HTMLInputElement).value).toBe("45");
        expect(getByTestId("detail-progress-value").textContent).toContain("45%");
        expect(getByTestId("detail-progress").getAttribute("aria-label")).toBe("进度");
    });

    it("places the description directly under the title and before the dates", () => {
        const { getByTestId } = render(TaskDetail, { props: baseProps() });
        const title = getByTestId("detail-title-input");
        const description = getByTestId("detail-description-input");
        const start = getByTestId("detail-start");

        // The title and description share a tight group; the dates stay out.
        const group = title.closest(".task-detail-title-group");
        expect(group).not.toBeNull();
        expect(group?.children).toHaveLength(2);
        expect(group?.children[0]?.contains(title)).toBe(true);
        expect(group?.children[1]?.contains(description)).toBe(true);
        expect(group?.contains(start)).toBe(false);

        // Header -> title group -> the row holding the dates.
        const panel = title.closest(".task-detail");
        expect(panel?.querySelector(".task-detail-header")?.nextElementSibling).toBe(group);
        expect(group?.nextElementSibling?.contains(start)).toBe(true);

        // Title input, then the description textarea, then the start date.
        expect(
            title.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            description.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it("saves the description explicitly, not on blur, and applies the read-back", async () => {
        const onSaveDescription = vi.fn().mockResolvedValue("**规范化**");
        const { getByTestId, queryByTestId } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;

        await fireEvent.input(input, { target: { value: "  新的描述  " } });
        expect(getByTestId("description-dirty")).toBeTruthy();
        await fireEvent.blur(input);
        expect(onSaveDescription).not.toHaveBeenCalled();

        await fireEvent.click(getByTestId("save-description-button"));
        await waitFor(() => expect(onSaveDescription).toHaveBeenCalledWith("  新的描述  "));
        await waitFor(() => expect(input.value).toBe("**规范化**"));
        expect(queryByTestId("description-dirty")).toBeNull();
        expect(getByTestId("description-saved")).toBeTruthy();
    });

    it("clears the dirty flag and flashes saved when the readback equals the draft", async () => {
        const onSaveDescription = vi.fn().mockResolvedValue("普通描述\n\n第二段");
        const onClose = vi.fn();
        const { getByTestId, queryByTestId, container } = render(TaskDetail, {
            props: baseProps({ onSaveDescription, onClose })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "普通描述\n\n第二段" } });
        expect(getByTestId("description-dirty")).toBeTruthy();

        await fireEvent.click(getByTestId("save-description-button"));
        await waitFor(() => expect(onSaveDescription).toHaveBeenCalled());
        await waitFor(() => expect(queryByTestId("description-dirty")).toBeNull());
        expect(getByTestId("description-saved")).toBeTruthy();

        vi.mocked(confirm).mockClear();
        await fireEvent.click(container.querySelector(".task-detail-close") as HTMLElement);
        expect(confirm).not.toHaveBeenCalled();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("adopts a later external description update after a save without a prop catch-up", async () => {
        const onSaveDescription = vi.fn().mockResolvedValue("保存结果");
        const { getByTestId, queryByTestId, rerender } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新草稿" } });
        await fireEvent.click(getByTestId("save-description-button"));
        await waitFor(() => expect(input.value).toBe("保存结果"));
        expect(queryByTestId("description-dirty")).toBeNull();

        // The parent never echoed the save; a later real external edit must win.
        await rerender({ task: task({ description: "外部新值" }) });
        await waitFor(() => expect(input.value).toBe("外部新值"));
        expect((input as HTMLTextAreaElement).value).toBe("外部新值");
        expect(queryByTestId("description-dirty")).toBeNull();
    });

    it("does not resubmit an unchanged description", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId, queryByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "现有描述" }),
                onSaveDescription
            })
        });
        expect(queryByTestId("description-dirty")).toBeNull();
        await fireEvent.click(getByTestId("save-description-button"));
        expect(onSaveDescription).not.toHaveBeenCalled();
    });

    it("clears the description through the save button", async () => {
        const onSaveDescription = vi.fn().mockResolvedValue("");
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "现有描述" }),
                onSaveDescription
            })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "   " } });
        await fireEvent.click(getByTestId("save-description-button"));
        await waitFor(() => expect(onSaveDescription).toHaveBeenCalledWith("   "));
        await waitFor(() => expect(input.value).toBe(""));
    });

    it("keeps the draft and allows a retry when a description save reports failure", async () => {
        const onSaveDescription = vi
            .fn()
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce("保存好了");
        const { getByTestId, queryByTestId } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新的描述" } });
        await fireEvent.click(getByTestId("save-description-button"));
        await waitFor(() => expect(onSaveDescription).toHaveBeenCalledTimes(1));
        await flushPromises();
        expect(input.value).toBe("新的描述");
        expect(getByTestId("description-dirty")).toBeTruthy();

        await fireEvent.click(getByTestId("save-description-button"));
        await waitFor(() => expect(onSaveDescription).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(input.value).toBe("保存好了"));
        expect(queryByTestId("description-dirty")).toBeNull();
    });

    it("disables the save button while saving and ignores repeated clicks", async () => {
        let resolveSave: (value: string) => void = () => {};
        const onSaveDescription = vi.fn(
            () =>
                new Promise<string>((resolve) => {
                    resolveSave = resolve;
                })
        );
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新的描述" } });
        const button = getByTestId("save-description-button") as HTMLButtonElement;
        await fireEvent.click(button);
        await tick();
        expect(button.disabled).toBe(true);
        expect(button.textContent?.trim()).toBe("保存中…");
        await fireEvent.click(button);
        expect(onSaveDescription).toHaveBeenCalledTimes(1);
        await act(async () => {
            resolveSave("规范化后");
            await flushPromises();
        });
        await waitFor(() => expect(button.disabled).toBe(false));
        expect(button.textContent?.trim()).toBe("保存描述");
        expect(input.value).toBe("规范化后");
    });

    it("blocks saving while a description image is uploading or failed", async () => {
        configureAssetUpload(() => new Promise(() => {}));
        const onSaveDescription = vi.fn();
        const { getByTestId, unmount } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        await fireEvent.input(getByTestId("detail-description-input"), {
            target: { value: "描述" }
        });
        pasteFiles(getByTestId("detail-description-input"), [imageFile()]);
        await flushPromises();
        await fireEvent.click(getByTestId("save-description-button"));
        expect(onSaveDescription).not.toHaveBeenCalled();
        expect(showMessage).toHaveBeenCalledWith(
            "图片还在上传，稍等一下再保存。",
            5000,
            "error"
        );
        unmount();

        configureAssetUpload(async () => {
            throw new Error("offline");
        });
        const second = render(TaskDetail, { props: baseProps({ onSaveDescription }) });
        await fireEvent.input(second.getByTestId("detail-description-input"), {
            target: { value: "描述" }
        });
        pasteFiles(second.getByTestId("detail-description-input"), [imageFile()]);
        await waitFor(() =>
            expect(second.getByTestId("description-pending").textContent).toContain("上传失败")
        );
        vi.mocked(showMessage).mockClear();
        await fireEvent.click(second.getByTestId("save-description-button"));
        expect(onSaveDescription).not.toHaveBeenCalled();
        expect(showMessage).toHaveBeenCalledWith(
            "有图片上传失败，先重试或移除再保存。",
            5000,
            "error"
        );
    });

    it("confirms before closing with an unsaved description or a non-empty log draft", async () => {
        const onClose = vi.fn();
        const first = render(TaskDetail, { props: baseProps({ onClose }) });
        await fireEvent.input(first.getByTestId("detail-description-input"), {
            target: { value: "未保存描述" }
        });
        await fireEvent.click(first.container.querySelector(".task-detail-close") as HTMLElement);
        expect(onClose).not.toHaveBeenCalled();
        expect(confirm).toHaveBeenCalledWith(
            "放弃未保存的修改？",
            "描述或进展草稿尚未保存，关闭后将丢失。",
            expect.any(Function)
        );
        (vi.mocked(confirm).mock.calls[0][2] as () => void)();
        expect(onClose).toHaveBeenCalledTimes(1);

        first.unmount();
        vi.mocked(confirm).mockClear();
        onClose.mockClear();
        const second = render(TaskDetail, { props: baseProps({ onClose }) });
        await fireEvent.input(second.getByTestId("log-input"), {
            target: { value: "进展草稿" }
        });
        await fireEvent.click(second.container.querySelector(".task-detail-close") as HTMLElement);
        expect(onClose).not.toHaveBeenCalled();
        expect(confirm).toHaveBeenCalled();
        (vi.mocked(confirm).mock.calls[0][2] as () => void)();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("emits progress changes from the range input", async () => {
        const onChangeProgress = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ progress: 20 }),
                onChangeProgress
            })
        });

        await fireEvent.change(getByTestId("detail-progress"), {
            target: { value: "60" }
        });

        expect(onChangeProgress).toHaveBeenCalledWith(60);
        expect(getByTestId("detail-progress-value").textContent).toContain("60%");
    });

    it("shows 100 for a done task and keeps the slider draggable", () => {
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ status: "done", progress: 0 }) })
        });

        const range = getByTestId("detail-progress") as HTMLInputElement;
        expect(range.disabled).toBe(false);
        expect(range.value).toBe("100");
        expect(getByTestId("detail-progress-value").textContent).toContain("100%");
    });

    it("moves the status to done at 100% and back to doing below 100%", async () => {
        const onChangeProgress = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ status: "doing", progress: 40 }),
                onChangeProgress
            })
        });

        await fireEvent.change(getByTestId("detail-progress"), {
            target: { value: "100" }
        });

        expect(onChangeProgress).toHaveBeenCalledWith(100);
        expect(
            (getByTestId("detail-status") as HTMLSelectElement).value
        ).toBe("done");

        await fireEvent.change(getByTestId("detail-progress"), {
            target: { value: "60" }
        });

        expect(onChangeProgress).toHaveBeenLastCalledWith(60);
        expect(
            (getByTestId("detail-status") as HTMLSelectElement).value
        ).toBe("doing");
    });

    it("promotes a todo task to doing when progress is dragged above zero", async () => {
        const onChangeProgress = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ status: "todo", progress: 0 }),
                onChangeProgress
            })
        });

        await fireEvent.change(getByTestId("detail-progress"), {
            target: { value: "1" }
        });

        expect(onChangeProgress).toHaveBeenCalledWith(1);
        expect(
            (getByTestId("detail-status") as HTMLSelectElement).value
        ).toBe("doing");
    });

    it("syncs the description input when the description prop changes", async () => {
        const { getAllByTestId, getByTestId, rerender } = render(TaskDetail, {
            props: baseProps({ task: task({ description: "旧描述" }) })
        });

        await rerender({ task: task({ description: "外部更新\n![](assets/x.png)" }) });

        expect(
            (getByTestId("detail-description-input") as HTMLTextAreaElement).value
        ).toBe("外部更新\n![](assets/x.png)");
        expect(getAllByTestId("description-thumb")).toHaveLength(1);
        expect(
            getAllByTestId("description-thumb")[0].querySelector("img")?.getAttribute("src")
        ).toBe("/assets/x.png");
    });

    it("keeps an unsaved description draft when other task props update", async () => {
        const { getByTestId, rerender } = render(TaskDetail, {
            props: baseProps({ task: task({ description: "现有描述", progress: 10 }) })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;

        await fireEvent.input(input, { target: { value: "未保存的草稿" } });
        await rerender({ task: task({ description: "现有描述", progress: 70 }) });

        expect(input.value).toBe("未保存的草稿");
        expect((getByTestId("detail-progress") as HTMLInputElement).value).toBe("70");
    });
});

describe("progress ordering", () => {
    it("shows updates newest first by default and switches order", async () => {
        const { getAllByTestId, getByTestId } = render(TaskDetail, {
            props: baseProps()
        });
        const texts = () => getAllByTestId("log-entry").map((el) => el.querySelector(".task-log-content")?.textContent);
        expect(texts()).toEqual(["整理提纲", "调研竞品"]);

        await fireEvent.click(getByTestId("log-sort-asc"));
        expect(texts()).toEqual(["调研竞品", "整理提纲"]);
        expect(getByTestId("log-sort-asc").getAttribute("aria-pressed")).toBe(
            "true"
        );

        await fireEvent.click(getByTestId("log-sort-desc"));
        expect(texts()).toEqual(["整理提纲", "调研竞品"]);
    });

    it("hides the sort switch with fewer than two visible updates", () => {
        const { queryByTestId } = render(TaskDetail, {
            props: baseProps({
                logs: [logEntries()[0]],
                task: task({ logCount: 1 })
            })
        });
        expect(queryByTestId("log-sort-desc")).toBeNull();
    });

    it("sorts automatic updates together with manual ones after expanding", async () => {
        const entries: LogEntry[] = [
            { id: "l1", content: "手动一", created: "1" },
            { id: "a1", content: "自动一", created: "2", auto: true },
            { id: "a2", content: "自动二", created: "3", auto: true }
        ];
        const { getAllByTestId, getByTestId, queryByTestId } = render(
            TaskDetail,
            {
                props: baseProps({ logs: entries, task: task({ logCount: 3 }) })
            }
        );
        expect(getAllByTestId("log-entry").map((el) => el.querySelector(".task-log-content")?.textContent)).toEqual([
            "手动一"
        ]);
        expect(queryByTestId("log-sort-desc")).toBeNull();

        await fireEvent.click(getByTestId("toggle-logs-button"));
        expect(getAllByTestId("log-entry").map((el) => el.querySelector(".task-log-content")?.textContent)).toEqual([
            "自动二",
            "自动一",
            "手动一"
        ]);

        await fireEvent.click(getByTestId("log-sort-asc"));
        expect(getAllByTestId("log-entry").map((el) => el.querySelector(".task-log-content")?.textContent)).toEqual([
            "手动一",
            "自动一",
            "自动二"
        ]);
    });
});

describe("TaskDetail reminder editing", () => {
    it("changes an existing preset reminder to another preset", async () => {
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ end: "2026-12-08", remind: "2026-12-08 09:00" }),
                onChangeRemind
            })
        });
        const select = getByTestId("detail-remind") as HTMLSelectElement;
        expect(select.value).toBe("due");
        await fireEvent.change(select, { target: { value: "dayBefore" } });
        expect(onChangeRemind).toHaveBeenCalledWith("2026-12-07 09:00");
    });

    it("edits a custom reminder time through the date and time fields", async () => {
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ end: "2026-12-08", remind: "2026-12-08 10:30" }),
                onChangeRemind
            })
        });
        const select = getByTestId("detail-remind") as HTMLSelectElement;
        expect(select.value).toBe("custom");
        expect((getByTestId("detail-remind-date") as HTMLInputElement).value).toBe("2026-12-08");
        expect((getByTestId("detail-remind-time") as HTMLInputElement).value).toBe("10:30");
        await fireEvent.change(getByTestId("detail-remind-time"), {
            target: { value: "11:45" }
        });
        expect(onChangeRemind).toHaveBeenCalledWith("2026-12-08 11:45");
    });
});

describe("TaskDetail any-time reminders", () => {
    it("defaults a custom reminder to start 09:00 and rejects earlier times", async () => {
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ start: "2026-12-05", end: "" }),
                onChangeRemind
            })
        });
        await fireEvent.change(getByTestId("detail-remind"), {
            target: { value: "custom" }
        });
        const dateInput = getByTestId("detail-remind-date") as HTMLInputElement;
        const timeInput = getByTestId("detail-remind-time") as HTMLInputElement;
        expect(dateInput.value).toBe("2026-12-05");
        expect(timeInput.value).toBe("09:00");

        await fireEvent.change(dateInput, { target: { value: "2026-12-04" } });
        expect(onChangeRemind).not.toHaveBeenCalled();
        expect(getByTestId("detail-remind-error").textContent).toContain(
            "提醒时间不能早于开始日期"
        );

        await fireEvent.change(dateInput, { target: { value: "2026-12-06" } });
        await fireEvent.change(timeInput, { target: { value: "08:30" } });
        expect(onChangeRemind).toHaveBeenCalledWith("2026-12-06 08:30");
    });

    it("blocks a start date change that would precede the reminder and offers to clear it", async () => {
        const onChangeDates = vi.fn();
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({
                    start: "2026-12-05",
                    end: "2026-12-10",
                    remind: "2026-12-06 09:00"
                }),
                onChangeDates,
                onChangeRemind
            })
        });
        const startInput = getByTestId("detail-start") as HTMLInputElement;
        await fireEvent.change(startInput, { target: { value: "2026-12-07" } });

        expect(onChangeDates).not.toHaveBeenCalled();
        expect(startInput.value).toBe("2026-12-05");
        expect(vi.mocked(confirm)).toHaveBeenCalled();
        const confirmCallback = vi.mocked(confirm).mock.calls[0][2] as () => void;
        confirmCallback();
        expect(onChangeRemind).toHaveBeenCalledWith("");
        expect(onChangeDates).toHaveBeenCalledWith("2026-12-07", "2026-12-10");
    });

    it("recomputes a preset reminder when the end date changes", async () => {
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({
                    start: "2026-12-05",
                    end: "2026-12-10",
                    remind: "2026-12-10 09:00"
                }),
                onChangeRemind
            })
        });
        await fireEvent.change(getByTestId("detail-end"), {
            target: { value: "2026-12-11" }
        });
        expect(onChangeRemind).toHaveBeenCalledWith("2026-12-11 09:00");
    });
});

describe("TaskDetail calendar fields (v1.7.4)", () => {
    it("uses no native date or datetime-local inputs (AC-69-1)", async () => {
        const { container, getByTestId } = render(TaskDetail, { props: baseProps() });
        expect(container.querySelector('input[type="date"]')).toBeNull();
        expect(container.querySelector('input[type="datetime-local"]')).toBeNull();
        await fireEvent.change(getByTestId("detail-remind"), { target: { value: "custom" } });
        expect(container.querySelector('input[type="date"]')).toBeNull();
        expect(container.querySelector('input[type="datetime-local"]')).toBeNull();
        expect(getByTestId("detail-remind-time").getAttribute("type")).toBe("time");
    });

    it("picks a start date from the calendar popover and reports the new dates (AC-69-18)", async () => {
        const onChangeDates = vi.fn();
        const { getByTestId, queryByTestId } = render(TaskDetail, {
            props: baseProps({ onChangeDates })
        });
        await fireEvent.click(getByTestId("detail-start"));
        expect(getByTestId("cal-popover")).toBeTruthy();
        expect(getByTestId("cal-day-2026-12-05").getAttribute("data-kind")).toBe("weekend");
        await fireEvent.click(getByTestId("cal-day-2026-12-04"));
        expect(queryByTestId("cal-popover")).toBeNull();
        expect((getByTestId("detail-start") as HTMLInputElement).value).toBe("2026-12-04");
        expect(onChangeDates).toHaveBeenCalledWith("2026-12-04", "2026-12-08");
    });

    it("disables custom reminder dates before the start date", async () => {
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ start: "2026-12-05", end: "2026-12-08" }),
                onChangeRemind
            })
        });
        await fireEvent.change(getByTestId("detail-remind"), { target: { value: "custom" } });
        await fireEvent.click(getByTestId("detail-remind-date"));
        expect((getByTestId("cal-day-2026-12-04") as HTMLButtonElement).disabled).toBe(true);
        expect((getByTestId("cal-day-2026-12-05") as HTMLButtonElement).disabled).toBe(false);
    });
});

describe("TaskDetail end-date reminder conflict", () => {
    it("uses the end-date copy when a recomputed preset falls before the start", async () => {
        const onChangeDates = vi.fn();
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({
                    start: "2026-12-05",
                    end: "2026-12-10",
                    remind: "2026-12-09 09:00"
                }),
                onChangeDates,
                onChangeRemind
            })
        });
        await fireEvent.change(getByTestId("detail-end"), {
            target: { value: "2026-12-05" }
        });

        expect(onChangeDates).not.toHaveBeenCalled();
        const [title, body] = vi.mocked(confirm).mock.calls[0] as [string, string, () => void];
        expect(title).toContain("提醒时间早于新的开始日期");
        expect(body).toContain("结束日期变更");
        (vi.mocked(confirm).mock.calls[0][2] as () => void)();
        expect(onChangeRemind).toHaveBeenCalledWith("");
        expect(onChangeDates).toHaveBeenCalledWith("2026-12-05", "2026-12-05");
    });
});

function imageFile(type = "image/png", name = "shot.png"): File {
    return new File([new Uint8Array(8)], name, { type });
}

function pasteFiles(element: Element, files: File[]): Event {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
        value: {
            items: files.map((file) => ({
                kind: "file",
                type: file.type,
                getAsFile: () => file
            }))
        }
    });
    element.dispatchEvent(event);
    return event;
}

describe("TaskDetail image support", () => {
    beforeEach(() => {
        configureAssetUpload(null);
        vi.mocked(showMessage).mockClear();
        vi.mocked(confirm).mockClear();
    });

    it("renders the description editor with toolbar, toggle and image strip", () => {
        const { getByTestId, getAllByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ description: "![](assets/a.png)" }) })
        });
        expect(getByTestId("detail-description-input")).toBeTruthy();
        expect(getByTestId("description-toolbar").getAttribute("role")).toBe("toolbar");
        expect(getByTestId("description-tool-bold")).toBeTruthy();
        expect(getByTestId("description-mode-edit")).toBeTruthy();
        expect(getByTestId("description-mode-preview")).toBeTruthy();
        expect(getByTestId("description-images")).toBeTruthy();
        expect(getByTestId("description-image-count").textContent).toBe("图片 1");
        expect(getAllByTestId("description-thumb")).toHaveLength(1);
    });

    it("previews the description markdown through Lute", async () => {
        vi.stubGlobal("Lute", {
            New: () => ({ Md2HTML: (markdown: string) => `<p><strong>${markdown}</strong></p>` })
        });
        try {
            const { getByTestId } = render(TaskDetail, {
                props: baseProps()
            });
            await fireEvent.input(getByTestId("detail-description-input"), {
                target: { value: "粗体" }
            });
            await fireEvent.click(getByTestId("description-mode-preview"));
            await tick();
            const preview = getByTestId("description-preview");
            expect(preview.hidden).toBe(false);
            expect(preview.innerHTML).toContain("<strong>粗体</strong>");
            await fireEvent.click(getByTestId("description-mode-edit"));
            await tick();
            expect(
                (getByTestId("detail-description-input") as HTMLTextAreaElement).value
            ).toBe("粗体");
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("uploads a pasted image into the description draft at the caret", async () => {
        configureAssetUpload(async () => "assets/new.png");
        const { getByTestId, getAllByTestId } = render(TaskDetail, {
            props: baseProps()
        });
        const textarea = getByTestId("detail-description-input") as HTMLTextAreaElement;

        await fireEvent.input(textarea, { target: { value: "第一行" } });
        textarea.focus();
        textarea.setSelectionRange(3, 3);
        pasteFiles(textarea, [imageFile()]);

        await waitFor(() => expect(getAllByTestId("description-thumb")).toHaveLength(1));
        expect(textarea.value).toBe("第一行\n![](assets/new.png)");
    });

    it("does not intercept a clipboard without image files", async () => {
        const upload = vi.fn(async () => "assets/new.png");
        configureAssetUpload(upload);
        const { getByTestId } = render(TaskDetail, { props: baseProps() });
        const textarea = getByTestId("detail-description-input");

        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", {
            value: { items: [{ kind: "string", type: "text/plain" }] }
        });
        textarea.dispatchEvent(event);
        await flushPromises();

        expect(event.defaultPrevented).toBe(false);
        expect(upload).not.toHaveBeenCalled();
    });

    it("rejects a non-image file with the type message", async () => {
        const upload = vi.fn(async () => "assets/x.png");
        configureAssetUpload(upload);
        const { getByTestId } = render(TaskDetail, { props: baseProps() });

        pasteFiles(getByTestId("detail-description-input"), [
            imageFile("image/gif", "x.gif")
        ]);
        await flushPromises();

        expect(upload).not.toHaveBeenCalled();
        expect(showMessage).toHaveBeenCalledWith(
            "仅支持 PNG / JPG / WebP 图片，其他格式请先转换。",
            5000,
            "error"
        );
    });

    it("removes a description image reference from the strip", async () => {
        const { getByTestId, getAllByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "![](assets/a.png)\n![二](assets/b.png)" })
            })
        });
        await fireEvent.click(getAllByTestId("description-thumb-remove")[0]);
        await tick();
        expect(
            (getByTestId("detail-description-input") as HTMLTextAreaElement).value
        ).toBe("![二](assets/b.png)");
        expect(getByTestId("description-image-count").textContent).toBe("图片 1");
    });

    it("shows the missing-image note when a description thumbnail fails to load", async () => {
        const { container, getByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ description: "![](assets/gone.png)" }) })
        });
        const img = container.querySelector(".md-thumb-open img") as HTMLImageElement;
        await fireEvent.error(img);
        await tick();
        expect(getByTestId("description-thumb").textContent).toContain(
            "图片不存在：assets/gone.png"
        );
    });

    it("opens the description lightbox from a thumbnail with no delete action", async () => {
        const { getByTestId, queryByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ description: "![图](assets/a.png)" }) })
        });
        await fireEvent.click(getByTestId("description-thumb"));
        await tick();
        const lightbox = getByTestId("image-lightbox");
        expect(lightbox.textContent).toContain("描述");
        expect(queryByTestId("lightbox-delete")).toBeNull();
    });

    it("renders a finished task's description read-only as rendered markdown", async () => {
        vi.stubGlobal("Lute", {
            New: () => ({
                Md2HTML: () =>
                    '<p>渲染出的描述</p><img src="/assets/d.png" alt="图">'
            })
        });
        try {
            const { getByTestId, queryByTestId } = render(TaskDetail, {
                props: baseProps({
                    task: task({
                        status: "done",
                        progress: 100,
                        description: "描述 ![图](assets/d.png)"
                    })
                })
            });
            expect(queryByTestId("detail-description-input")).toBeNull();
            expect(queryByTestId("description-toolbar")).toBeNull();
            const readonly = getByTestId("detail-description-readonly");
            expect(readonly.textContent).toContain("渲染出的描述");
            await fireEvent.click(readonly.querySelector("img") as HTMLImageElement);
            await tick();
            const lightbox = getByTestId("image-lightbox");
            expect(lightbox.textContent).toContain("描述");
            expect(getByTestId("lightbox-image").getAttribute("src")).toBe("/assets/d.png");
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("renders a rich progress entry with its body and only whole-entry actions", async () => {
        const logs: LogEntry[] = [
            {
                id: "r1",
                content: "2026-12-07 14:30",
                created: "",
                body: "**结论**\n\n![](assets/r.png)",
                parts: []
            }
        ];
        const { getByTestId } = render(TaskDetail, { props: baseProps({ logs }) });
        const entry = getByTestId("log-entry");
        expect(entry.querySelector('[data-testid="log-add-image"]')).toBeNull();
        expect(entry.querySelector('[data-testid="log-thumb-remove"]')).toBeNull();
        expect(entry.querySelector('[data-testid="log-delete"]')).toBeTruthy();
        expect(entry.textContent).toContain("2026-12-07 14:30");
        expect(getByTestId("log-rich-body").textContent).toContain("**结论**");
    });

    it("renders rich log body images through Lute with log-rich test ids", async () => {
        vi.stubGlobal("Lute", {
            New: () => ({
                Md2HTML: (markdown: string) =>
                    `<p>${markdown.replace(/\*\*/g, "")}</p><img src="/assets/r.png" alt="">`
            })
        });
        try {
            const logs: LogEntry[] = [
                {
                    id: "r1",
                    content: "2026-12-07 14:30",
                    created: "",
                    body: "**结论**\n\n![](assets/r.png)",
                    parts: []
                }
            ];
            const { getByTestId } = render(TaskDetail, { props: baseProps({ logs }) });
            expect(getByTestId("log-rich-body").textContent).toContain("结论");
            expect(getByTestId("log-rich-image")).toBeTruthy();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("blocks submitting while an image is still uploading", async () => {
        configureAssetUpload(() => new Promise(() => {}));
        const onAddLog = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onAddLog })
        });

        pasteFiles(getByTestId("log-input"), [imageFile()]);
        await flushPromises();
        await fireEvent.input(getByTestId("log-input"), {
            target: { value: "进展" }
        });
        await fireEvent.click(getByTestId("add-log-button"));

        expect(onAddLog).not.toHaveBeenCalled();
        expect(showMessage).toHaveBeenCalledWith(
            "图片还在上传，稍等一下再记录。",
            5000,
            "error"
        );
    });

    it("shows at most three log thumbnails with a +N overflow and opens the lightbox at the fourth", async () => {
        const logs = [
            {
                id: "l1",
                content: "带图日志",
                created: "",
                images: [
                    { id: "i1", asset: "assets/1.png" },
                    { id: "i2", asset: "assets/2.png" },
                    { id: "i3", asset: "assets/3.png" },
                    { id: "i4", asset: "assets/4.png" }
                ]
            }
        ];
        const { getAllByTestId, getByTestId } = render(TaskDetail, {
            props: baseProps({ logs })
        });

        expect(getAllByTestId("log-thumb")).toHaveLength(3);
        expect(getByTestId("log-thumb-more").textContent).toContain("+1");

        await fireEvent.click(getByTestId("log-thumb-more"));
        expect(getByTestId("lightbox-image").getAttribute("src")).toBe(
            "/assets/4.png"
        );
    });

    it("deletes a log entry with images after confirmation and can undo", async () => {
        const onDeleteLog = vi.fn();
        const onRestoreLog = vi.fn();
        const logs = [
            {
                id: "l1",
                content: "带图日志",
                created: "",
                images: [{ id: "i1", asset: "assets/1.png" }]
            }
        ];
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ logs, onDeleteLog, onRestoreLog })
        });

        await fireEvent.click(getByTestId("log-delete"));
        expect(confirm).toHaveBeenCalled();
        const callback = vi.mocked(confirm).mock.calls[0][2] as () => void;
        await act(() => {
            callback();
        });
        expect(onDeleteLog).toHaveBeenCalledWith(logs[0]);

        await fireEvent.click(getByTestId("undo-button"));
        expect(onRestoreLog).toHaveBeenCalledWith({
            content: "带图日志",
            auto: false,
            images: ["assets/1.png"]
        });
    });

    it("deletes a log without images without confirmation", async () => {
        const onDeleteLog = vi.fn();
        const logs = [{ id: "l1", content: "无图日志", created: "" }];
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ logs, onDeleteLog })
        });

        await fireEvent.click(getByTestId("log-delete"));
        expect(confirm).not.toHaveBeenCalled();
        expect(onDeleteLog).toHaveBeenCalledWith(logs[0]);
    });

    it("deletes a single log image and undoes it as an append", async () => {
        const onDeleteLogImage = vi.fn();
        const onAddLogImages = vi.fn();
        const logs = [
            {
                id: "l1",
                content: "带图",
                created: "",
                images: [{ id: "i1", asset: "assets/1.png" }]
            }
        ];
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ logs, onDeleteLogImage, onAddLogImages })
        });

        await fireEvent.click(getByTestId("log-thumb-remove"));
        expect(onDeleteLogImage).toHaveBeenCalledWith(logs[0], "i1");

        await fireEvent.click(getByTestId("undo-button"));
        expect(onAddLogImages).toHaveBeenCalledWith(logs[0], ["assets/1.png"]);
    });
});


describe("meeting backlink", () => {
    it("shows the source meeting and opens it", () => {
        const onOpenMeeting = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: {
                ...baseProps(),
                meetingLink: { title: "周会", date: "2026-12-11" },
                onOpenMeeting
            }
        });
        expect(getByTestId("task-meeting-link").textContent).toContain("周会");
        fireEvent.click(getByTestId("task-open-meeting"));
        expect(onOpenMeeting).toHaveBeenCalled();
    });
});

describe("TaskDetail mobile layout", () => {
    it("renders full-screen on mobile and keeps the desktop drawer otherwise", () => {
        const desktop = render(TaskDetail, { props: baseProps() });
        expect(
            desktop.container.querySelector(".task-detail")?.classList.contains("is-mobile")
        ).toBe(false);
        desktop.unmount();

        const mobile = render(TaskDetail, { props: baseProps({ mobile: true }) });
        expect(
            mobile.container.querySelector(".task-detail")?.classList.contains("is-mobile")
        ).toBe(true);
    });
});
