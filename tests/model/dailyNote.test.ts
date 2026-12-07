import { beforeEach, describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { UnsupportedTemplateError } from "@/model/dates";
import {
    DailyNoteConfigError,
    ensureDailyNote,
    findDailyNote,
    getDailyNoteDate,
    getDocBox,
    listNotebooksWithDailyNotes
} from "@/model/dailyNote";

const DEFAULT_TEMPLATE = '/daily note/{{now | date "2006/01"}}/{{now | date "2006-01-02"}}';

interface RecordedCall {
    url: string;
    body: any;
}

let calls: RecordedCall[] = [];

beforeEach(() => {
    calls = [];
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

describe("findDailyNote", () => {
    it("finds the daily note document by attribute inside the notebook", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("custom-dailynote-20261209");
                expect(body.stmt).toContain("nb");
                expect(body.stmt).toContain("b.type = 'd'");
                return ok([{ id: "d1" }]);
            }
        });
        expect(await findDailyNote("nb", "2026-12-09")).toBe("d1");
    });

    it("returns null when no document carries the attribute", async () => {
        fakeKernel({ "/api/query/sql": () => ok([]) });
        expect(await findDailyNote("nb", "2026-12-09")).toBeNull();
    });
});

describe("ensureDailyNote", () => {
    it("reuses an existing daily note without creating anything", async () => {
        fakeKernel({ "/api/query/sql": () => ok([{ id: "d1" }]) });

        expect(await ensureDailyNote("nb", "2026-12-09", "2026-12-09")).toBe("d1");
        expect(urls()).toEqual(["/api/query/sql"]);
        expect(callsTo("/api/filetree/createDailyNote")).toHaveLength(0);
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
    });

    it("creates today's daily note and always backfills the daily-note attribute", async () => {
        fakeKernel({
            "/api/query/sql": () => ok([]),
            "/api/filetree/createDailyNote": (body) => {
                expect(body).toEqual({ notebook: "nb" });
                return ok({ id: "d1" });
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await ensureDailyNote("nb", "2026-12-09", "2026-12-09")).toBe("d1");
        expect(urls()).toEqual([
            "/api/query/sql",
            "/api/filetree/createDailyNote",
            "/api/attr/setBlockAttrs"
        ]);
        expect(callsTo("/api/notebook/getNotebookConf")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")[0].body).toEqual({
            id: "d1",
            attrs: { "custom-dailynote-20261209": "20261209" }
        });
    });

    it("creates a non-today daily note from the path template and sets its attribute", async () => {
        fakeKernel({
            "/api/query/sql": () => ok([]),
            "/api/notebook/getNotebookConf": () =>
                ok({ box: "nb", name: "N", conf: { dailyNoteSavePath: DEFAULT_TEMPLATE } }),
            "/api/filetree/getIDsByHPath": () => ok([]),
            "/api/filetree/createDocWithMd": () => ok("d2"),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await ensureDailyNote("nb", "2026-12-09", "2026-12-07")).toBe("d2");
        expect(urls()).toEqual([
            "/api/query/sql",
            "/api/notebook/getNotebookConf",
            "/api/filetree/getIDsByHPath",
            "/api/filetree/createDocWithMd",
            "/api/attr/setBlockAttrs"
        ]);
        expect(callsTo("/api/filetree/getIDsByHPath")[0].body).toEqual({
            notebook: "nb",
            path: "/daily note/2026/12/2026-12-09"
        });
        expect(callsTo("/api/filetree/createDocWithMd")[0].body).toEqual({
            notebook: "nb",
            path: "/daily note/2026/12/2026-12-09",
            markdown: ""
        });
        expect(callsTo("/api/attr/setBlockAttrs")[0].body).toEqual({
            id: "d2",
            attrs: { "custom-dailynote-20261209": "20261209" }
        });
    });

    it("reuses an existing hpath document for a non-today date instead of creating a duplicate", async () => {
        fakeKernel({
            "/api/query/sql": () => ok([]),
            "/api/notebook/getNotebookConf": () =>
                ok({ box: "nb", name: "N", conf: { dailyNoteSavePath: DEFAULT_TEMPLATE } }),
            "/api/filetree/getIDsByHPath": () => ok(["d3"]),
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        expect(await ensureDailyNote("nb", "2026-12-09", "2026-12-07")).toBe("d3");
        expect(urls()).toEqual([
            "/api/query/sql",
            "/api/notebook/getNotebookConf",
            "/api/filetree/getIDsByHPath",
            "/api/attr/setBlockAttrs"
        ]);
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")[0].body).toEqual({
            id: "d3",
            attrs: { "custom-dailynote-20261209": "20261209" }
        });
    });

    it("checks for duplicates before the non-idempotent createDocWithMd on repeat calls", async () => {
        let attrExists = false;
        fakeKernel({
            "/api/query/sql": () => ok(attrExists ? [{ id: "d2" }] : []),
            "/api/notebook/getNotebookConf": () =>
                ok({ box: "nb", name: "N", conf: { dailyNoteSavePath: DEFAULT_TEMPLATE } }),
            "/api/filetree/getIDsByHPath": () => ok([]),
            "/api/filetree/createDocWithMd": () => ok("d2"),
            "/api/attr/setBlockAttrs": () => {
                attrExists = true;
                return ok(null);
            }
        });

        expect(await ensureDailyNote("nb", "2026-12-09", "2026-12-07")).toBe("d2");
        expect(await ensureDailyNote("nb", "2026-12-09", "2026-12-07")).toBe("d2");
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(1);
        expect(urls()).toEqual([
            "/api/query/sql",
            "/api/notebook/getNotebookConf",
            "/api/filetree/getIDsByHPath",
            "/api/filetree/createDocWithMd",
            "/api/attr/setBlockAttrs",
            "/api/query/sql"
        ]);
    });

    it.each(["", "   "])(
        "throws DailyNoteConfigError when dailyNoteSavePath is empty (%j)",
        async (dailyNoteSavePath) => {
            fakeKernel({
                "/api/query/sql": () => ok([]),
                "/api/notebook/getNotebookConf": () =>
                    ok({ box: "nb", name: "N", conf: { dailyNoteSavePath } })
            });

            await expect(ensureDailyNote("nb", "2026-12-09", "2026-12-07")).rejects.toBeInstanceOf(
                DailyNoteConfigError
            );
            expect(callsTo("/api/filetree/getIDsByHPath")).toHaveLength(0);
            expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
        }
    );

    it("propagates UnsupportedTemplateError from path rendering", async () => {
        fakeKernel({
            "/api/query/sql": () => ok([]),
            "/api/notebook/getNotebookConf": () =>
                ok({ box: "nb", name: "N", conf: { dailyNoteSavePath: "/daily/{{now | WeekdayCN}}" } })
        });

        await expect(ensureDailyNote("nb", "2026-12-09", "2026-12-07")).rejects.toBeInstanceOf(
            UnsupportedTemplateError
        );
        expect(callsTo("/api/filetree/getIDsByHPath")).toHaveLength(0);
        expect(callsTo("/api/filetree/createDocWithMd")).toHaveLength(0);
    });
});

describe("document lookups", () => {
    it("parses the daily note date from block attributes", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "d1" });
                return ok({ "custom-dailynote-20261209": "20261209", "custom-todo": "1" });
            }
        });
        expect(await getDailyNoteDate("d1")).toBe("2026-12-09");
    });

    it("returns null when the document has no valid daily note attribute", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () => ok({ "custom-dailynote-20261209": "", other: "x" })
        });
        expect(await getDailyNoteDate("d1")).toBeNull();
    });

    it("reads the document box with a type='d' query", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("SELECT box FROM blocks");
                expect(body.stmt).toContain("id='d1'");
                expect(body.stmt).toContain("type='d'");
                return ok([{ box: "nb" }]);
            }
        });
        expect(await getDocBox("d1")).toBe("nb");
    });

    it("returns null for the box when the document is not found", async () => {
        fakeKernel({ "/api/query/sql": () => ok([]) });
        expect(await getDocBox("d1")).toBeNull();
    });

    it("lists only open notebooks that have a daily note save path", async () => {
        fakeKernel({
            "/api/notebook/lsNotebooks": () =>
                ok({
                    notebooks: [
                        { id: "nb1", name: "One" },
                        { id: "nb2", name: "Two" },
                        { id: "nb3", name: "Three", closed: true },
                        { id: "nb4", name: "Four" }
                    ]
                }),
            "/api/notebook/getNotebookConf": (body) => {
                const paths: Record<string, string> = {
                    nb1: DEFAULT_TEMPLATE,
                    nb2: "",
                    nb3: DEFAULT_TEMPLATE,
                    nb4: "   "
                };
                return ok({
                    box: body.notebook,
                    name: "",
                    conf: { dailyNoteSavePath: paths[body.notebook] }
                });
            }
        });

        expect(await listNotebooksWithDailyNotes()).toEqual([
            { id: "nb1", name: "One", dailyNoteSavePath: DEFAULT_TEMPLATE }
        ]);
    });
});
