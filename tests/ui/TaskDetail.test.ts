import { act, fireEvent, render, waitFor } from "@testing-library/svelte";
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
    taskOpenMeeting: "打开会议"
});

interface DetailProps {
    task: Task;
    logs: LogEntry[];
    logsLoading: boolean;
    onClose: () => void;
    onSaveTitle: (title: string) => void;
    onSaveDescription: (text: string) => Promise<boolean> | boolean | void;
    onChangeStatus: (status: TaskStatus) => void;
    onChangeDates: (start: string, end: string) => void;
    onChangePriority: (priority: Priority) => void;
    onChangeProgress: (progress: number) => void;
    onChangeRemind?: (remind: string) => void;
    onAddLog: (text: string, images: string[]) => void;
    onAddLogImages?: (log: LogEntry, assets: string[]) => void;
    onDeleteLog?: (log: LogEntry) => void;
    onDeleteLogImage?: (log: LogEntry, imageId: string) => void;
    onRestoreLog?: (snapshot: { content: string; auto: boolean; images: string[] }) => void;
    onOpenSource: () => void;
    onDetach: () => void;
    onDelete: () => void;
    meetingLink?: { title: string; date: string } | null;
    onOpenMeeting?: () => void;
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

    it("adds a progress entry from non-empty text and clears the input", async () => {
        const onAddLog = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onAddLog }) });
        const input = getByTestId("log-input");

        await fireEvent.input(input, { target: { value: "新的进展" } });
        await fireEvent.click(getByTestId("add-log-button"));

        expect(onAddLog).toHaveBeenCalledWith("新的进展", []);
        expect((input as HTMLTextAreaElement).value).toBe("");
    });

    it("adds an image-only progress entry with the default log text", async () => {
        configureAssetUpload(async () => "assets/log.png");
        const onAddLog = vi.fn();
        const { getByTestId } = render(TaskDetail, { props: baseProps({ onAddLog }) });

        pasteFiles(getByTestId("log-input"), [imageFile()]);
        await flushPromises();
        expect(getByTestId("log-pending-thumb")).toBeTruthy();

        await fireEvent.click(getByTestId("add-log-button"));

        expect(onAddLog).toHaveBeenCalledWith("图片", ["assets/log.png"]);
        expect((getByTestId("log-input") as HTMLTextAreaElement).value).toBe("");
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

    it("autosaves a trimmed description on blur", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;

        await fireEvent.input(input, { target: { value: "  新的描述  " } });
        await fireEvent.blur(input);

        expect(onSaveDescription).toHaveBeenCalledWith("新的描述");
        expect(input.value).toBe("新的描述");
    });

    it("does not autosave an unchanged description on blur", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "现有描述" }),
                onSaveDescription
            })
        });

        await fireEvent.blur(getByTestId("detail-description-input"));

        expect(onSaveDescription).not.toHaveBeenCalled();
    });

    it("retries a description whose save reported failure", async () => {
        const onSaveDescription = vi.fn().mockResolvedValue(false);
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input");

        await fireEvent.input(input, { target: { value: "新的描述" } });
        await fireEvent.blur(input);
        await waitFor(() => expect(onSaveDescription).toHaveBeenCalledTimes(1));

        // The failed save did not advance the saved value, so a second blur
        // submits the same draft again.
        await flushPromises();
        await fireEvent.blur(input);
        await waitFor(() => expect(onSaveDescription).toHaveBeenCalledTimes(2));
        expect(onSaveDescription).toHaveBeenLastCalledWith("新的描述");
    });

    it("does not resave a description after a successful blur save", async () => {
        const onSaveDescription = vi.fn().mockResolvedValue(true);
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input");

        await fireEvent.input(input, { target: { value: "新的描述" } });
        await fireEvent.blur(input);
        await waitFor(() => expect(onSaveDescription).toHaveBeenCalledTimes(1));

        await flushPromises();
        await fireEvent.blur(input);
        expect(onSaveDescription).toHaveBeenCalledTimes(1);
    });

    it("does not save the description twice while a save is in flight", async () => {
        let resolveSave: (saved: boolean) => void = () => {};
        const onSaveDescription = vi.fn(
            (_text: string) =>
                new Promise<boolean>((resolve) => {
                    resolveSave = resolve;
                })
        );
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input");

        await fireEvent.input(input, { target: { value: "新的描述" } });
        await fireEvent.blur(input);
        await fireEvent.blur(input);

        expect(onSaveDescription).toHaveBeenCalledTimes(1);
        expect(onSaveDescription).toHaveBeenCalledWith("新的描述");

        await act(async () => {
            resolveSave(true);
            await flushPromises();
        });

        await fireEvent.blur(input);
        expect(onSaveDescription).toHaveBeenCalledTimes(1);
    });

    it("saves a trimmed description from the save button, not from Enter", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onSaveDescription })
        });
        const input = getByTestId("detail-description-input") as HTMLTextAreaElement;

        await fireEvent.input(input, { target: { value: "  新的描述  " } });
        // The description is multi-line: Enter must not submit it.
        await fireEvent.keyDown(input, { key: "Enter" });
        expect(onSaveDescription).not.toHaveBeenCalled();

        await fireEvent.click(getByTestId("save-description-button"));
        expect(onSaveDescription).toHaveBeenCalledWith("新的描述");
    });

    it("does not resubmit an unchanged description", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "现有描述" }),
                onSaveDescription
            })
        });

        await fireEvent.click(getByTestId("save-description-button"));

        expect(onSaveDescription).not.toHaveBeenCalled();
    });

    it("clears the description through the save button", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "现有描述" }),
                onSaveDescription
            })
        });

        await fireEvent.input(getByTestId("detail-description-input"), {
            target: { value: "   " }
        });
        await fireEvent.click(getByTestId("save-description-button"));

        expect(onSaveDescription).toHaveBeenCalledWith("");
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
        ).toBe("外部更新");
        expect(getAllByTestId("desc-thumb")).toHaveLength(1);
        expect(
            getAllByTestId("desc-thumb")[0].querySelector("img")?.getAttribute("src")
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

    it("edits a custom reminder time through the datetime input", async () => {
        const onChangeRemind = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ end: "2026-12-08", remind: "2026-12-08 10:30" }),
                onChangeRemind
            })
        });
        const select = getByTestId("detail-remind") as HTMLSelectElement;
        expect(select.value).toBe("custom");
        const input = getByTestId("detail-remind-custom") as HTMLInputElement;
        expect(input.value).toBe("2026-12-08T10:30");
        await fireEvent.change(input, { target: { value: "2026-12-08T11:45" } });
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
        const input = getByTestId("detail-remind-custom") as HTMLInputElement;
        expect(input.value).toBe("2026-12-05T09:00");

        await fireEvent.change(input, { target: { value: "2026-12-04T09:00" } });
        expect(onChangeRemind).not.toHaveBeenCalled();
        expect(getByTestId("detail-remind-error").textContent).toContain(
            "提醒时间不能早于开始日期"
        );

        await fireEvent.change(input, { target: { value: "2026-12-06T08:30" } });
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

    it("renders the description image area with a title, counter and empty hint", () => {
        const { getByTestId } = render(TaskDetail, { props: baseProps() });
        expect(getByTestId("desc-add-image")).toBeTruthy();
        expect(getByTestId("desc-image-count").textContent).toContain("图片 0");
        expect(getByTestId("desc-images-title").textContent).toContain("图片");
        expect(getByTestId("desc-images-empty").textContent).toContain("还没有图片");
    });

    it("uploads a pasted image into the image area without touching the text", async () => {
        configureAssetUpload(async () => "assets/new.png");
        const { getByTestId, getAllByTestId } = render(TaskDetail, { props: baseProps() });
        const textarea = getByTestId("detail-description-input") as HTMLTextAreaElement;

        await fireEvent.input(textarea, { target: { value: "第一行" } });
        pasteFiles(textarea, [imageFile()]);
        await flushPromises();

        expect(textarea.value).toBe("第一行");
        expect(getAllByTestId("desc-thumb")).toHaveLength(1);
        expect(getByTestId("desc-image-count").textContent).toContain("图片 1");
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

    it("deletes a description image from its thumbnail and undoes at the original position", async () => {
        const { getAllByTestId, getByTestId, queryAllByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "文字\n![](assets/a.png)\n![](assets/b.png)" })
            })
        });
        const textarea = getByTestId("detail-description-input") as HTMLTextAreaElement;
        expect(textarea.value).toBe("文字");
        expect(getAllByTestId("desc-thumb")).toHaveLength(2);

        await fireEvent.click(getAllByTestId("desc-thumb-remove")[0]);
        expect(textarea.value).toBe("文字");
        expect(queryAllByTestId("desc-thumb")).toHaveLength(1);
        expect(
            getAllByTestId("desc-thumb")[0].querySelector("img")?.getAttribute("src")
        ).toBe("/assets/b.png");
        expect(getByTestId("undo-notice")).toBeTruthy();

        await fireEvent.click(getByTestId("undo-button"));
        expect(
            getAllByTestId("desc-thumb").map((thumb) =>
                thumb.querySelector("img")?.getAttribute("src")
            )
        ).toEqual(["/assets/a.png", "/assets/b.png"]);
    });

    it("renders description text above a separate image row in the read-only view", () => {
        const { getAllByTestId, getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({
                    status: "done",
                    marker: "x",
                    description:
                        "说明\n![](assets/a.png)\n文字 ![](assets/b.png)"
                })
            })
        });

        const readonly = getByTestId("detail-description-readonly");
        expect(readonly.textContent).toContain("说明");
        expect(readonly.textContent).toContain("文字 ![](assets/b.png)");
        expect(readonly.textContent).not.toContain("assets/a.png");
        const images = getAllByTestId("desc-readonly-image");
        expect(images).toHaveLength(1);
        expect(images[0].querySelector("img")?.getAttribute("src")).toBe(
            "/assets/a.png"
        );
        const imageRow = getByTestId("desc-readonly-images");
        expect(
            readonly.compareDocumentPosition(imageRow) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it("opens the read-only lightbox at the clicked image and offers no delete", async () => {
        const { getAllByTestId, getByTestId, queryByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({
                    status: "done",
                    marker: "x",
                    description: "![](assets/a.png)\n![](assets/b.png)"
                })
            })
        });

        await fireEvent.click(getAllByTestId("desc-readonly-image")[1]);
        expect(getByTestId("lightbox-image").getAttribute("src")).toBe("/assets/b.png");
        expect(queryByTestId("lightbox-delete")).toBeNull();
    });

    it("accepts more than nine images in the description without a cap", async () => {
        const upload = vi.fn(async () => "assets/new.png");
        configureAssetUpload(upload);
        const eleven = Array.from({ length: 11 }, (_, i) => `![](assets/${i}.png)`).join("\n");
        const { getAllByTestId, getByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ description: eleven }) })
        });

        pasteFiles(getByTestId("detail-description-input"), [imageFile()]);
        await flushPromises();

        expect(upload).toHaveBeenCalledTimes(1);
        expect(getAllByTestId("desc-thumb")).toHaveLength(12);
        expect(getByTestId("desc-image-count").textContent).toContain("图片 12");
        expect(showMessage).not.toHaveBeenCalledWith(
            expect.stringContaining("最多"),
            5000,
            "error"
        );
    });

    it("counts description and progress images separately", () => {
        const logs = [
            {
                id: "l1",
                content: "带图进展",
                created: "",
                images: [
                    { id: "i1", asset: "assets/l1.png" },
                    { id: "i2", asset: "assets/l2.png" },
                    { id: "i3", asset: "assets/l3.png" }
                ]
            }
        ];
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "![](assets/a.png)\n![](assets/b.png)" }),
                logs
            })
        });

        expect(getByTestId("desc-image-count").textContent).toContain("图片 2");
        expect(getByTestId("log-image-count").textContent).toContain("图片 3");
    });

    it("counts a failed pending upload in its own area and drops it when removed", async () => {
        configureAssetUpload(async () => {
            throw new Error("boom");
        });
        const { getByTestId } = render(TaskDetail, { props: baseProps() });

        pasteFiles(getByTestId("detail-description-input"), [imageFile()]);
        await flushPromises();

        expect(getByTestId("desc-image-count").textContent).toContain("图片 1");
        expect(getByTestId("log-image-count").textContent).toContain("图片 0");

        await fireEvent.click(getByTestId("desc-pending-remove"));
        expect(getByTestId("desc-image-count").textContent).toContain("图片 0");
    });

    // The minimum height / stacking itself is CSS (jsdom applies no style
    // sheets); the real-device sweep measures the composer at 40 log entries.
    // Here we pin the structure the CSS relies on: toolbar first, strip after.
    it("renders existing description images after the add-image toolbar", () => {
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ task: task({ description: "![](assets/a.png)" }) })
        });
        const container = getByTestId("desc-images");
        const toolbar = container.querySelector(".task-image-toolbar") as HTMLElement;
        const strip = container.querySelector(".task-image-strip") as HTMLElement;

        expect(container.firstElementChild).toBe(toolbar);
        expect(
            toolbar.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it("splits a stored description into the text box and image area", () => {
        const { getAllByTestId, getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "说明\n![](assets/a.png)\n文字\n![](assets/b.png)" })
            })
        });
        const textarea = getByTestId("detail-description-input") as HTMLTextAreaElement;
        expect(textarea.value).toBe("说明\n文字");
        expect(textarea.value).not.toContain("![");
        expect(
            getAllByTestId("desc-thumb").map((thumb) =>
                thumb.querySelector("img")?.getAttribute("src")
            )
        ).toEqual(["/assets/a.png", "/assets/b.png"]);
    });

    it("saves the description with image references at the end", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "旧文字\n![](assets/a.png)" }),
                onSaveDescription
            })
        });
        const textarea = getByTestId("detail-description-input") as HTMLTextAreaElement;
        expect(textarea.value).toBe("旧文字");

        await fireEvent.input(textarea, { target: { value: "新文字" } });
        await fireEvent.blur(textarea);

        expect(onSaveDescription).toHaveBeenCalledWith("新文字\n![](assets/a.png)");
    });

    it("saves references only when the text is empty", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "文字\n![](assets/a.png)" }),
                onSaveDescription
            })
        });

        await fireEvent.input(getByTestId("detail-description-input"), {
            target: { value: "   " }
        });
        await fireEvent.click(getByTestId("save-description-button"));

        expect(onSaveDescription).toHaveBeenCalledWith("![](assets/a.png)");
    });

    it("migrates an interleaved description only when actually edited", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "第一段\n![](assets/a.png)\n第二段" }),
                onSaveDescription
            })
        });
        const textarea = getByTestId("detail-description-input") as HTMLTextAreaElement;
        expect(textarea.value).toBe("第一段\n第二段");

        // Opening (and blurring) an old task without edits must not rewrite it.
        await fireEvent.blur(textarea);
        expect(onSaveDescription).not.toHaveBeenCalled();

        await fireEvent.input(textarea, { target: { value: "第一段\n第二段改" } });
        await fireEvent.blur(textarea);
        expect(onSaveDescription).toHaveBeenCalledWith(
            "第一段\n第二段改\n![](assets/a.png)"
        );
    });

    it("keeps mixed lines with inline image references as text", async () => {
        const onSaveDescription = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({ description: "看这行 ![](assets/inline.png) 保留" }),
                onSaveDescription
            })
        });
        const textarea = getByTestId("detail-description-input") as HTMLTextAreaElement;
        expect(textarea.value).toBe("看这行 ![](assets/inline.png) 保留");
        expect(getByTestId("desc-images-empty")).toBeTruthy();

        await fireEvent.input(textarea, {
            target: { value: "看这行 ![](assets/inline.png) 保留！" }
        });
        await fireEvent.blur(textarea);
        expect(onSaveDescription).toHaveBeenCalledWith(
            "看这行 ![](assets/inline.png) 保留！"
        );
    });

    it("opens the description lightbox from a thumbnail", async () => {
        const { getAllByTestId, getByTestId } = render(TaskDetail, {
            props: baseProps({
                task: task({
                    description: "![](assets/a.png)\n![](assets/b.png)"
                })
            })
        });

        await fireEvent.click(getAllByTestId("desc-thumb")[1]);
        expect(getByTestId("lightbox-image").getAttribute("src")).toBe(
            "/assets/b.png"
        );
    });

    it("attaches a pasted image to the log composer and submits it with the text", async () => {
        configureAssetUpload(async () => "assets/log.png");
        const onAddLog = vi.fn();
        const { getByTestId } = render(TaskDetail, {
            props: baseProps({ onAddLog })
        });
        const logInput = getByTestId("log-input") as HTMLTextAreaElement;

        pasteFiles(logInput, [imageFile()]);
        await flushPromises();
        expect(getByTestId("log-pending-thumb")).toBeTruthy();

        await fireEvent.input(logInput, { target: { value: "新的进展" } });
        await fireEvent.click(getByTestId("add-log-button"));

        expect(onAddLog).toHaveBeenCalledWith("新的进展", ["assets/log.png"]);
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
