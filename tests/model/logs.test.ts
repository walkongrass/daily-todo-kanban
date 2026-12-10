import { beforeEach, describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { TaskValidationError } from "@/model/errors";
import {
    addAutoLog,
    addLog,
    formatLogLine,
    loadLogs,
    loadLogsForTasks
} from "@/model/logs";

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
const appendOk = (id: string) => ok([{ doOperations: [{ id }] }]);
const urls = (): string[] => calls.map((call) => call.url);
const callsTo = (url: string): RecordedCall[] => calls.filter((call) => call.url === url);

const NOW = new Date(2026, 11, 7, 14, 30);
const LINE = "2026-12-07 14:30 · 完成联调";

describe("formatLogLine", () => {
    it("prefixes the timestamp and trims the text", () => {
        expect(formatLogLine(NOW, " 完成联调 ")).toBe(LINE);
    });

    it("folds line breaks into spaces", () => {
        expect(formatLogLine(NOW, " 完成联调\n并记录结果 ")).toBe(
            "2026-12-07 14:30 · 完成联调 并记录结果"
        );
        expect(formatLogLine(NOW, "先联调\r\n再回归")).toBe(
            "2026-12-07 14:30 · 先联调 再回归"
        );
    });

    it.each(["", "   ", "\n", " \r\n "])(
        "rejects blank text without a timestamp (%j)",
        (text) => {
            expect(() => formatLogLine(NOW, text)).toThrow(TaskValidationError);
        }
    );
});

describe("addLog", () => {
    it("appends a paragraph and marks it as a progress log", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                expect(body).toEqual({ parentID: "t1", dataType: "markdown", data: LINE });
                return appendOk("p1");
            },
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({ id: "p1", attrs: { "custom-todo-log": "1" } });
                return ok(null);
            }
        });

        const entry = await addLog("t1", " 完成联调 ", NOW);

        expect(entry).toEqual({ id: "p1", content: LINE, created: "", auto: false });
        expect(urls()).toEqual(["/api/block/appendBlock", "/api/attr/setBlockAttrs"]);
    });

    it("marks an automatic entry separately from a manual one", async () => {
        fakeKernel({
            "/api/block/appendBlock": () => appendOk("p2"),
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "p2",
                    attrs: {
                        "custom-todo-log": "1",
                        "custom-todo-log-auto": "1"
                    }
                });
                return ok(null);
            }
        });

        const entry = await addAutoLog("t1", "状态：未开始 → 进行中", NOW);

        expect(entry).toEqual({
            id: "p2",
            content: "2026-12-07 14:30 · 状态：未开始 → 进行中",
            created: "",
            auto: true
        });
    });

    it("normalizes the text before appending it", async () => {
        fakeKernel({
            "/api/block/appendBlock": (body) => {
                expect(body.data).toBe("2026-12-07 14:30 · 完成联调 并记录结果");
                return appendOk("p1");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        await addLog("t1", " 完成联调\n并记录结果 ", NOW);

        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(1);
    });

    it.each(["", "   ", "\n", " \r\n "])(
        "rejects blank text without touching the kernel (%j)",
        async (text) => {
            fakeKernel({});

            await expect(addLog("t1", text, NOW)).rejects.toBeInstanceOf(TaskValidationError);
            expect(calls).toHaveLength(0);
        }
    );
});

describe("loadLogs", () => {
    it("queries only marked log children of the task, oldest first", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                expect(stmt).toContain("SELECT b.id, b.content, b.created");
                expect(stmt).toContain("FROM blocks b");
                expect(stmt).toContain("b.parent_id='t1'");
                expect(stmt).toContain(
                    "b.id IN (SELECT block_id FROM attributes WHERE name='custom-todo-log' AND value='1')"
                );
                expect(stmt).toContain("custom-todo-log-auto");
                expect(stmt).toContain("ORDER BY b.created ASC");
                // An explicit LIMIT disables the kernel's implicit 64-row cap.
                expect(stmt).toMatch(/\bLIMIT 1000000\b/);
                return ok([
                    {
                        id: "p1",
                        content: "2026-12-07 09:00 · 开始",
                        created: "20261207090000-aaaaaaa",
                        auto: null
                    },
                    {
                        id: "p2",
                        content: "2026-12-07 14:30 · 完成联调",
                        created: "20261207143000-bbbbbbb",
                        auto: "1"
                    }
                ]);
            }
        });

        await expect(loadLogs("t1")).resolves.toEqual([
            {
                id: "p1",
                content: "2026-12-07 09:00 · 开始",
                created: "20261207090000-aaaaaaa",
                auto: false
            },
            {
                id: "p2",
                content: "2026-12-07 14:30 · 完成联调",
                created: "20261207143000-bbbbbbb",
                auto: true
            }
        ]);
        expect(urls()).toEqual(["/api/query/sql"]);
    });

    it("returns an empty list when the task has no progress logs", async () => {
        fakeKernel({ "/api/query/sql": () => ok([]) });

        await expect(loadLogs("t1")).resolves.toEqual([]);
    });
});

describe("loadLogsForTasks", () => {
    it("returns an empty map without querying for no task ids", async () => {
        fakeKernel({});
        await expect(loadLogsForTasks([])).resolves.toEqual(new Map());
        expect(calls).toHaveLength(0);
    });

    it("queries all children in one statement and groups them by task", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("b.parent_id IN ('t1','t2')");
                expect(body.stmt).toContain("ORDER BY b.created ASC");
                expect(body.stmt).toMatch(/\bLIMIT 1000000\b/);
                return ok([
                    { task_id: "t1", id: "p1", content: "a", created: "1", auto: null },
                    { task_id: "t2", id: "p2", content: "b", created: "2", auto: "1" },
                    { task_id: "t1", id: "p3", content: "c", created: "3", auto: null }
                ]);
            }
        });
        const result = await loadLogsForTasks(["t1", "t2"]);
        expect(result.get("t1")?.map((entry) => entry.id)).toEqual(["p1", "p3"]);
        expect(result.get("t2")).toEqual([
            { id: "p2", content: "b", created: "2", auto: true }
        ]);
    });

    it("escapes single quotes in task ids", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("b.parent_id IN ('t''1')");
                return ok([]);
            }
        });
        await loadLogsForTasks(["t'1"]);
    });
});
