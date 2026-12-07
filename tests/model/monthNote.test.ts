import { beforeEach, describe, expect, it } from "vitest";
import type { IProtyle } from "siyuan";
import { configureApi } from "@/api";
import { setMessages, t } from "@/i18n";
import { UnsupportedTemplateError } from "@/model/dates";
import {
    ensureMonthNote,
    getMonthNoteInfo,
    listMonthDailyNotes,
    monthEmbedMarkdown,
    monthNotePath,
    monthOfDate,
    updateMonthNote
} from "@/model/monthNote";

const DEFAULT_TEMPLATE = '/daily note/{{now | date "2006/01"}}/{{now | date "2006-01-02"}}';
const MONTH = "2026-12";
const MONTH_PATH = "/daily note/2026/12/2026-12";

interface RecordedCall {
    url: string;
    body: any;
}

let calls: RecordedCall[] = [];

beforeEach(() => {
    calls = [];
    setMessages({
        monthNoteTitle: "月度日记",
        monthNoteEmpty: "本月暂无日记"
    });
});

function fakeKernel(routes: Record<string, (body: any) => any>): void {
    configureApi(async (url, body) => {
        calls.push({ url, body });
        const handler = routes[url];
        if (!handler) {
            throw new Error(`unexpected kernel call: ${url}`);
        }
        return handler(body);
    });
}

const ok = (data: any) => ({ code: 0, msg: "", data });
const urls = (): string[] => calls.map((call) => call.url);
const callsTo = (url: string): RecordedCall[] => calls.filter((call) => call.url === url);

function notebookConfRoute(path = DEFAULT_TEMPLATE): (body: any) => any {
    return (body) => {
        expect(body).toEqual({ notebook: "nb" });
        return ok({ box: "nb", name: "N", conf: { dailyNoteSavePath: path } });
    };
}

/** Records every appendBlock markdown and returns sequential block ids. */
function appendRoute(appended: { id: string; markdown: string }[], prefix = "new"): (body: any) => any {
    let seq = 0;
    return (body) => {
        const id = `${prefix}${++seq}`;
        appended.push({ id, markdown: body.data });
        return ok([{ doOperations: [{ id }] }]);
    };
}

function makeProtyle(rootID: string | null, path?: string): IProtyle {
    return {
        block: rootID === null ? {} : { rootID },
        path
    } as unknown as IProtyle;
}

describe("monthOfDate", () => {
    it("takes the YYYY-MM prefix of a date", () => {
        expect(monthOfDate("2026-12-07")).toBe("2026-12");
        expect(monthOfDate("2026-01-01")).toBe("2026-01");
    });

    it.each(["2026-12", "2026-13-01", "2026-12-32", "", "20261207"])(
        "throws on an invalid date string (%j)",
        (date) => {
            expect(() => monthOfDate(date)).toThrow();
        }
    );
});

describe("monthNotePath", () => {
    it("renders the first of the month and replaces the daily file with YYYY-MM", () => {
        expect(monthNotePath(DEFAULT_TEMPLATE, "2026-12")).toBe(MONTH_PATH);
        expect(monthNotePath(DEFAULT_TEMPLATE, "2026-01")).toBe("/daily note/2026/01/2026-01");
    });

    it.each(["2026-13", "2026-00", "2026-1", "202612", ""])(
        "throws on an invalid month (%j)",
        (month) => {
            expect(() => monthNotePath(DEFAULT_TEMPLATE, month)).toThrow();
        }
    );

    it("propagates UnsupportedTemplateError from the daily note template", () => {
        expect(() => monthNotePath("/daily/{{now | WeekdayCN}}", MONTH)).toThrow(
            UnsupportedTemplateError
        );
    });
});

describe("monthEmbedMarkdown", () => {
    it("embeds the whole document with a single-row query", () => {
        expect(monthEmbedMarkdown("d1")).toBe("{{SELECT * FROM blocks WHERE id='d1' LIMIT 1}}");
    });
});

describe("listMonthDailyNotes", () => {
    it("queries the month's daily-note attributes and returns documents sorted by date", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt = String(body.stmt);
                expect(stmt).toContain("custom-dailynote-202612%");
                expect(stmt).toContain("b.box='nb'");
                expect(stmt).toContain("b.type='d'");
                expect(stmt).toContain("LIMIT 1000000");
                return ok([
                    {
                        id: "d9",
                        name: "custom-dailynote-20261209",
                        hpath: "/daily note/2026/12/2026-12-09"
                    },
                    {
                        id: "other",
                        name: "custom-dailynote-20261130",
                        hpath: "/daily note/2026/11/2026-11-30"
                    },
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    },
                    {
                        id: "bad",
                        name: "custom-dailynote-202612xx",
                        hpath: "/daily note/2026/12/2026-12-xx"
                    },
                    {
                        id: "d7",
                        name: "custom-dailynote-20261207",
                        hpath: "/daily note/2026/12/2026-12-07"
                    }
                ]);
            }
        });

        expect(await listMonthDailyNotes("nb", MONTH)).toEqual([
            { docId: "d1", date: "2026-12-01", hpath: "/daily note/2026/12/2026-12-01" },
            { docId: "d7", date: "2026-12-07", hpath: "/daily note/2026/12/2026-12-07" },
            { docId: "d9", date: "2026-12-09", hpath: "/daily note/2026/12/2026-12-09" }
        ]);
        expect(urls()).toEqual(["/api/query/sql"]);
    });

    it("rejects an invalid month before querying", async () => {
        fakeKernel({});
        await expect(listMonthDailyNotes("nb", "2026-13")).rejects.toThrow();
        expect(calls).toHaveLength(0);
    });
});

describe("ensureMonthNote", () => {
    it("reuses the document at the derived path without creating it", async () => {
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": (body) => {
                expect(body).toEqual({ notebook: "nb", path: MONTH_PATH });
                return ok(["m1"]);
            }
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m1");
        expect(urls()).toEqual([
            "/api/notebook/getNotebookConf",
            "/api/filetree/getIDsByHPath"
        ]);
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("creates the document at the derived path and tags it with the month", async () => {
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok([]),
            "/api/filetree/createDocWithMd": (body) => {
                expect(body).toEqual({ notebook: "nb", path: MONTH_PATH, markdown: "" });
                return ok("m2");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m2");
        expect(callsTo("/api/attr/setBlockAttrs")[0].body).toEqual({
            id: "m2",
            attrs: { "custom-todo-month-note": MONTH }
        });
    });

    it("does not create a duplicate on a repeat call after creation", async () => {
        let created = false;
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok(created ? ["m2"] : []),
            "/api/filetree/createDocWithMd": () => {
                created = true;
                return ok("m2");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m2");
        expect(await ensureMonthNote("nb", MONTH)).toBe("m2");
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(1);
        expect(callsTo("/api/filetree/getIDsByHPath")).toHaveLength(2);
    });

    it("shares one create between concurrent calls for the same month", async () => {
        let created = false;
        let releaseLookup!: () => void;
        const lookupGate = new Promise<void>((resolve) => {
            releaseLookup = resolve;
        });
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": async () => {
                await lookupGate;
                return ok(created ? ["m2"] : []);
            },
            "/api/filetree/createDocWithMd": () => {
                created = true;
                return ok("m2");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        const first = ensureMonthNote("nb", MONTH);
        const second = ensureMonthNote("nb", MONTH);
        releaseLookup();
        expect(await Promise.all([first, second])).toEqual(["m2", "m2"]);
        expect(callsTo("/api/notebook/getNotebookConf")).toHaveLength(1);
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(1);
    });

    it("throws before creating anything when the notebook has no daily note path", async () => {
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute("   ")
        });

        await expect(ensureMonthNote("nb", MONTH)).rejects.toThrow(/daily note save path/);
        expect(callsTo("/api/filetree/getIDsByHPath")).toHaveLength(0);
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
    });
});

describe("updateMonthNote", () => {
    it("appends a tagged section heading, a heading per day, and whole-note embeds", async () => {
        const appended: { id: string; markdown: string }[] = [];
        const attrCalls: { id: string; attrs: Record<string, string | null> }[] = [];
        const deleted: string[] = [];
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d2",
                        name: "custom-dailynote-20261202",
                        hpath: "/daily note/2026/12/2026-12-02"
                    },
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": (body) => {
                expect(body).toEqual({ id: "m1" });
                return ok([{ id: "user1", type: "p" }]);
            },
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": (body) => {
                attrCalls.push(body);
                return ok(null);
            },
            "/api/block/deleteBlock": (body) => {
                deleted.push(body.id);
                return ok(null);
            }
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");

        expect(deleted).toEqual([]);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            "### 2026-12-01",
            monthEmbedMarkdown("d1"),
            "### 2026-12-02",
            monthEmbedMarkdown("d2")
        ]);
        expect(attrCalls).toEqual([
            { id: "new1", attrs: { "custom-todo-month-section": MONTH } },
            { id: "new2", attrs: { "custom-todo-month-day": "2026-12-01" } },
            { id: "new3", attrs: { "custom-todo-month-day": "2026-12-01" } },
            { id: "new4", attrs: { "custom-todo-month-day": "2026-12-02" } },
            { id: "new5", attrs: { "custom-todo-month-day": "2026-12-02" } }
        ]);
        // No daily note is ever modified.
        expect(callsTo("/api/block/appendBlock").every((call) => call.body.parentID === "m1")).toBe(
            true
        );
    });

    it("writes an empty-state paragraph when the month has no daily notes", async () => {
        const appended: { id: string; markdown: string }[] = [];
        const attrCalls: { id: string; attrs: Record<string, string | null> }[] = [];
        fakeKernel({
            "/api/query/sql": () => ok([]),
            "/api/block/getChildBlocks": () => ok([]),
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": (body) => {
                attrCalls.push(body);
                return ok(null);
            }
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            t("monthNoteEmpty")
        ]);
        expect(attrCalls).toEqual([
            { id: "new1", attrs: { "custom-todo-month-section": MONTH } },
            { id: "new2", attrs: { "custom-todo-month-section": MONTH } }
        ]);
        expect(callsTo("/api/block/deleteBlock")).toHaveLength(0);
    });

    it("skips all writes when the tagged day set and section are unchanged", async () => {
        const childAttrs: Record<string, Record<string, string>> = {
            sec: { "custom-todo-month-section": MONTH },
            day: { "custom-todo-month-day": "2026-12-01" },
            embed: { "custom-todo-month-day": "2026-12-01" }
        };
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": () =>
                ok([
                    { id: "sec", type: "h2" },
                    { id: "day", type: "h3" },
                    { id: "embed", type: "query_embed" }
                ]),
            "/api/attr/getBlockAttrs": (body) => ok(childAttrs[body.id] ?? {})
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(callsTo("/api/block/deleteBlock")).toHaveLength(0);
        expect(callsTo("/api/block/appendBlock")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("rebuilds the managed section when the day set changes, leaving user blocks alone", async () => {
        const appended: { id: string; markdown: string }[] = [];
        const deleted: string[] = [];
        const childAttrs: Record<string, Record<string, string>> = {
            sec: { "custom-todo-month-section": MONTH },
            day1: { "custom-todo-month-day": "2026-12-01" },
            embed1: { "custom-todo-month-day": "2026-12-01" }
        };
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    },
                    {
                        id: "d2",
                        name: "custom-dailynote-20261202",
                        hpath: "/daily note/2026/12/2026-12-02"
                    }
                ]),
            "/api/block/getChildBlocks": () =>
                ok([
                    { id: "user1", type: "p" },
                    { id: "sec", type: "h2" },
                    { id: "day1", type: "h3" },
                    { id: "embed1", type: "query_embed" }
                ]),
            "/api/attr/getBlockAttrs": (body) => ok(childAttrs[body.id] ?? {}),
            "/api/block/deleteBlock": (body) => {
                deleted.push(body.id);
                return ok(null);
            },
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(deleted).toEqual(["sec", "day1", "embed1"]);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            "### 2026-12-01",
            monthEmbedMarkdown("d1"),
            "### 2026-12-02",
            monthEmbedMarkdown("d2")
        ]);
    });

    it("rebuilds when the day set matches but the section marker is missing", async () => {
        const appended: { id: string; markdown: string }[] = [];
        const deleted: string[] = [];
        const childAttrs: Record<string, Record<string, string>> = {
            day1: { "custom-todo-month-day": "2026-12-01" },
            embed1: { "custom-todo-month-day": "2026-12-01" }
        };
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": () =>
                ok([
                    { id: "day1", type: "h3" },
                    { id: "embed1", type: "query_embed" }
                ]),
            "/api/attr/getBlockAttrs": (body) => ok(childAttrs[body.id] ?? {}),
            "/api/block/deleteBlock": (body) => {
                deleted.push(body.id);
                return ok(null);
            },
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(deleted).toEqual(["day1", "embed1"]);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            "### 2026-12-01",
            monthEmbedMarkdown("d1")
        ]);
    });

    it("serializes concurrent updates for the same month", async () => {
        const appended: { id: string; markdown: string }[] = [];
        let sqlCalls = 0;
        let firstQuery = true;
        let releaseSql!: () => void;
        const sqlGate = new Promise<void>((resolve) => {
            releaseSql = resolve;
        });
        fakeKernel({
            "/api/query/sql": async () => {
                sqlCalls += 1;
                if (firstQuery) {
                    firstQuery = false;
                    await sqlGate;
                }
                return ok([]);
            },
            "/api/block/getChildBlocks": () => ok([]),
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        const first = updateMonthNote("nb", MONTH, "m1");
        const second = updateMonthNote("nb", MONTH, "m1");
        await new Promise((resolve) => setTimeout(resolve, 0));
        // The second update must not start while the first is in flight.
        expect(sqlCalls).toBe(1);
        releaseSql();
        await Promise.all([first, second]);
        expect(sqlCalls).toBe(2);
    });

    it("ensures the monthly note first when no document id is supplied", async () => {
        const appended: { id: string; markdown: string }[] = [];
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok(["m1"]),
            "/api/query/sql": () => ok([]),
            "/api/block/getChildBlocks": () => ok([]),
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH)).toBe("m1");
        expect(callsTo("/api/block/appendBlock").every((call) => call.body.parentID === "m1")).toBe(
            true
        );
    });
});

describe("getMonthNoteInfo", () => {
    it("returns the month stored in the document attributes", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "m1" });
                return ok({ "custom-todo-month-note": MONTH });
            }
        });

        expect(await getMonthNoteInfo(makeProtyle("m1", "/elsewhere/whatever"), "nb")).toEqual({
            docId: "m1",
            month: MONTH
        });
        expect(urls()).toEqual(["/api/attr/getBlockAttrs"]);
    });

    it("falls back to a path equal to the derived monthly note path", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/notebook/getNotebookConf": notebookConfRoute()
        });

        expect(await getMonthNoteInfo(makeProtyle("m1", MONTH_PATH), "nb")).toEqual({
            docId: "m1",
            month: MONTH
        });
    });

    it("accepts a protyle path carrying the .sy document suffix", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/notebook/getNotebookConf": notebookConfRoute()
        });

        expect(await getMonthNoteInfo(makeProtyle("m1", `${MONTH_PATH}.sy`), "nb")).toEqual({
            docId: "m1",
            month: MONTH
        });
    });

    it("returns null when the path basename is not a month", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () => ok({})
        });

        expect(
            await getMonthNoteInfo(makeProtyle("d1", "/daily note/2026/12/2026-12-07"), "nb")
        ).toBeNull();
        expect(callsTo("/api/notebook/getNotebookConf")).toHaveLength(0);
    });

    it("returns null when the path does not match the derived monthly path", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/notebook/getNotebookConf": notebookConfRoute()
        });

        expect(
            await getMonthNoteInfo(makeProtyle("m1", "/daily note/2026/12/2026-11"), "nb")
        ).toBeNull();
    });

    it("ignores an invalid month attribute and falls back to the path", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () => ok({ "custom-todo-month-note": "2026-13" }),
            "/api/notebook/getNotebookConf": notebookConfRoute()
        });

        expect(await getMonthNoteInfo(makeProtyle("m1", MONTH_PATH), "nb")).toEqual({
            docId: "m1",
            month: MONTH
        });
    });

    it("returns null without kernel calls when the document id is missing", async () => {
        fakeKernel({});

        expect(await getMonthNoteInfo(makeProtyle(null, MONTH_PATH), "nb")).toBeNull();
        expect(calls).toHaveLength(0);
    });
});
