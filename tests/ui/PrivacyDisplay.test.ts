import { readFileSync } from "node:fs";
import { render } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import { setMessages } from "@/i18n";
import {
    lockPrivacySession,
    resetPrivacySession,
    unlockPrivacySession
} from "@/model/privacy";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task, TaskFilter } from "@/model/tasks";
import { taskState } from "@/stores/taskStore";
import MobileMoveSheet from "@/ui/MobileMoveSheet.svelte";
import Strip from "@/ui/Strip.svelte";
import StripHost from "@/ui/StripHost.svelte";
import TaskCard from "@/ui/TaskCard.svelte";
import TimelineView from "@/ui/TimelineView.svelte";

vi.mock("@/stores/nowStore", () => ({
    nowStore: writable(new Date(2026, 11, 9, 9, 0, 0))
}));

vi.mock("siyuan", () => ({
    showMessage: vi.fn(),
    confirm: vi.fn(),
    openTab: vi.fn(),
    openMobileFileById: vi.fn(),
    getFrontend: () => "desktop"
}));

setMessages(JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")), "zh-CN");

const FILTER: TaskFilter = {
    scope: "all",
    priority: "all",
    search: "",
    today: "2026-12-09"
};

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "去医院复查报告",
        start: "2026-12-07",
        end: "",
        status: "doing",
        priority: "1",
        created: "2026-12-07 10:00",
        docId: "doc-1",
        docDate: "2026-12-07",
        logCount: 3,
        marker: " ",
        progress: 40,
        description: "秘密描述内容\n![](assets/secret.png)",
        ...overrides
    };
}

function setPrivacy(enabled: boolean): void {
    settingsStore.set({
        ...DEFAULT_SETTINGS,
        dailyNoteNotebook: "nb",
        privacyEnabled: enabled,
        priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels }
    });
}

beforeEach(() => {
    setPrivacy(true);
    lockPrivacySession();
    taskState.set({ tasks: [], loading: false, error: "" });
});

afterEach(() => {
    resetPrivacySession();
    setPrivacy(false);
});

describe("TaskCard locked skeleton (AC-11 / §6.2)", () => {
    it("shows only the skeleton while locked and never renders the real content", () => {
        const privateTask = task({ private: true, remind: "2026-12-08 18:00" });
        const { getByTestId, queryByTestId, container } = render(TaskCard, {
            props: { task: privateTask, recentDone: true, completionLabel: "今天 10:00 完成" }
        });

        const card = getByTestId("task-t1");
        expect(card.textContent).toContain("去医＊＊＊报告");
        expect(card.textContent).not.toContain("去医院复查报告");
        expect(card.textContent).not.toContain("秘密描述");
        // The title tooltip and the lock icon carry the masked text and the a11y label.
        const titleEl = card.querySelector(".task-card-title")!;
        expect(titleEl.getAttribute("title")).toBe("去医＊＊＊报告");
        const lock = getByTestId("card-lock-t1");
        expect(lock.getAttribute("aria-label")).toBe("隐私任务（已锁定）");
        // Kept: priority bar, dates, completion label (recent-done).
        expect(card.querySelector(".task-card-priority-bar")).not.toBeNull();
        expect(card.textContent).toContain("12-07");
        expect(card.textContent).toContain("今天 10:00 完成");
        // Removed: priority text label, reminder bell, description + images, progress, logs,
        // source date.
        expect(card.querySelector(".task-card-priority-label")).toBeNull();
        expect(queryByTestId("card-reminder-t1")).toBeNull();
        expect(queryByTestId("task-description-t1")).toBeNull();
        expect(queryByTestId("card-desc-images")).toBeNull();
        expect(queryByTestId("task-progress-t1")).toBeNull();
        expect(card.querySelector(".task-card-meta")).toBeNull();
        expect(card.querySelector(".task-card-logs")).toBeNull();
        expect(card.querySelector(".task-card-source")).toBeNull();
        expect(container.textContent).not.toContain("去医院复查报告");
        expect(container.innerHTML).not.toContain("秘密描述");
        expect(container.innerHTML).not.toContain("assets/secret.png");
    });

    it("keeps the just-done highlight on a locked card", () => {
        const { getByTestId } = render(TaskCard, {
            props: { task: task({ private: true }), justDone: true }
        });
        expect(getByTestId("just-done-tag").textContent).toBe("刚完成");
        expect(getByTestId("card-lock-t1")).toBeTruthy();
    });

    it("renders the normal card plus the unlocked badge when the session is unlocked", () => {
        unlockPrivacySession();
        const { getByTestId, queryByTestId } = render(TaskCard, {
            props: { task: task({ private: true }) }
        });
        const card = getByTestId("task-t1");
        expect(card.textContent).toContain("去医院复查报告");
        expect(card.querySelector(".task-card-title")!.getAttribute("title")).toBe("去医院复查报告");
        expect(getByTestId("task-description-t1").textContent).toContain("秘密描述内容");
        expect(getByTestId("task-progress-t1")).toBeTruthy();
        expect(getByTestId("card-unlocked-t1").getAttribute("aria-label")).toBe("已解锁");
        expect(queryByTestId("card-lock-t1")).toBeNull();
    });

    it("treats a marked task as an ordinary task while the master switch is off", () => {
        setPrivacy(false);
        const { getByTestId, queryByTestId } = render(TaskCard, {
            props: { task: task({ private: true }) }
        });
        expect(getByTestId("task-t1").textContent).toContain("去医院复查报告");
        expect(getByTestId("task-description-t1")).toBeTruthy();
        expect(queryByTestId("card-lock-t1")).toBeNull();
        expect(queryByTestId("card-unlocked-t1")).toBeNull();
    });

    it("leaves ordinary tasks unchanged while the switch is on", () => {
        const { getByTestId, queryByTestId } = render(TaskCard, {
            props: { task: task() }
        });
        expect(getByTestId("task-t1").textContent).toContain("去医院复查报告");
        expect(getByTestId("task-progress-t1")).toBeTruthy();
        expect(queryByTestId("card-reminder-t1")).toBeNull();
        expect(queryByTestId("card-lock-t1")).toBeNull();
        expect(queryByTestId("card-unlocked-t1")).toBeNull();
    });
});

describe("Strip locked row (AC-13 / §6.2)", () => {
    function props(tasks: Task[]) {
        return {
            tasks,
            collapsed: false,
            date: "2026-12-08",
            onToggleCollapse: vi.fn(),
            onToggleDone: vi.fn(),
            onOpenTask: vi.fn()
        };
    }

    it("shows only the lock and the masked title while locked", () => {
        const { getByTestId, queryByTestId, container } = render(Strip, {
            props: props([task({ private: true, remind: "2026-12-08 18:00" })])
        });
        expect(getByTestId("strip-lock-t1").getAttribute("aria-label")).toBe("隐私任务（已锁定）");
        const title = getByTestId("strip-title-t1");
        expect(title.textContent).toBe("去医＊＊＊报告");
        expect(title.getAttribute("title")).toBe("去医＊＊＊报告");
        expect(getByTestId("strip-checkbox-t1").getAttribute("aria-label")).toBe("去医＊＊＊报告");
        // Hidden: dates, priority, progress, logs, reminder bell.
        expect(queryByTestId("strip-progress-t1")).toBeNull();
        expect(queryByTestId("strip-reminder-t1")).toBeNull();
        expect(container.querySelector(".todo-strip-dates")).toBeNull();
        expect(container.querySelector(".todo-strip-priority")).toBeNull();
        expect(container.querySelector(".todo-strip-logs")).toBeNull();
        expect(container.textContent).not.toContain("去医院复查报告");
        // The open-source arrow stays (its click is intercepted by onOpenTask).
        expect(getByTestId("strip-open-t1")).toBeTruthy();
    });

    it("shows the normal row when unlocked or when the switch is off", () => {
        unlockPrivacySession();
        const unlocked = render(Strip, { props: props([task({ private: true })]) });
        expect(unlocked.getByTestId("strip-title-t1").textContent).toBe("去医院复查报告");
        expect(unlocked.getByTestId("strip-progress-t1")).toBeTruthy();
        expect(unlocked.container.querySelector(".todo-strip-dates")).not.toBeNull();
        expect(unlocked.queryByTestId("strip-lock-t1")).toBeNull();
        unlocked.unmount();

        setPrivacy(false);
        const off = render(Strip, { props: props([task({ private: true })]) });
        expect(off.getByTestId("strip-title-t1").textContent).toBe("去医院复查报告");
        expect(off.queryByTestId("strip-lock-t1")).toBeNull();
    });

    it("StripHost masks locked private tasks before passing them to the strip", () => {
        taskState.set({
            tasks: [task({ private: true, start: "2026-12-05", end: "2026-12-08" })],
            loading: false,
            error: ""
        });
        const { getByTestId } = render(StripHost, {
            props: {
                docId: "doc-2",
                docDate: "2026-12-08",
                includeDone: false,
                collapsed: false,
                onToggleCollapse: vi.fn(),
                onToggleDone: vi.fn(),
                onOpenTask: vi.fn()
            }
        });
        expect(getByTestId("strip-title-t1").textContent).toBe("去医＊＊＊报告");
        expect(getByTestId("strip-lock-t1")).toBeTruthy();
    });
});

describe("TimelineView locked node (AC-12 / §6.2)", () => {
    it("shows masked title, lock, priority, status and bell but no progress", () => {
        const privateTask = task({ private: true, remind: "2026-12-08 18:00" });
        const { getByTestId, queryByTestId } = render(TimelineView, {
            props: { tasks: [privateTask], filter: FILTER, onOpenDetail: vi.fn() }
        });
        const node = getByTestId("timeline-task-t1");
        expect(node.textContent).toContain("去医＊＊＊报告");
        expect(node.textContent).not.toContain("去医院复查报告");
        expect(node.querySelector(".card-title")!.getAttribute("title")).toBe("去医＊＊＊报告");
        expect(getByTestId("timeline-lock-t1").getAttribute("aria-label")).toBe("隐私任务（已锁定）");
        // Kept skeleton: priority pill + status label.
        expect(node.querySelector(".prio-pill")).not.toBeNull();
        expect(node.querySelector(".status-label")).not.toBeNull();
        // Hidden while locked: progress text, progress bar, reminder bell.
        expect(node.querySelector(".progress-text")).toBeNull();
        expect(node.querySelector(".card-progress")).toBeNull();
        expect(queryByTestId("timeline-reminder-t1")).toBeNull();
    });

    it("shows the normal node (progress + bell) when unlocked", () => {
        unlockPrivacySession();
        const privateTask = task({ private: true, remind: "2026-12-08 18:00" });
        const { getByTestId } = render(TimelineView, {
            props: { tasks: [privateTask], filter: FILTER, onOpenDetail: vi.fn() }
        });
        const node = getByTestId("timeline-task-t1");
        expect(node.textContent).toContain("去医院复查报告");
        expect(node.querySelector(".progress-text")!.textContent).toContain("40%");
        expect(node.querySelector(".card-progress")).not.toBeNull();
        expect(getByTestId("timeline-reminder-t1")).toBeTruthy();
        expect(node.querySelector(".card-lock")).toBeNull();
    });

    it("masks the title in the same-day preview list for a locked task", () => {
        const { getByTestId, container } = render(TimelineView, {
            props: {
                tasks: [
                    task({ id: "p1", private: true, start: "2026-12-07" }),
                    task({ id: "o1", title: "公开任务", private: false, start: "2026-12-07" })
                ],
                filter: FILTER,
                onOpenDetail: vi.fn()
            }
        });
        const card = getByTestId("timeline-day-2026-12-07");
        expect(card.textContent).toContain("去医＊＊＊报告");
        expect(card.textContent).toContain("公开任务");
        expect(container.textContent).not.toContain("去医院复查报告");
    });
});

describe("MobileMoveSheet title masking (AC-12 second sentence)", () => {
    it("masks the title of a locked private task and keeps the rest of the sheet", () => {
        const { getByTestId } = render(MobileMoveSheet, {
            props: {
                open: true,
                task: task({ private: true }),
                onSelectStatus: vi.fn(),
                onChangeDates: vi.fn(),
                onCancel: vi.fn()
            }
        });
        expect(getByTestId("mobile-move-sheet").textContent).toContain("去医＊＊＊报告");
        expect(document.body.textContent).not.toContain("去医院复查报告");
        expect(getByTestId("move-status-doing").textContent).toContain("当前");
    });

    it("shows the full title when unlocked", () => {
        unlockPrivacySession();
        const { getByTestId } = render(MobileMoveSheet, {
            props: {
                open: true,
                task: task({ private: true }),
                onSelectStatus: vi.fn(),
                onChangeDates: vi.fn(),
                onCancel: vi.fn()
            }
        });
        expect(getByTestId("mobile-move-sheet").textContent).toContain("去医院复查报告");
    });
});
