import { fireEvent, render, waitFor, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirm, showMessage } from "siyuan";

vi.mock("siyuan", () => ({ confirm: vi.fn(), showMessage: vi.fn() }));

import { setMessages } from "@/i18n";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";
import MeetingDetail from "@/ui/MeetingDetail.svelte";

setMessages(
    {
        close: "关闭",
        imageDelete: "删除图片",
        imageCount: "图片 {n}",
        imageUploading: "上传中…",
        imageUploadFailed: "上传失败",
        imageRetry: "重试",
        imageRemove: "移除",
        imageTypeError: "仅支持 PNG / JPG / WebP 图片，其他格式请先转换。",
        imageSizeError: "图片超过 5MB（当前 {size}MB），请压缩后再试。",
        imageMissing: "图片不存在：{asset}",
        meetingUpcoming: "未开始",
        meetingOngoing: "进行中",
        meetingPending: "待补结论",
        meetingRecorded: "已记录结论",
        meetingCancelled: "已取消",
        meetingRemoved: "已从日历移除",
        meetingRescheduled: "已改期",
        meetingUnrecordedHint: "这场会议还没记录结论",
        meetingConclusionHeading: "结论",
        meetingSaveConclusion: "保存结论",
        meetingConclusionEdit: "编辑",
        meetingConclusionPreview: "预览",
        meetingConclusionPlaceholder: "记录会议结论、决定…",
        meetingConclusionPreviewEmpty: "还没有可预览的内容",
        meetingConclusionHint: "支持 Markdown；可直接粘贴或拖拽图片",
        meetingConclusionImagesNote: "点缩略图查看；可直接粘贴或拖拽图片",
        meetingConclusionDropImage: "松开上传图片",
        meetingConclusionDirty: "未保存",
        meetingConclusionSaved: "已保存",
        meetingSavingConclusion: "保存中…",
        meetingSaveFailed: "保存失败，请重试。",
        meetingDiscardTitle: "放弃未保存的修改？",
        meetingDiscardMessage: "结论有未保存的修改，关闭后将丢失。",
        meetingToolbarHeading: "标题",
        meetingToolbarBold: "粗体",
        meetingToolbarItalic: "斜体",
        meetingToolbarBulletList: "无序列表",
        meetingToolbarOrderedList: "有序列表",
        meetingToolbarLink: "链接",
        meetingToolbarImage: "插入图片",
        meetingLinkText: "链接文字",
        imageSourceConclusion: "结论",
        meetingActionsHeading: "行动项",
        meetingAddAction: "添加行动项",
        meetingActionPlaceholder: "输入行动项…",
        meetingConvertAction: "转为任务",
        meetingConverted: "已转任务",
        meetingOpenSource: "打开日记",
        meetingLocation: "地点",
        meetingAttendees: "参与人",
        meetingSource: "来源",
        meetingTime: "时间",
        meetingUntitled: "（无标题会议）",
        meetingAllDay: "全天"
    },
    "zh-CN"
);

afterEach(() => {
    vi.mocked(confirm).mockReset();
    vi.mocked(showMessage).mockReset();
});

const NOW = new Date(2026, 11, 11, 12, 0, 0);

function event(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
    return {
        accountId: "a1",
        calendarHref: "https://cal.example/dav/c1/",
        uid: "uid-1",
        recurrenceId: "",
        href: "https://cal.example/dav/c1/e1.ics",
        date: "2026-12-11",
        start: "2026-12-11 10:00",
        end: "2026-12-11 11:00",
        allDay: false,
        title: "周会",
        location: "Room 1",
        attendees: ["Alice", "Bob"],
        status: "confirmed",
        rrule: "",
        ...overrides
    };
}

function stored(overrides: Partial<StoredMeeting> = {}): StoredMeeting {
    return {
        blockId: "c1",
        docId: "doc-1",
        titleBlockId: "title",
        event: event(),
        hasConclusion: false,
        reschedulePending: false,
        actionItems: [],
        ...overrides
    };
}

function props(overrides: Record<string, unknown> = {}) {
    return {
        open: true,
        meeting: stored(),
        now: NOW,
        conclusion: "手写结论",
        sourceLabel: "工作 · 工作日历",
        onClose: vi.fn(),
        onSaveConclusion: vi.fn(),
        onAddAction: vi.fn(),
        onConvertAction: vi.fn(),
        onToggleActionTask: vi.fn(),
        onOpenSource: vi.fn(),
        ...overrides
    };
}

describe("MeetingDetail", () => {
    it("renders nothing while closed", () => {
        const { queryByTestId } = render(MeetingDetail, {
            props: props({ open: false })
        });
        expect(queryByTestId("meeting-detail")).toBeNull();
    });

    it("shows read-only metadata and the conclusion loaded from the note", async () => {
        const { getByTestId, getByText } = render(MeetingDetail, { props: props() });
        expect(getByTestId("meeting-detail").textContent).toContain("周会");
        expect(getByTestId("meeting-detail").textContent).toContain("工作 · 工作日历");
        expect(getByTestId("meeting-detail").textContent).toContain("Room 1");
        expect((getByTestId("meeting-conclusion-input") as HTMLTextAreaElement).value).toBe(
            "手写结论"
        );
        await fireEvent.click(getByTestId("meeting-attendees-toggle"));
        expect(getByText("Alice")).toBeTruthy();
        expect(getByText("Bob")).toBeTruthy();
    });

    it("stays editable before the meeting starts", async () => {
        const onSaveConclusion = vi.fn();
        const onAddAction = vi.fn();
        const { getByTestId, queryByTestId } = render(MeetingDetail, {
            props: props({
                now: new Date(2026, 11, 11, 9, 0, 0),
                onSaveConclusion,
                onAddAction
            })
        });
        expect(queryByTestId("meeting-not-started")).toBeNull();
        expect(queryByTestId("meeting-unrecorded")).toBeNull();
        expect(getByTestId("meeting-detail").textContent).toContain("未开始");
        expect((getByTestId("meeting-conclusion-input") as HTMLTextAreaElement).disabled).toBe(false);
        expect((getByTestId("meeting-save-conclusion") as HTMLButtonElement).disabled).toBe(false);
        expect((getByTestId("meeting-action-input") as HTMLInputElement).disabled).toBe(false);
        expect((getByTestId("meeting-add-action") as HTMLButtonElement).disabled).toBe(false);

        const conclusion = getByTestId("meeting-conclusion-input") as HTMLTextAreaElement;
        await fireEvent.input(conclusion, { target: { value: "会前结论" } });
        fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() =>
            expect(onSaveConclusion).toHaveBeenCalledWith("c1", "会前结论")
        );

        const action = getByTestId("meeting-action-input") as HTMLInputElement;
        await fireEvent.input(action, { target: { value: "会前发议程" } });
        await fireEvent.click(getByTestId("meeting-add-action"));
        await tick();
        expect(onAddAction).toHaveBeenCalledWith("c1", "会前发议程");
    });

    it("saves the edited conclusion", async () => {
        const onSaveConclusion = vi.fn();
        const { getByTestId } = render(MeetingDetail, {
            props: props({ onSaveConclusion })
        });
        const input = getByTestId("meeting-conclusion-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新结论" } });
        fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() =>
            expect(onSaveConclusion).toHaveBeenCalledWith("c1", "新结论")
        );
    });

    it("prompts for a missing conclusion only after the meeting ended", () => {
        const pending = render(MeetingDetail, { props: props() });
        expect(pending.getByTestId("meeting-unrecorded")).toBeTruthy();
        const recorded = render(MeetingDetail, {
            props: props({ meeting: stored({ hasConclusion: true }) })
        });
        expect(within(recorded.container).queryByTestId("meeting-unrecorded")).toBeNull();
    });

    it("shows removed and rescheduled notes", () => {
        const { getByTestId } = render(MeetingDetail, {
            props: {
                ...props(),
                meeting: stored({
                    event: event({ status: "removed" }),
                    reschedulePending: true
                })
            }
        });
        expect(getByTestId("meeting-removed-note").textContent).toContain("已从日历移除");
        expect(getByTestId("meeting-rescheduled-note").textContent).toContain("已改期");
    });

    it("converts a plain action item and toggles a converted task", async () => {
        const onConvertAction = vi.fn();
        const onToggleActionTask = vi.fn();
        const meeting = stored({
            actionItems: [
                { id: "a1", text: "准备材料", taskId: null, done: false },
                { id: "t1", text: "跟进接口", taskId: "t1", done: false }
            ]
        });
        const { getByTestId } = render(MeetingDetail, {
            props: props({ meeting, onConvertAction, onToggleActionTask })
        });
        expect(getByTestId("meeting-action-a1").textContent).toContain("准备材料");
        fireEvent.click(getByTestId("meeting-convert-a1"));
        expect(onConvertAction).toHaveBeenCalledWith("c1", "a1");

        const checkbox = getByTestId("meeting-action-t1").querySelector(
            "input[type=checkbox]"
        ) as HTMLInputElement;
        await fireEvent.change(checkbox, { target: { checked: true } });
        expect(onToggleActionTask).toHaveBeenCalledWith("t1", true);
    });

    it("adds an action item and clears the input", async () => {
        const onAddAction = vi.fn();
        const { getByTestId } = render(MeetingDetail, { props: props({ onAddAction }) });
        const input = getByTestId("meeting-action-input") as HTMLInputElement;
        await fireEvent.input(input, { target: { value: "写纪要" } });
        await fireEvent.click(getByTestId("meeting-add-action"));
        await tick();
        expect(onAddAction).toHaveBeenCalledWith("c1", "写纪要");
        expect(input.value).toBe("");
    });

    it("closes and opens the source note", () => {
        const onClose = vi.fn();
        const onOpenSource = vi.fn();
        const { getByTestId } = render(MeetingDetail, {
            props: props({ onClose, onOpenSource })
        });
        const close = getByTestId("meeting-close");
        // Same wording as the task detail close button.
        expect(close.textContent?.trim()).toBe("关闭");
        expect(close.getAttribute("aria-label")).toBe("关闭");
        fireEvent.click(close);
        expect(onClose).toHaveBeenCalled();
        fireEvent.click(getByTestId("meeting-open-source"));
        expect(onOpenSource).toHaveBeenCalledWith("c1");
    });
});

describe("MeetingDetail mobile layout", () => {
    it("renders full-screen on mobile and keeps the desktop drawer otherwise", () => {
        const desktop = render(MeetingDetail, { props: props() });
        expect(
            desktop.container.querySelector(".meeting-detail")?.classList.contains("is-mobile")
        ).toBe(false);
        desktop.unmount();

        const mobile = render(MeetingDetail, { props: props({ mobile: true }) });
        expect(
            mobile.container.querySelector(".meeting-detail")?.classList.contains("is-mobile")
        ).toBe(true);
    });
});

describe("MeetingDetail rich conclusion editing", () => {
    it("mounts the rich editor under the meeting-conclusion test ids", () => {
        const { getByTestId } = render(MeetingDetail, { props: props() });
        expect(getByTestId("meeting-conclusion-toolbar").getAttribute("role")).toBe("toolbar");
        expect(getByTestId("meeting-conclusion-tool-bold")).toBeTruthy();
        expect(getByTestId("meeting-conclusion-tool-image")).toBeTruthy();
        expect(getByTestId("meeting-conclusion-mode-edit")).toBeTruthy();
        expect(getByTestId("meeting-conclusion-mode-preview")).toBeTruthy();
        expect(getByTestId("meeting-conclusion-file-input")).toBeTruthy();
        expect(getByTestId("meeting-conclusion-preview")).toBeTruthy();
    });

    it("marks the draft unsaved, saves, shows the normalized read-back and flashes saved", async () => {
        const onSaveConclusion = vi.fn(async () => "**规范化**");
        const onDirtyChange = vi.fn();
        const { getByTestId, queryByTestId } = render(MeetingDetail, {
            props: props({ conclusion: "旧结论", onSaveConclusion, onDirtyChange })
        });
        const input = getByTestId("meeting-conclusion-input") as HTMLTextAreaElement;
        expect(queryByTestId("meeting-conclusion-dirty")).toBeNull();
        await fireEvent.input(input, { target: { value: "新草稿" } });
        await tick();
        expect(getByTestId("meeting-conclusion-dirty").textContent).toBe("未保存");
        expect(onDirtyChange).toHaveBeenLastCalledWith(true);

        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() => expect(input.value).toBe("**规范化**"));
        await tick();
        expect(onSaveConclusion).toHaveBeenCalledWith("c1", "新草稿");
        expect(queryByTestId("meeting-conclusion-dirty")).toBeNull();
        expect(getByTestId("meeting-conclusion-saved").textContent).toBe("已保存");
        expect(onDirtyChange).toHaveBeenLastCalledWith(false);
        await waitFor(
            () => expect(queryByTestId("meeting-conclusion-saved")).toBeNull(),
            { timeout: 3500 }
        );
    });

    it("disables the save button while saving and ignores repeated clicks", async () => {
        let resolveSave: (value: string) => void = () => undefined;
        const onSaveConclusion = vi.fn(
            () =>
                new Promise<string>((resolve) => {
                    resolveSave = resolve;
                })
        );
        const { getByTestId } = render(MeetingDetail, {
            props: props({ conclusion: "原结论", onSaveConclusion })
        });
        const input = getByTestId("meeting-conclusion-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "改" } });
        const button = getByTestId("meeting-save-conclusion") as HTMLButtonElement;
        await fireEvent.click(button);
        await tick();
        expect(button.disabled).toBe(true);
        expect(button.textContent?.trim()).toBe("保存中…");
        await fireEvent.click(button);
        expect(onSaveConclusion).toHaveBeenCalledTimes(1);
        resolveSave("改");
        await waitFor(() => expect(button.disabled).toBe(false));
        expect(button.textContent?.trim()).toBe("保存结论");
    });

    it("keeps the draft and reports the error when saving fails", async () => {
        const onSaveConclusion = vi.fn(async () => {
            throw new Error("kernel down");
        });
        const { getByTestId } = render(MeetingDetail, {
            props: props({ conclusion: "旧", onSaveConclusion })
        });
        const input = getByTestId("meeting-conclusion-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "新内容" } });
        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() =>
            expect(showMessage).toHaveBeenCalledWith("保存失败，请重试。", 5000, "error")
        );
        expect(input.value).toBe("新内容");
        expect(getByTestId("meeting-conclusion-dirty")).toBeTruthy();
        expect((getByTestId("meeting-save-conclusion") as HTMLButtonElement).disabled).toBe(false);
    });

    it("closes directly when the draft is clean", async () => {
        const onClose = vi.fn();
        const { getByTestId } = render(MeetingDetail, { props: props({ onClose }) });
        await fireEvent.click(getByTestId("meeting-close"));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(confirm).not.toHaveBeenCalled();
    });

    it("asks before closing a dirty draft and closes only after confirmation", async () => {
        const onClose = vi.fn();
        const { getByTestId } = render(MeetingDetail, {
            props: props({ conclusion: "原结论", onClose })
        });
        const input = getByTestId("meeting-conclusion-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "改了一半" } });
        await fireEvent.click(getByTestId("meeting-close"));
        expect(onClose).not.toHaveBeenCalled();
        expect(confirm).toHaveBeenCalledWith(
            "放弃未保存的修改？",
            "结论有未保存的修改，关闭后将丢失。",
            expect.any(Function)
        );
        const discard = vi.mocked(confirm).mock.calls[0][2] as () => void;
        discard();
        await tick();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("applies the read-back even when the saved draft is cleared", async () => {
        const onSaveConclusion = vi.fn(async () => "");
        const { getByTestId, queryByTestId } = render(MeetingDetail, {
            props: props({ conclusion: "旧结论", onSaveConclusion })
        });
        const input = getByTestId("meeting-conclusion-input") as HTMLTextAreaElement;
        await fireEvent.input(input, { target: { value: "  " } });
        await fireEvent.click(getByTestId("meeting-save-conclusion"));
        await waitFor(() => expect(input.value).toBe(""));
        expect(onSaveConclusion).toHaveBeenCalledWith("c1", "  ");
        expect(queryByTestId("meeting-conclusion-dirty")).toBeNull();
    });
});
