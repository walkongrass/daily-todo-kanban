import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "@/api";
import {
    addActionItem,
    convertActionItem,
    getMeetingSummary,
    calloutTitle,
    ensureMeetingSection,
    insertMeeting,
    insertionPreviousId,
    listActionItems,
    listMeetingBlocks,
    meetingAttrs,
    parseMeetingAttrs,
    readConclusionArea,
    readMeetingDetail,
    readMeetingHasConclusion,
    relocateMeeting,
    saveConclusion,
    setMeetingStatus,
    setReschedulePending,
    updateMeetingMeta
} from "@/model/calendar/meetings";
import type { StoredMeeting } from "@/model/calendar/meetings";
import type { MeetingEvent } from "@/model/calendar/types";

vi.mock("@/api", () => ({
    appendBlock: vi.fn(),
    getChildBlocks: vi.fn(),
    getBlockAttrs: vi.fn(),
    setBlockAttrs: vi.fn(),
    updateBlockMarkdown: vi.fn(),
    deleteBlock: vi.fn(),
    getBlockDOM: vi.fn(),
    updateBlockDom: vi.fn(),
    moveBlock: vi.fn(),
    sql: vi.fn()
}));

const appendBlock = vi.mocked(api.appendBlock);
const getChildBlocks = vi.mocked(api.getChildBlocks);
const getBlockAttrs = vi.mocked(api.getBlockAttrs);
const setBlockAttrs = vi.mocked(api.setBlockAttrs);
const updateBlockMarkdown = vi.mocked(api.updateBlockMarkdown);
const deleteBlock = vi.mocked(api.deleteBlock);
const getBlockDOM = vi.mocked(api.getBlockDOM);
const updateBlockDom = vi.mocked(api.updateBlockDom);
const moveBlock = vi.mocked(api.moveBlock);
const sql = vi.mocked(api.sql);

function event(overrides: Partial<MeetingEvent> = {}): MeetingEvent {
    return {
        accountId: "a1",
        calendarHref: "https://cal.example/dav/c1/",
        uid: "uid-1@example",
        recurrenceId: "",
        href: "https://cal.example/dav/c1/e1.ics",
        date: "2026-12-11",
        start: "2026-12-11 10:00",
        end: "2026-12-11 11:00",
        allDay: false,
        title: "周会",
        location: "Room 1",
        attendees: ["Alice", "bob@example.com"],
        status: "confirmed",
        rrule: "",
        ...overrides
    };
}

function attrsOf(meeting: MeetingEvent): Record<string, string> {
    return {
        "custom-calendar-account": meeting.accountId,
        "custom-calendar-calendar": meeting.calendarHref,
        "custom-calendar-uid": meeting.uid,
        "custom-calendar-recurrence": meeting.recurrenceId,
        "custom-calendar-href": meeting.href,
        "custom-calendar-date": meeting.date,
        "custom-calendar-start": meeting.start,
        "custom-calendar-end": meeting.end,
        "custom-calendar-title": meeting.title,
        "custom-calendar-location": meeting.location,
        "custom-calendar-attendees": JSON.stringify(meeting.attendees),
        "custom-calendar-status": meeting.status,
        "custom-calendar-rrule": meeting.rrule,
        "custom-calendar-allday": meeting.allDay ? "1" : "0"
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    appendBlock.mockResolvedValue("new-block");
    getChildBlocks.mockResolvedValue([]);
    getBlockAttrs.mockResolvedValue({});
    setBlockAttrs.mockResolvedValue();
    updateBlockMarkdown.mockResolvedValue();
    deleteBlock.mockResolvedValue();
    getBlockDOM.mockResolvedValue(
        '<div data-type="NodeCallout" data-node-id="new-block"><span class="callout-icon">✏️</span></div>'
    );
    updateBlockDom.mockResolvedValue();
    sql.mockResolvedValue([]);
});

describe("meetingAttrs / parseMeetingAttrs", () => {
    it("maps every meeting field to its attribute", () => {
        expect(meetingAttrs(event())).toEqual(attrsOf(event()));
    });

    it("parses attributes back into an event", () => {
        expect(parseMeetingAttrs("b1", "d1", attrsOf(event()))).toEqual(event());
    });

    it("tolerates a broken attendees payload and rejects missing keys", () => {
        const broken = { ...attrsOf(event()), "custom-calendar-attendees": "{not json" };
        expect(parseMeetingAttrs("b1", "d1", broken)?.attendees).toEqual([]);
        const missing = { ...attrsOf(event()), "custom-calendar-uid": "" };
        expect(parseMeetingAttrs("b1", "d1", missing)).toBeNull();
    });
});

describe("calloutTitle", () => {
    it("renders the time range and falls back for untitled meetings", () => {
        expect(calloutTitle(event())).toBe("10:00–11:00 周会");
        expect(calloutTitle(event({ allDay: true, title: "团建" }))).toBe("全天 团建");
        expect(calloutTitle(event({ title: "" }))).toBe("10:00–11:00 （无标题会议）");
    });
});

describe("insertionPreviousId", () => {
    const stored = (start: string, blockId: string): StoredMeeting => ({
        blockId,
        docId: "d1",
        titleBlockId: null,
        event: event({ start }),
        hasConclusion: false,
        reschedulePending: false,
        actionItems: []
    });

    it("inserts after the section heading when nothing is earlier", () => {
        expect(insertionPreviousId([], event(), "section-1")).toBe("section-1");
        expect(
            insertionPreviousId([stored("2026-12-11 12:00", "b2")], event(), "section-1")
        ).toBe("section-1");
    });

    it("inserts after the last meeting that starts no later", () => {
        expect(
            insertionPreviousId(
                [stored("2026-12-11 09:00", "b1"), stored("2026-12-11 12:00", "b2")],
                event(),
                "section-1"
            )
        ).toBe("b1");
    });
});

describe("ensureMeetingSection", () => {
    it("creates the managed heading when no section exists", async () => {
        getChildBlocks.mockResolvedValueOnce([]);
        await expect(ensureMeetingSection("d1")).resolves.toBe("new-block");
        expect(appendBlock).toHaveBeenCalledWith("d1", "## 会议");
        expect(setBlockAttrs).toHaveBeenCalledWith("new-block", {
            "custom-calendar-section": "1"
        });
    });

    it("reuses a heading carrying the section attribute (text may be renamed)", async () => {
        getChildBlocks.mockResolvedValueOnce([
            { id: "h1", type: "h" },
            { id: "p1", type: "p" }
        ]);
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> =>
                id === "h1" ? { "custom-calendar-section": "1" } : {}
        );
        await expect(ensureMeetingSection("d1")).resolves.toBe("h1");
        expect(appendBlock).not.toHaveBeenCalled();
    });
});

describe("insertMeeting", () => {
    it("creates the callout after the section and writes metadata and the calendar icon", async () => {
        getChildBlocks.mockResolvedValue([]);
        appendBlock.mockResolvedValueOnce("section-1").mockResolvedValueOnce("meeting-1");
        getBlockDOM.mockResolvedValueOnce(
            '<div data-type="NodeCallout"><span class="callout-icon">✏️</span></div>'
        );
        const blockId = await insertMeeting("d1", event());
        expect(blockId).toBe("meeting-1");
        expect(appendBlock).toHaveBeenCalledWith(
            "d1",
            "> [!NOTE]\n> 10:00–11:00 周会",
            "section-1"
        );
        expect(getBlockDOM).toHaveBeenCalledWith("meeting-1");
        expect(updateBlockDom).toHaveBeenCalledWith(
            "meeting-1",
            expect.stringContaining("📅")
        );
        expect(setBlockAttrs).toHaveBeenCalledWith("meeting-1", attrsOf(event()));
    });

    it("writes the meeting attributes before touching the callout DOM", async () => {
        getChildBlocks.mockResolvedValue([]);
        appendBlock.mockResolvedValueOnce("section-1").mockResolvedValueOnce("meeting-1");
        getBlockDOM.mockResolvedValueOnce(
            '<div data-type="NodeCallout"><span class="callout-icon">✏️</span></div>'
        );
        await insertMeeting("d1", event());
        const attrsCallIndex = setBlockAttrs.mock.calls.findIndex(
            ([id, attrs]) =>
                id === "meeting-1" && "custom-calendar-account" in (attrs ?? {})
        );
        expect(attrsCallIndex).toBeGreaterThanOrEqual(0);
        const attrsOrder = setBlockAttrs.mock.invocationCallOrder[attrsCallIndex];
        const iconOrder = getBlockDOM.mock.invocationCallOrder[0];
        expect(attrsOrder).toBeLessThan(iconOrder);
    });

    it("removes the new callout when its attributes cannot be written", async () => {
        getChildBlocks.mockResolvedValue([]);
        appendBlock.mockResolvedValueOnce("section-1").mockResolvedValueOnce("meeting-1");
        setBlockAttrs.mockImplementation(
            async (id: string, attrs: Record<string, string | null>) => {
                if (id === "meeting-1" && "custom-calendar-account" in attrs) {
                    throw new Error("kernel busy");
                }
            }
        );
        await expect(insertMeeting("d1", event())).rejects.toThrow("kernel busy");
        expect(deleteBlock).toHaveBeenCalledWith("meeting-1");
    });

    it("inserts after an earlier meeting on the same day", async () => {
        getChildBlocks
            .mockResolvedValueOnce([{ id: "h1", type: "h" }]) // ensureMeetingSection scan
            .mockResolvedValueOnce([
                { id: "h1", type: "h" },
                { id: "c1", type: "callout" }
            ]) // listMeetingBlocks scan
            .mockResolvedValue([]);
        getBlockAttrs.mockImplementation(async (id: string) => {
            if (id === "h1") {
                return { "custom-calendar-section": "1" };
            }
            if (id === "c1") {
                return attrsOf(
                    event({
                        start: "2026-12-11 09:00",
                        end: "2026-12-11 10:00",
                        uid: "uid-0"
                    })
                );
            }
            return {};
        });
        appendBlock.mockResolvedValueOnce("meeting-1");
        await insertMeeting("d1", event());
        expect(appendBlock).toHaveBeenLastCalledWith(
            "d1",
            "> [!NOTE]\n> 10:00–11:00 周会",
            "c1"
        );
    });
});

describe("listMeetingBlocks", () => {
    it("finds nested callouts, reads conclusions, actions and reschedule state", async () => {
        getChildBlocks.mockImplementation(async (id: string) => {
            if (id === "d1") {
                return [{ id: "quote", type: "b" }];
            }
            if (id === "quote") {
                return [{ id: "c1", type: "callout" }];
            }
            if (id === "c1") {
                return [
                    { id: "title", type: "p", markdown: "10:00–11:00 周会" },
                    { id: "concl", type: "p", markdown: "结论：确认排期" },
                    { id: "list", type: "l" },
                    { id: "task", type: "i", markdown: "- [ ] 跟进接口" }
                ];
            }
            if (id === "list") {
                return [{ id: "action", type: "i", markdown: "- 准备材料" }];
            }
            return [];
        });
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> => {
                if (id === "c1") {
                    return {
                        ...attrsOf(event()),
                        "custom-calendar-reschedule-pending": "1"
                    };
                }
                if (id === "title") {
                    return { "custom-calendar-title-block": "1" };
                }
                if (id === "action") {
                    return { "custom-calendar-action": "1" };
                }
                if (id === "task") {
                    return { "custom-todo": "1", "custom-todo-meeting": "c1" };
                }
                return {};
            }
        );
        const [meeting] = await listMeetingBlocks("d1");
        expect(meeting.blockId).toBe("c1");
        expect(meeting.titleBlockId).toBe("title");
        expect(meeting.hasConclusion).toBe(true);
        expect(meeting.reschedulePending).toBe(true);
        expect(meeting.actionItems).toEqual([
            { id: "action", text: "准备材料", taskId: null, done: false },
            { id: "task", text: "跟进接口", taskId: "task", done: false }
        ]);
    });
});

describe("updateMeetingMeta", () => {
    const stored = {
        blockId: "c1",
        docId: "d1",
        titleBlockId: "title",
        event: event(),
        hasConclusion: false,
        reschedulePending: false,
        actionItems: []
    };

    it("only writes the metadata that changed and never touches children", async () => {
        getBlockAttrs.mockResolvedValue(attrsOf(event()));
        getChildBlocks.mockResolvedValue([
            { id: "title", type: "p", markdown: "10:00–11:00 周会" }
        ]);
        const changed = event({ start: "2026-12-11 10:30", end: "2026-12-11 11:30" });
        await expect(updateMeetingMeta(stored, changed)).resolves.toBe(true);
        expect(setBlockAttrs).toHaveBeenCalledWith("c1", {
            "custom-calendar-start": "2026-12-11 10:30",
            "custom-calendar-end": "2026-12-11 11:30"
        });
        expect(updateBlockMarkdown).toHaveBeenCalledWith("title", "10:30–11:30 周会");
    });

    it("is a no-op when nothing changed", async () => {
        getBlockAttrs.mockResolvedValue(attrsOf(event()));
        getChildBlocks.mockResolvedValue([
            { id: "title", type: "p", markdown: "10:00–11:00 周会" }
        ]);
        await expect(updateMeetingMeta(stored, event())).resolves.toBe(false);
        expect(setBlockAttrs).not.toHaveBeenCalled();
        expect(updateBlockMarkdown).not.toHaveBeenCalled();
    });
});

describe("setMeetingStatus / readMeetingDetail", () => {
    it("writes the status attribute", async () => {
        await setMeetingStatus("c1", "cancelled");
        expect(setBlockAttrs).toHaveBeenCalledWith("c1", {
            "custom-calendar-status": "cancelled"
        });
    });

    it("reloads a meeting by block id through its document", async () => {
        sql.mockResolvedValue([{ root_id: "d1" }]);
        getChildBlocks.mockImplementation(async (id: string) =>
            id === "d1" ? [{ id: "c1", type: "callout" }] : []
        );
        getBlockAttrs.mockImplementation(async (id: string) =>
            id === "c1" ? attrsOf(event()) : {}
        );
        await expect(readMeetingDetail("c1")).resolves.toMatchObject({
            blockId: "c1",
            event: event()
        });
    });

    it("returns null when the block no longer exists", async () => {
        sql.mockResolvedValue([]);
        await expect(readMeetingDetail("missing")).resolves.toBeNull();
    });
});

describe("relocateMeeting", () => {
    it("moves the callout into the target section after the earlier meeting", async () => {
        getChildBlocks.mockImplementation(async (id: string) => {
            if (id === "d2") {
                return [
                    { id: "h2", type: "h" },
                    { id: "c2", type: "callout" }
                ];
            }
            return [];
        });
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> => {
                if (id === "h2") {
                    return { "custom-calendar-section": "1" };
                }
                if (id === "c2") {
                    return attrsOf(
                        event({
                            start: "2026-12-12 09:00",
                            end: "2026-12-12 10:00",
                            uid: "uid-2"
                        })
                    );
                }
                return {};
            }
        );
        const meeting = {
            blockId: "c1",
            docId: "d1",
            titleBlockId: null,
            event: event({ date: "2026-12-12", start: "2026-12-12 10:00", end: "2026-12-12 11:00" }),
            hasConclusion: false,
            reschedulePending: false,
            actionItems: []
        };
        await expect(relocateMeeting(meeting, "d2")).resolves.toBe(true);
        expect(moveBlock).toHaveBeenCalledWith("c1", "d2", "c2");
    });

    it("leaves the original block when the move fails", async () => {
        getChildBlocks.mockResolvedValueOnce([{ id: "h2", type: "h" }]);
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> =>
                id === "h2" ? { "custom-calendar-section": "1" } : {}
        );
        moveBlock.mockRejectedValueOnce(new Error("move failed"));
        const meeting = {
            blockId: "c1",
            docId: "d1",
            titleBlockId: null,
            event: event(),
            hasConclusion: false,
            reschedulePending: false,
            actionItems: []
        };
        await expect(relocateMeeting(meeting, "d2")).resolves.toBe(false);
    });
});

describe("setReschedulePending", () => {
    it("writes and clears the internal flag", async () => {
        await setReschedulePending("c1", true);
        expect(setBlockAttrs).toHaveBeenCalledWith("c1", {
            "custom-calendar-reschedule-pending": "1"
        });
        await setReschedulePending("c1", false);
        expect(setBlockAttrs).toHaveBeenLastCalledWith("c1", {
            "custom-calendar-reschedule-pending": null
        });
    });
});

describe("conclusion area", () => {
    function setupCallout() {
        let children = [
            { id: "title", type: "p", markdown: "10:00–11:00 周会" },
            { id: "hand", type: "p", markdown: "手写：确认排期" },
            { id: "list", type: "l", markdown: undefined as string | undefined },
            { id: "task", type: "i", markdown: "- [ ] 跟进接口" }
        ];
        deleteBlock.mockImplementation(async (id: string) => {
            children = children.filter((child) => child.id !== id);
        });
        appendBlock.mockImplementation(
            async (_parentID: string, markdown: string, previousID?: string) => {
                // The kernel splits one markdown payload into blocks natively.
                const created = markdown.split(/\n{2,}/).map((chunk, index) => ({
                    id: `new-${index + 1}`,
                    type: "p",
                    markdown: chunk
                }));
                const at = children.findIndex((child) => child.id === previousID);
                children.splice(at + 1, 0, ...created);
                return created[0]?.id ?? "";
            }
        );
        getChildBlocks.mockImplementation(async (id: string) => {
            if (id === "c1") {
                return [...children];
            }
            if (id === "list") {
                return [{ id: "action", type: "i", markdown: "- 准备材料" }];
            }
            return [];
        });
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> => {
                if (id === "action") {
                    return { "custom-calendar-action": "1" };
                }
                if (id === "task") {
                    return { "custom-todo": "1", "custom-todo-meeting": "c1" };
                }
                return {};
            }
        );
    }

    it("reads the handwritten conclusion area including unmarked blocks", async () => {
        setupCallout();
        await expect(readConclusionArea("c1")).resolves.toBe("手写：确认排期");
    });

    it("replaces only the conclusion area, writing the whole markdown once after the title", async () => {
        setupCallout();
        await saveConclusion("c1", "新结论一\n\n- 要点");
        expect(deleteBlock).toHaveBeenCalledTimes(1);
        expect(deleteBlock).toHaveBeenCalledWith("hand");
        expect(appendBlock).toHaveBeenCalledTimes(1);
        expect(appendBlock).toHaveBeenCalledWith("c1", "新结论一\n\n- 要点", "title");
        expect(setBlockAttrs.mock.calls).toEqual([
            ["new-1", { "custom-calendar-conclusion": "1" }],
            ["new-2", { "custom-calendar-conclusion": "1" }]
        ]);
    });

    it("keeps a fenced code block with blank lines inside one append payload", async () => {
        setupCallout();
        const markdown = "```js\nconst a = 1;\n\nconst b = 2;\n```";
        await saveConclusion("c1", markdown);
        expect(appendBlock).toHaveBeenCalledTimes(1);
        expect(appendBlock).toHaveBeenCalledWith("c1", markdown, "title");
    });

    it("only deletes conclusions for an empty save", async () => {
        setupCallout();
        await saveConclusion("c1", "   ");
        expect(deleteBlock).toHaveBeenCalledWith("hand");
        expect(appendBlock).not.toHaveBeenCalled();
        expect(setBlockAttrs).not.toHaveBeenCalled();
    });
});

describe("action items", () => {
    it("adds a plain action item marked with the internal attribute", async () => {
        appendBlock.mockResolvedValueOnce("list-1");
        getChildBlocks.mockResolvedValueOnce([{ id: "item-1", type: "i", markdown: "- 准备材料" }]);
        await expect(addActionItem("c1", "准备材料")).resolves.toBe("item-1");
        expect(appendBlock).toHaveBeenCalledWith("c1", "- 准备材料");
        expect(setBlockAttrs).toHaveBeenCalledWith("item-1", {
            "custom-calendar-action": "1"
        });
    });

    it("lists plain actions and converted tasks in order", async () => {
        getChildBlocks.mockImplementation(async (id: string) => {
            if (id === "c1") {
                return [
                    { id: "action", type: "i", markdown: "- 准备材料" },
                    { id: "task", type: "i", markdown: "- [x] 跟进接口" }
                ];
            }
            return [];
        });
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> => {
                if (id === "action") {
                    return { "custom-calendar-action": "1" };
                }
                if (id === "task") {
                    return { "custom-todo": "1", "custom-todo-meeting": "c1" };
                }
                return {};
            }
        );
        await expect(listActionItems("c1")).resolves.toEqual([
            { id: "action", text: "准备材料", taskId: null, done: false },
            { id: "task", text: "跟进接口", taskId: "task", done: true }
        ]);
    });
});

describe("convertActionItem", () => {
    it("converts in place with the meeting date as start and clears the action marker", async () => {
        getBlockAttrs.mockResolvedValueOnce({ "custom-calendar-action": "1" });
        await expect(
            convertActionItem("c1", "a1", "准备材料", "2026-12-11", "2")
        ).resolves.toBe("a1");
        expect(updateBlockMarkdown).toHaveBeenCalledWith("a1", "- [ ] 准备材料");
        expect(setBlockAttrs).toHaveBeenCalledWith(
            "a1",
            expect.objectContaining({
                "custom-todo": "1",
                "custom-todo-start": "2026-12-11",
                "custom-todo-status": "todo",
                "custom-todo-priority": "2",
                "custom-todo-progress": "0",
                "custom-todo-meeting": "c1",
                "custom-calendar-action": null
            })
        );
    });

    it("refuses to convert an item that is already a task", async () => {
        getBlockAttrs.mockResolvedValueOnce({ "custom-todo": "1" });
        await expect(
            convertActionItem("c1", "a1", "准备材料", "2026-12-11", "2")
        ).rejects.toThrow();
        expect(updateBlockMarkdown).not.toHaveBeenCalled();
    });
});

describe("getMeetingSummary", () => {
    it("returns the title and date for the task backlink", async () => {
        sql.mockResolvedValue([{ root_id: "d1" }]);
        getChildBlocks.mockImplementation(async (id: string) =>
            id === "d1" ? [{ id: "c1", type: "callout" }] : []
        );
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> =>
                id === "c1" ? attrsOf(event()) : {}
        );
        await expect(getMeetingSummary("c1")).resolves.toEqual({
            title: "周会",
            date: "2026-12-11"
        });
    });
});

describe("listMeetingBlocks dedupe", () => {
    it("does not return the same callout twice when a heading also enumerates it", async () => {
        getChildBlocks.mockImplementation(async (id: string) => {
            if (id === "d1") {
                return [
                    { id: "h1", type: "h" },
                    { id: "c1", type: "callout" }
                ];
            }
            if (id === "h1") {
                return [{ id: "c1", type: "callout" }];
            }
            return [];
        });
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> =>
                id === "c1" ? attrsOf(event()) : {}
        );
        await expect(listMeetingBlocks("d1")).resolves.toHaveLength(1);
    });
});

describe("title block safety", () => {
    it("marks the generated title paragraph so sync can find it later", async () => {
        getChildBlocks.mockResolvedValue([{ id: "title-1", type: "p", markdown: "10:00–11:00 周会" }]);
        appendBlock.mockResolvedValueOnce("meeting-1");
        await insertMeeting("d1", event());
        expect(setBlockAttrs).toHaveBeenCalledWith("title-1", {
            "custom-calendar-title-block": "1"
        });
    });

    it("never rewrites a paragraph when the title block is unknown", async () => {
        getBlockAttrs.mockResolvedValue(attrsOf(event()));
        getChildBlocks.mockResolvedValue([
            { id: "user-p", type: "p", markdown: "用户手写结论" }
        ]);
        const meeting = {
            blockId: "c1",
            docId: "d1",
            titleBlockId: null,
            event: event(),
            hasConclusion: true,
            reschedulePending: false,
            actionItems: []
        };
        await expect(updateMeetingMeta(meeting, event({ title: "改名" }))).resolves.toBe(true);
        expect(updateBlockMarkdown).not.toHaveBeenCalled();
    });
});

describe("relocation ordering", () => {
    it("positions the block by the new event time when provided", async () => {
        getChildBlocks.mockImplementation(async (id: string) => {
            if (id === "d2") {
                return [
                    { id: "h2", type: "h" },
                    { id: "c2", type: "callout" }
                ];
            }
            return [];
        });
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> => {
                if (id === "h2") {
                    return { "custom-calendar-section": "1" };
                }
                if (id === "c2") {
                    return attrsOf(
                        event({
                            start: "2026-12-12 09:00",
                            end: "2026-12-12 10:00",
                            uid: "uid-2"
                        })
                    );
                }
                return {};
            }
        );
        const meeting = {
            blockId: "c1",
            docId: "d1",
            titleBlockId: null,
            event: event({ start: "2026-12-11 10:00", end: "2026-12-11 11:00" }),
            hasConclusion: false,
            reschedulePending: false,
            actionItems: []
        };
        const position = event({ date: "2026-12-12", start: "2026-12-12 08:00", end: "2026-12-12 09:00" });
        await expect(relocateMeeting(meeting, "d2", position)).resolves.toBe(true);
        expect(moveBlock).toHaveBeenCalledWith("c1", "d2", "h2");
    });
});

describe("conclusion headings (SiYuan heading children are following siblings)", () => {
    /** Stateful callout with a heading conclusion, paragraph and actions below. */
    function headingKernel() {
        let children = [
            { id: "title", type: "p", markdown: "10:00–11:00 周会" },
            { id: "h1", type: "h", markdown: "## 会前结论" },
            { id: "p1", type: "p", markdown: "结论段落" },
            { id: "list", type: "l", markdown: "- 准备材料" },
            { id: "task", type: "i", markdown: "- [ ] 跟进接口" }
        ];
        let seq = 0;
        // Kernel probe (SiYuan 3.9.0): getChildBlocks(heading) returns the
        // following sibling blocks under the same parent, not heading children.
        getChildBlocks.mockImplementation(async (id: string) => {
            if (id === "c1") {
                return children.map((child) => ({ ...child }));
            }
            if (id === "h1") {
                return children.slice(2).map((child) => ({ ...child }));
            }
            if (id === "list") {
                return [{ id: "action", type: "i", markdown: "- 准备材料" }];
            }
            return [];
        });
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> => {
                if (id === "action") {
                    return { "custom-calendar-action": "1" };
                }
                if (id === "task") {
                    return { "custom-todo": "1", "custom-todo-meeting": "c1" };
                }
                return {};
            }
        );
        deleteBlock.mockImplementation(async (id: string) => {
            children = children.filter((child) => child.id !== id);
        });
        appendBlock.mockImplementation(
            async (_parentID: string, markdown: string, previousID?: string) => {
                const created = markdown.split(/\n{2,}/).map((chunk) => ({
                    id: `new-${++seq}`,
                    type: chunk.startsWith("#") ? "h" : "p",
                    markdown: chunk
                }));
                const at = children.findIndex((child) => child.id === previousID);
                children.splice(at + 1, 0, ...created);
                return created[0].id;
            }
        );
        return { children: () => children };
    }

    it("reads heading blocks as conclusion content even with actions below", async () => {
        headingKernel();
        await expect(readConclusionArea("c1")).resolves.toBe(
            "## 会前结论\n\n结论段落"
        );
    });

    it("does not duplicate action items through heading sibling traversal", async () => {
        headingKernel();
        const items = await listActionItems("c1");
        expect(items.map((item) => item.id)).toEqual(["action", "task"]);
    });

    it("replaces old heading blocks when saving with actions present (no accumulation)", async () => {
        const kernel = headingKernel();

        await saveConclusion("c1", "## 新标题\n\n新段落");

        expect(deleteBlock.mock.calls.map((call) => call[0])).toEqual(["h1", "p1"]);
        expect(
            kernel
                .children()
                .filter((child) => child.type === "h")
                .map((child) => child.markdown)
        ).toEqual(["## 新标题"]);
        await expect(readConclusionArea("c1")).resolves.toBe("## 新标题\n\n新段落");
    });

    it("counts a heading-only conclusion as recorded", async () => {
        sql.mockResolvedValue([{ root_id: "d1" }]);
        getChildBlocks.mockImplementation(async (id: string) => {
            if (id === "d1") {
                return [{ id: "c1", type: "callout" }];
            }
            if (id === "c1") {
                return [
                    { id: "title", type: "p", markdown: "10:00–11:00 周会" },
                    { id: "h1", type: "h", markdown: "## 标题" }
                ];
            }
            return [];
        });
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> => {
                if (id === "c1") {
                    return attrsOf(event());
                }
                if (id === "title") {
                    return { "custom-calendar-title-block": "1" };
                }
                return {};
            }
        );
        await expect(readMeetingDetail("c1")).resolves.toMatchObject({
            hasConclusion: true
        });
    });
});

describe("readMeetingHasConclusion", () => {
    function arrangeCallout(
        children: { id: string; type: string; markdown?: string }[],
        childAttrs: Record<string, Record<string, string>> = {}
    ): void {
        getChildBlocks.mockImplementation(async (id: string) =>
            id === "c1" ? children : []
        );
        getBlockAttrs.mockImplementation(
            async (id: string): Promise<Record<string, string>> => {
                if (id === "title") {
                    return { "custom-calendar-title-block": "1" };
                }
                return childAttrs[id] ?? {};
            }
        );
    }

    it("ignores the marked title block and action items", async () => {
        arrangeCallout(
            [
                { id: "title", type: "p", markdown: "10:00–11:00 周会" },
                { id: "a1", type: "i", markdown: "- 行动项" }
            ],
            { a1: { "custom-calendar-action": "1" } }
        );
        await expect(readMeetingHasConclusion("c1")).resolves.toBe(false);
    });

    it("reports a conclusion paragraph and nested containers under the callout", async () => {
        arrangeCallout(
            [
                { id: "title", type: "p", markdown: "10:00–11:00 周会" },
                { id: "quote", type: "b", markdown: "" },
                { id: "inner", type: "p", markdown: "决定一" }
            ],
            {}
        );
        await expect(readMeetingHasConclusion("c1")).resolves.toBe(true);
    });
});
