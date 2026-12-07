import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
/** Monthly aggregation target: the existing parent document, not a month doc. */
const MONTH_PATH = "/daily note/2026/12";
const MARKER_KEY = `daily-todo-month-doc:nb:${MONTH}`;
/** Realistic notebook-relative storage path; never a human-readable path. */
const STORAGE_PATH = "/20261207000000-abcdefg.sy";

interface RecordedCall {
    url: string;
    body: any;
}

let calls: RecordedCall[] = [];

beforeEach(() => {
    calls = [];
    localStorage.clear();
    setMessages({
        monthNoteTitle: "本月日记（自动生成）",
        monthNoteEmpty: "本月暂无日记"
    });
});

afterEach(() => {
    Reflect.deleteProperty(navigator, "locks");
    localStorage.clear();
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

function childBlocksRoute(
    docId: string,
    docChildren: { id: string; type: string }[],
    nested: Record<string, { id: string; type: string }[]> = {}
): (body: any) => any {
    return (body) => ok(nested[body.id] ?? (body.id === docId ? docChildren : []));
}

function attrsRoute(attrsById: Record<string, Record<string, string>>): (body: any) => any {
    return (body) => ok(attrsById[body.id] ?? {});
}

function makeProtyle(rootID: string | null, storagePath = STORAGE_PATH): IProtyle {
    return {
        block: rootID === null ? {} : { rootID },
        path: storagePath
    } as unknown as IProtyle;
}

interface FakeLockManager {
    requests: string[];
    request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

/**
 * Installs a minimal Web Locks implementation on `navigator`, serializing
 * callbacks like the real API. Returns the recorded lock names.
 */
function mockLocks(): FakeLockManager {
    const requests: string[] = [];
    let tail: Promise<unknown> = Promise.resolve();
    const manager: FakeLockManager = {
        requests,
        request<T>(name: string, callback: () => Promise<T>): Promise<T> {
            requests.push(name);
            const run = tail.then(callback, callback);
            tail = run.then(
                () => undefined,
                () => undefined
            );
            return run;
        }
    };
    Object.defineProperty(navigator, "locks", { configurable: true, value: manager });
    return manager;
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
    it("returns the parent directory of the rendered first-day daily note", () => {
        expect(monthNotePath(DEFAULT_TEMPLATE, "2026-12")).toBe(MONTH_PATH);
        expect(monthNotePath(DEFAULT_TEMPLATE, "2026-01")).toBe("/daily note/2026/01");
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

    it("throws when the parent is the notebook root", () => {
        expect(() => monthNotePath('{{now | date "2006-01-02"}}', MONTH)).toThrow(/root/);
        expect(() => monthNotePath("", MONTH)).toThrow(/root/);
    });
});

describe("monthEmbedMarkdown", () => {
    it("embeds the whole document with a single-row query", () => {
        expect(monthEmbedMarkdown("d1")).toBe("{{SELECT * FROM blocks WHERE id='d1' LIMIT 1}}");
    });
});

describe("listMonthDailyNotes", () => {
    it("queries by attribute, filters the exact month and returns sorted unique days", async () => {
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
                        id: "d1b",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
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
                    },
                    // Duplicate SQL row for the same document.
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

    it("deduplicates the same document if SQL returns it under two dates", async () => {
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    { id: "d1", name: "custom-dailynote-20261205", hpath: "/d5" },
                    { id: "d1", name: "custom-dailynote-20261201", hpath: "/d1" }
                ])
        });

        expect(await listMonthDailyNotes("nb", MONTH)).toEqual([
            { docId: "d1", date: "2026-12-01", hpath: "/d1" }
        ]);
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
            },
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "m1" });
                return ok({ "custom-todo-month-note": MONTH });
            }
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m1");
        expect(urls()).toEqual([
            "/api/notebook/getNotebookConf",
            "/api/filetree/getIDsByHPath",
            "/api/attr/getBlockAttrs"
        ]);
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("backfills the month attribute when reusing an untagged path document", async () => {
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok(["m1"]),
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m1");
        expect(callsTo("/api/attr/setBlockAttrs")[0].body).toEqual({
            id: "m1",
            attrs: { "custom-todo-month-note": MONTH }
        });
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
    });

    it("creates the document at the derived path, tags it and records the shared marker", async () => {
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
        expect(localStorage.getItem(MARKER_KEY)).toBe("m2");
    });

    it("reuses the shared marker on repeated calls without another lookup", async () => {
        let created = false;
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok(created ? ["m2"] : []),
            "/api/filetree/createDocWithMd": () => {
                created = true;
                return ok("m2");
            },
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/filetree/getHPathByID": (body) => {
                expect(body).toEqual({ id: "m2" });
                return ok(MONTH_PATH);
            }
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m2");
        expect(await ensureMonthNote("nb", MONTH)).toBe("m2");
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(1);
        expect(callsTo("/api/filetree/getIDsByHPath")).toHaveLength(1);
        expect(callsTo("/api/notebook/getNotebookConf")).toHaveLength(2);
        expect(callsTo("/api/filetree/getHPathByID")).toHaveLength(1);
    });

    it("returns a pre-existing marker after verifying it targets the parent path", async () => {
        localStorage.setItem(MARKER_KEY, "m9");
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getHPathByID": (body) => {
                expect(body).toEqual({ id: "m9" });
                return ok(MONTH_PATH);
            }
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m9");
        expect(urls()).toEqual([
            "/api/notebook/getNotebookConf",
            "/api/filetree/getHPathByID"
        ]);
    });

    it("trims whitespace around the stored marker before looking it up", async () => {
        localStorage.setItem(MARKER_KEY, "  m9  ");
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getHPathByID": (body) => {
                expect(body).toEqual({ id: "m9" });
                return ok(MONTH_PATH);
            }
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m9");
    });

    it("drops a legacy YYYY-MM marker and targets the parent document instead", async () => {
        localStorage.setItem(MARKER_KEY, "legacy");
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getHPathByID": (body) => {
                expect(body).toEqual({ id: "legacy" });
                // Marker written by the previous build pointed at the
                // now-obsolete month-named document.
                return ok("/daily note/2026/12/2026-12");
            },
            "/api/filetree/getIDsByHPath": (body) => {
                expect(body).toEqual({ notebook: "nb", path: MONTH_PATH });
                return ok(["parent1"]);
            },
            "/api/attr/getBlockAttrs": (body) => {
                // Only the parent document is inspected; the legacy doc is
                // never targeted.
                expect(body).toEqual({ id: "parent1" });
                return ok({ "custom-todo-month-note": MONTH });
            }
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("parent1");
        expect(localStorage.getItem(MARKER_KEY)).toBeNull();
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
        expect(callsTo("/api/block/deleteBlock")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("clears a deleted document's marker even though getBlockAttrs returns empty data", async () => {
        localStorage.setItem(MARKER_KEY, "deleted");
        fakeKernel({
            // SiYuan 3.8.3 answers code 0 with empty data for a missing block,
            // so this call must not be used to validate the marker.
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/filetree/getHPathByID": (body) => {
                expect(body).toEqual({ id: "deleted" });
                throw new Error("block not found");
            },
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok([]),
            "/api/filetree/createDocWithMd": () => ok("m3"),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await ensureMonthNote("nb", MONTH)).toBe("m3");
        expect(localStorage.getItem(MARKER_KEY)).toBe("m3");
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(1);
        expect(callsTo("/api/attr/getBlockAttrs")).toHaveLength(0);
    });

    it("shares one create between concurrent calls in one window", async () => {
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

    it("uses a named Web Lock across windows when the API is available", async () => {
        const locks = mockLocks();
        let created = false;
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok(created ? ["m2"] : []),
            "/api/filetree/createDocWithMd": () => {
                created = true;
                return ok("m2");
            },
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/filetree/getHPathByID": () => ok(MONTH_PATH)
        });

        const first = ensureMonthNote("nb", MONTH);
        const second = ensureMonthNote("nb", MONTH);
        expect(await Promise.all([first, second])).toEqual(["m2", "m2"]);
        expect(locks.requests).toEqual([
            `daily-todo-month-ensure:nb:${MONTH}`,
            `daily-todo-month-ensure:nb:${MONTH}`
        ]);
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

    it("throws when the daily notes would have the notebook root as parent", async () => {
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute('{{now | date "2006-01-02"}}')
        });

        await expect(ensureMonthNote("nb", MONTH)).rejects.toThrow(/root/);
        expect(callsTo("/api/filetree/getIDsByHPath")).toHaveLength(0);
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
    });
});

describe("updateMonthNote", () => {
    it("appends a tagged section heading, a heading per day, and tagged whole-note embeds", async () => {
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
            "/api/block/getChildBlocks": childBlocksRoute("m1", [{ id: "user1", type: "p" }]),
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
            {
                id: "new3",
                attrs: {
                    "custom-todo-month-day": "2026-12-01",
                    "custom-todo-month-doc": "d1"
                }
            },
            { id: "new4", attrs: { "custom-todo-month-day": "2026-12-02" } },
            {
                id: "new5",
                attrs: {
                    "custom-todo-month-day": "2026-12-02",
                    "custom-todo-month-doc": "d2"
                }
            }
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

    it("skips all writes when the strict managed state matches", async () => {
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "sec", type: "h" },
                { id: "day", type: "h" },
                { id: "embed", type: "query_embed" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                day: { "custom-todo-month-day": "2026-12-01" },
                embed: {
                    "custom-todo-month-day": "2026-12-01",
                    "custom-todo-month-doc": "d1"
                }
            })
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(callsTo("/api/block/deleteBlock")).toHaveLength(0);
        expect(callsTo("/api/block/appendBlock")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("rebuilds when the section heading was converted to a paragraph", async () => {
        const deleted: string[] = [];
        const appended: { id: string; markdown: string }[] = [];
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "sec", type: "p" },
                { id: "day", type: "h" },
                { id: "embed", type: "query_embed" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                day: { "custom-todo-month-day": "2026-12-01" },
                embed: {
                    "custom-todo-month-day": "2026-12-01",
                    "custom-todo-month-doc": "d1"
                }
            }),
            "/api/block/deleteBlock": (body) => {
                deleted.push(body.id);
                return ok(null);
            },
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(deleted).toEqual(["sec", "day", "embed"]);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            "### 2026-12-01",
            monthEmbedMarkdown("d1")
        ]);
    });

    it("skips all writes when an empty month is already rendered", async () => {
        fakeKernel({
            "/api/query/sql": () => ok([]),
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "sec", type: "h" },
                { id: "empty", type: "p" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                empty: { "custom-todo-month-section": MONTH }
            })
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(callsTo("/api/block/deleteBlock")).toHaveLength(0);
        expect(callsTo("/api/block/appendBlock")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("rebuilds when an empty month gains its first daily note", async () => {
        const deleted: string[] = [];
        const appended: { id: string; markdown: string }[] = [];
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "sec", type: "h" },
                { id: "empty", type: "p" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                empty: { "custom-todo-month-section": MONTH }
            }),
            "/api/block/deleteBlock": (body) => {
                deleted.push(body.id);
                return ok(null);
            },
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(deleted).toEqual(["sec", "empty"]);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            "### 2026-12-01",
            monthEmbedMarkdown("d1")
        ]);
    });

    it("rebuilds when the embed for a matching date is missing", async () => {
        const appended: { id: string; markdown: string }[] = [];
        const deleted: string[] = [];
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "sec", type: "h" },
                { id: "day", type: "h" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                day: { "custom-todo-month-day": "2026-12-01" }
            }),
            "/api/block/deleteBlock": (body) => {
                deleted.push(body.id);
                return ok(null);
            },
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(deleted).toEqual(["sec", "day"]);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            "### 2026-12-01",
            monthEmbedMarkdown("d1")
        ]);
    });

    it("rebuilds when a daily note was recreated with a new document id on the same date", async () => {
        const appended: { id: string; markdown: string }[] = [];
        const deleted: string[] = [];
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1-new",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "sec", type: "h" },
                { id: "day", type: "h" },
                { id: "embed", type: "query_embed" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                day: { "custom-todo-month-day": "2026-12-01" },
                embed: {
                    "custom-todo-month-day": "2026-12-01",
                    "custom-todo-month-doc": "d1-old"
                }
            }),
            "/api/block/deleteBlock": (body) => {
                deleted.push(body.id);
                return ok(null);
            },
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(deleted).toEqual(["sec", "day", "embed"]);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            "### 2026-12-01",
            monthEmbedMarkdown("d1-new")
        ]);
    });

    it("rebuilds when an extra tagged day block is present", async () => {
        const deleted: string[] = [];
        const appended: { id: string; markdown: string }[] = [];
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "sec", type: "h" },
                { id: "day", type: "h" },
                { id: "embed", type: "query_embed" },
                { id: "stray", type: "h" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                day: { "custom-todo-month-day": "2026-12-01" },
                embed: {
                    "custom-todo-month-day": "2026-12-01",
                    "custom-todo-month-doc": "d1"
                },
                stray: { "custom-todo-month-day": "2026-12-02" }
            }),
            "/api/block/deleteBlock": (body) => {
                deleted.push(body.id);
                return ok(null);
            },
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(deleted).toEqual(["sec", "day", "embed", "stray"]);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            "### 2026-12-01",
            monthEmbedMarkdown("d1")
        ]);
    });

    it("rebuilds the managed section when the day set changes, leaving user blocks alone", async () => {
        const appended: { id: string; markdown: string }[] = [];
        const deleted: string[] = [];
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
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "user1", type: "p" },
                { id: "sec", type: "h" },
                { id: "day1", type: "h" },
                { id: "embed1", type: "query_embed" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                day1: { "custom-todo-month-day": "2026-12-01" },
                embed1: {
                    "custom-todo-month-day": "2026-12-01",
                    "custom-todo-month-doc": "d1"
                }
            }),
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
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": childBlocksRoute("m1", [
                { id: "day1", type: "h" },
                { id: "embed1", type: "query_embed" }
            ]),
            "/api/attr/getBlockAttrs": attrsRoute({
                day1: { "custom-todo-month-day": "2026-12-01" },
                embed1: {
                    "custom-todo-month-day": "2026-12-01",
                    "custom-todo-month-doc": "d1"
                }
            }),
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

    it("preserves untagged children nested under a managed block before deleting it", async () => {
        const appended: { id: string; markdown: string }[] = [];
        const events: string[] = [];
        const deleted: string[] = [];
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
            "/api/block/getChildBlocks": childBlocksRoute(
                "m1",
                [
                    { id: "sec", type: "h" },
                    { id: "day", type: "h" },
                    { id: "embed", type: "query_embed" }
                ],
                { sec: [{ id: "userChild", type: "p" }] }
            ),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH },
                day: { "custom-todo-month-day": "2026-12-01" },
                embed: {
                    "custom-todo-month-day": "2026-12-01",
                    "custom-todo-month-doc": "d1"
                }
            }),
            "/api/block/moveBlock": (body) => {
                events.push(`move:${body.id}`);
                expect(body.parentID).toBe("m1");
                return ok(null);
            },
            "/api/block/deleteBlock": (body) => {
                events.push(`delete:${body.id}`);
                deleted.push(body.id);
                return ok(null);
            },
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(events).toEqual([
            "move:userChild",
            "delete:sec",
            "delete:day",
            "delete:embed"
        ]);
        expect(deleted).not.toContain("userChild");
    });

    it("aborts before deleting anything when a user child cannot be moved", async () => {
        const appended: { id: string; markdown: string }[] = [];
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    {
                        id: "d1",
                        name: "custom-dailynote-20261201",
                        hpath: "/daily note/2026/12/2026-12-01"
                    }
                ]),
            "/api/block/getChildBlocks": childBlocksRoute(
                "m1",
                [{ id: "sec", type: "h" }],
                { sec: [{ id: "userChild", type: "p" }] }
            ),
            "/api/attr/getBlockAttrs": attrsRoute({
                sec: { "custom-todo-month-section": MONTH }
            }),
            "/api/block/moveBlock": () => {
                throw new Error("move rejected");
            },
            "/api/block/deleteBlock": () => ok(null),
            "/api/block/appendBlock": appendRoute(appended),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        await expect(updateMonthNote("nb", MONTH, "m1")).rejects.toThrow(
            /failed to preserve child userChild/
        );
        expect(callsTo("/api/block/deleteBlock")).toHaveLength(0);
        expect(callsTo("/api/block/appendBlock")).toHaveLength(0);
    });

    it("ensures the monthly note first when no document id is supplied", async () => {
        const appended: { id: string; markdown: string }[] = [];
        fakeKernel({
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok(["m1"]),
            "/api/attr/getBlockAttrs": (body) =>
                body.id === "m1" ? ok({ "custom-todo-month-note": MONTH }) : ok({}),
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

    it("recovers after the user deletes the monthly note and the marker is stale", async () => {
        localStorage.setItem(MARKER_KEY, "deleted");
        const appended: { id: string; markdown: string }[] = [];
        fakeKernel({
            // A missing block id returns code 0 with empty data on 3.8.3.
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/filetree/getHPathByID": (body) => {
                expect(body).toEqual({ id: "deleted" });
                throw new Error("block not found");
            },
            "/api/notebook/getNotebookConf": notebookConfRoute(),
            "/api/filetree/getIDsByHPath": () => ok([]),
            "/api/filetree/createDocWithMd": () => ok("m4"),
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/query/sql": () => ok([]),
            "/api/block/getChildBlocks": () => ok([]),
            "/api/block/appendBlock": appendRoute(appended)
        });

        expect(await updateMonthNote("nb", MONTH)).toBe("m4");
        expect(localStorage.getItem(MARKER_KEY)).toBe("m4");
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(1);
        expect(appended.map((entry) => entry.markdown)).toEqual([
            `## ${t("monthNoteTitle")}`,
            t("monthNoteEmpty")
        ]);
        expect(
            callsTo("/api/block/appendBlock").every((call) => call.body.parentID === "m4")
        ).toBe(true);
    });

    it("serializes concurrent updates in one window without the lock API", async () => {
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

    it("uses a named Web Lock for updates when the API is available", async () => {
        const locks = mockLocks();
        fakeKernel({
            "/api/query/sql": () => ok([]),
            "/api/block/getChildBlocks": () => ok([]),
            "/api/block/appendBlock": appendRoute([]),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await updateMonthNote("nb", MONTH, "m1")).toBe("m1");
        expect(locks.requests).toEqual([`daily-todo-month-update:nb:${MONTH}`]);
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

        expect(await getMonthNoteInfo(makeProtyle("m1"), "nb")).toEqual({
            docId: "m1",
            month: MONTH
        });
        expect(urls()).toEqual(["/api/attr/getBlockAttrs"]);
    });

    it("does not identify a document by its path without the attribute", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () => ok({})
        });

        // Even a protyle.path equal to the parent/aggregate path is ignored:
        // identification is attribute-only.
        expect(await getMonthNoteInfo(makeProtyle("m1", MONTH_PATH), "nb")).toBeNull();
        expect(callsTo("/api/filetree/getHPathByID")).toHaveLength(0);
        expect(callsTo("/api/notebook/getNotebookConf")).toHaveLength(0);
    });

    it("ignores an invalid month attribute", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () => ok({ "custom-todo-month-note": "2026-13" })
        });

        expect(await getMonthNoteInfo(makeProtyle("m1"), "nb")).toBeNull();
    });

    it("returns null without kernel calls when the document id is missing", async () => {
        fakeKernel({});

        expect(await getMonthNoteInfo(makeProtyle(null), "nb")).toBeNull();
        expect(calls).toHaveLength(0);
    });
});
