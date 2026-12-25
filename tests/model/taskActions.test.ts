import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureApi } from "@/api";
import { moveTaskBlock } from "@/model/dailyNote";
import { TaskValidationError } from "@/model/errors";
import type { Task } from "@/model/tasks";
import {
    adoptTask,
    adoptUnmanagedInDoc,
    createTask,
    deleteTask,
    detachTask,
    readTaskDescription,
    saveTaskDescription,
    setTaskDates,
    setTaskPriority,
    setTaskPrivate,
    setTaskProgress,
    setTaskRemind,
    markTaskRemindSent,
    setTaskStatus,
    updateTaskTitle,
    resolveCreatePrivate,
    type CreateTaskInput
} from "@/model/taskActions";

// The move strategies themselves are covered by taskMove.test.ts. Here
// moveTaskBlock is mocked so setTaskDates' contract with it (target doc,
// new start, and the possibly-changed task id) can be asserted directly.
vi.mock("@/model/dailyNote", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/model/dailyNote")>();
    return { ...actual, moveTaskBlock: vi.fn() };
});

interface RecordedCall {
    url: string;
    body: any;
}

let calls: RecordedCall[] = [];

beforeEach(() => {
    calls = [];
    vi.mocked(moveTaskBlock).mockReset();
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

const TODAY = "2026-12-07";
const NOW = new Date(2026, 11, 7, 14, 30);
const NOW_STAMP = "2026-12-07 14:30";

const TASK: Task = {
    id: "t1",
    title: "Write report",
    start: "2026-12-07",
    end: "2026-12-09",
    status: "doing",
    priority: "1",
    created: "20261207090000-abcdefg",
    docId: "d1",
    docDate: "2026-12-07",
    logCount: 2,
    marker: " ",
    progress: 0,
    description: ""
};

const BASE_INPUT: CreateTaskInput = {
    title: "Write report",
    start: TODAY,
    end: "",
    priority: "1"
};

interface CreateRoutes {
    children?: any[];
    onTaskAttrs?: (body: any) => any;
    onAppend?: (body: any) => any;
}

/** Routes for createTask when today's daily note has to be created. */
function createTaskRoutes(options: CreateRoutes = {}): Record<string, (body: any) => any> {
    return {
        "/api/query/sql": () => ok([]),
        "/api/filetree/createDailyNote": (body) => {
            expect(body).toEqual({ notebook: "nb" });
            return ok({ id: "d1" });
        },
        "/api/attr/setBlockAttrs": (body) => {
            // ensureDailyNote backfills the daily-note attribute first.
            if (body.id === "d1") {
                return ok(null);
            }
            return options.onTaskAttrs ? options.onTaskAttrs(body) : ok(null);
        },
        "/api/block/appendBlock": options.onAppend ?? (() => appendOk("l1")),
        "/api/block/getChildBlocks": () =>
            ok(
                options.children ?? [
                    {
                        id: "t1",
                        type: "i",
                        markdown: "- [ ] Write report",
                        created: "20261207143000-abc"
                    }
                ]
            )
    };
}

describe("createTask", () => {
    it("creates the task in today's daily note and writes all task attributes", async () => {
        const attrsBodies: any[] = [];
        fakeKernel(
            createTaskRoutes({
                onTaskAttrs: (body) => {
                    attrsBodies.push(body);
                    return ok(null);
                }
            })
        );

        const task = await createTask("nb", BASE_INPUT, NOW);

        expect(task).toEqual({
            id: "t1",
            title: "Write report",
            start: TODAY,
            end: "",
            status: "todo",
            priority: "1",
            created: "20261207143000-abc",
            docId: "d1",
            docDate: TODAY,
            logCount: 0,
            marker: " ",
            progress: 0,
            description: ""
        });
        expect(callsTo("/api/block/appendBlock")[0].body).toEqual({
            parentID: "d1",
            dataType: "markdown",
            data: "- [ ] Write report"
        });
        expect(callsTo("/api/block/getChildBlocks")[0].body).toEqual({ id: "l1" });
        expect(attrsBodies).toEqual([
            {
                id: "t1",
                attrs: {
                    "custom-todo": "1",
                    "custom-todo-start": TODAY,
                    "custom-todo-end": null,
                    "custom-todo-status": "todo",
                    "custom-todo-priority": "1",
                    "custom-todo-created": NOW_STAMP,
                    "custom-todo-progress": "0"
                }
            }
        ]);
        // No SQL read-back after the writes: the task is built from the
        // immediate getChildBlocks result (the SQL index lags behind).
        expect(urls()).toEqual([
            "/api/query/sql",
            "/api/filetree/createDailyNote",
            "/api/attr/setBlockAttrs",
            "/api/block/appendBlock",
            "/api/block/getChildBlocks",
            "/api/attr/setBlockAttrs"
        ]);
    });

    it("trims the title and folds line breaks into spaces", async () => {
        fakeKernel(createTaskRoutes());

        const task = await createTask(
            "nb",
            { ...BASE_INPUT, title: "  Line one\nLine two  " },
            NOW
        );

        expect(callsTo("/api/block/appendBlock")[0].body.data).toBe("- [ ] Line one Line two");
        expect(task.title).toBe("Line one Line two");
    });

    it.each(["", "   ", "\n", " \n "])(
        "rejects a blank title without touching the kernel (%j)",
        async (title) => {
            fakeKernel({});

            await expect(
                createTask("nb", { ...BASE_INPUT, title }, NOW)
            ).rejects.toBeInstanceOf(TaskValidationError);
            expect(calls).toHaveLength(0);
        }
    );

    // An unescaped line-leading marker makes the kernel parse the title into a
    // nested list/heading/quote block with no content paragraph; the escaped
    // line keeps the title as the item's paragraph.
    it.each([
        ["# Notes", "# Notes", "- [ ] \\# Notes"],
        ["- Follow up", "- Follow up", "- [ ] \\- Follow up"],
        ["1. Review", "1. Review", "- [ ] 1\\. Review"],
        ["> quote", "> quote", "- [ ] \\> quote"],
        ["```js", "```js", "- [ ] \\```js"],
        ["---|", "---|", "- [ ] \\---|"],
        ["--- |", "--- |", "- [ ] \\--- |"],
        // A typed storage escape is canonicalized to the form the loader
        // returns, while the stored line stays the escaped form.
        ["1\\. Review", "1. Review", "- [ ] 1\\. Review"],
        ["\\- Follow up", "- Follow up", "- [ ] \\- Follow up"],
        // Multi-line titles fold to one line before escaping.
        ["1. Review\nFollow up", "1. Review Follow up", "- [ ] 1\\. Review Follow up"]
    ])(
        "escapes block-level markdown in the title (%j)",
        async (title, display, line) => {
            fakeKernel(createTaskRoutes());

            const task = await createTask("nb", { ...BASE_INPUT, title }, NOW);

            expect(callsTo("/api/block/appendBlock")[0].body.data).toBe(line);
            expect(task.title).toBe(display);
        }
    );

    it("appends and tags a description paragraph when a description is given", async () => {
        const attrsBodies: any[] = [];
        const description = "First line\nSecond line";
        fakeKernel(
            createTaskRoutes({
                onAppend: (body) => {
                    if (body.parentID === "d1") {
                        expect(body.data).toBe("- [ ] Write report");
                        return appendOk("l1");
                    }
                    expect(body).toEqual({
                        parentID: "t1",
                        dataType: "markdown",
                        data: description
                    });
                    return appendOk("desc1");
                },
                onTaskAttrs: (body) => {
                    attrsBodies.push(body);
                    return ok(null);
                }
            })
        );

        const task = await createTask("nb", { ...BASE_INPUT, description }, NOW);

        expect(task.description).toBe(description);
        expect(callsTo("/api/block/appendBlock").map((call) => call.body.parentID)).toEqual([
            "d1",
            "t1"
        ]);
        // The description paragraph is tagged after the task attributes.
        expect(attrsBodies).toEqual([
            {
                id: "t1",
                attrs: {
                    "custom-todo": "1",
                    "custom-todo-start": TODAY,
                    "custom-todo-end": null,
                    "custom-todo-status": "todo",
                    "custom-todo-priority": "1",
                    "custom-todo-created": NOW_STAMP,
                    "custom-todo-progress": "0"
                }
            },
            { id: "desc1", attrs: { "custom-todo-desc": "1" } }
        ]);
    });

    it("normalizes a description before appending it", async () => {
        fakeKernel(
            createTaskRoutes({
                onAppend: (body) =>
                    body.parentID === "d1" ? appendOk("l1") : appendOk("desc1")
            })
        );

        const task = await createTask(
            "nb",
            {
                ...BASE_INPUT,
                description: "  Line one  \r\n\r\n \tLine two\t \rLine three   "
            },
            NOW
        );

        expect(callsTo("/api/block/appendBlock")[1].body.data).toBe(
            "Line one\nLine two\nLine three"
        );
        expect(task.description).toBe("Line one\nLine two\nLine three");
    });

    it("returns the display form of a typed storage escape in the description", async () => {
        let stored = "";
        fakeKernel(
            createTaskRoutes({
                onAppend: (body) => {
                    if (body.parentID === "d1") {
                        return appendOk("l1");
                    }
                    stored = body.data;
                    return appendOk("desc1");
                }
            })
        );

        const task = await createTask(
            "nb",
            { ...BASE_INPUT, description: "1\\. line" },
            NOW
        );

        expect(stored).toBe("1\\. line");
        expect(task.description).toBe("1. line");
    });

    it.each(["-5 degrees", "+1 degree", "#hashtag", "*bold*"])(
        "accepts inline punctuation text as a description (%j)",
        async (description) => {
            fakeKernel(
                createTaskRoutes({
                    onAppend: (body) =>
                        body.parentID === "d1" ? appendOk("l1") : appendOk("desc1")
                })
            );

            const task = await createTask("nb", { ...BASE_INPUT, description }, NOW);

            expect(callsTo("/api/block/appendBlock")[1].body.data).toBe(description);
            expect(task.description).toBe(description);
        }
    );

    it.each(["", "   ", "\n \n"])(
        "does not append a description paragraph for a blank description (%j)",
        async (description) => {
            fakeKernel(createTaskRoutes());

            const task = await createTask("nb", { ...BASE_INPUT, description }, NOW);

            expect(task.description).toBe("");
            expect(callsTo("/api/block/appendBlock")).toHaveLength(1);
            expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body.id)).toEqual([
                "d1",
                "t1"
            ]);
        }
    );

    // The kernel parses an unescaped line-leading block marker into a separate
    // block (a `1. ` line becomes an ordered list), which would break the
    // single description paragraph. A backslash escapes the marker while the
    // stored text keeps displaying the original line.
    it.each([
        ["- bullet", "- bullet", "\\- bullet"],
        ["+ plus", "+ plus", "\\+ plus"],
        ["* star", "* star", "\\* star"],
        ["> quote", "> quote", "\\> quote"],
        ["# heading", "# heading", "\\# heading"],
        ["```js", "```js", "\\```js"],
        ["~~~", "~~~", "\\~~~"],
        ["| a | b |", "| a | b |", "\\| a | b |"],
        ["1. ordered", "1. ordered", "1\\. ordered"],
        ["1) ordered", "1) ordered", "1\\) ordered"],
        [
            "Safe first line\n  - indented bullet",
            "Safe first line\n- indented bullet",
            "Safe first line\n\\- indented bullet"
        ],
        ["___", "___", "\\___"],
        ["===", "===", "\\==="],
        [":-- | --:", ":-- | --:", "\\:-- | --:"],
        ["Header\n---", "Header\n---", "Header\n\\---"],
        ["Header\n---|", "Header\n---|", "Header\n\\---|"],
        ["Header\n--- |", "Header\n--- |", "Header\n\\--- |"],
        ["<div>x</div>", "<div>x</div>", "\\<div>x</div>"],
        ["<!-- comment -->", "<!-- comment -->", "\\<!-- comment -->"],
        ["<!DOCTYPE html>", "<!DOCTYPE html>", "\\<!DOCTYPE html>"],
        ["$$", "$$", "\\$$"]
    ])(
        "escapes block-level markdown in the description before creating the task (%j)",
        async (description, display, escaped) => {
            let stored = "";
            fakeKernel(
                createTaskRoutes({
                    onAppend: (body) => {
                        if (body.parentID === "d1") {
                            return appendOk("l1");
                        }
                        stored = body.data;
                        return appendOk("desc1");
                    }
                })
            );

            const task = await createTask("nb", { ...BASE_INPUT, description }, NOW);

            expect(stored).toBe(escaped);
            // The task carries the display text, not the storage escape.
            expect(task.description).toBe(display);
        }
    );

    // v1.7.3 (#68): creating a task with `private` writes `custom-todo-private=1` in the
    // same setBlockAttrs call as the other custom-todo-* attributes — no second write, and
    // no window where the task exists unmarked.
    it("writes custom-todo-private=1 in the same setBlockAttrs call when created private", async () => {
        const attrsBodies: any[] = [];
        fakeKernel(
            createTaskRoutes({
                onTaskAttrs: (body) => {
                    attrsBodies.push(body);
                    return ok(null);
                }
            })
        );

        const task = await createTask("nb", { ...BASE_INPUT, private: true }, NOW);

        expect(attrsBodies).toEqual([
            {
                id: "t1",
                attrs: {
                    "custom-todo": "1",
                    "custom-todo-start": TODAY,
                    "custom-todo-end": null,
                    "custom-todo-status": "todo",
                    "custom-todo-priority": "1",
                    "custom-todo-created": NOW_STAMP,
                    "custom-todo-progress": "0",
                    "custom-todo-private": "1"
                }
            }
        ]);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body.id)).toEqual([
            "d1",
            "t1"
        ]);
        expect(task.private).toBe(true);
        expect(task).toEqual({
            id: "t1",
            title: "Write report",
            start: TODAY,
            end: "",
            status: "todo",
            priority: "1",
            created: "20261207143000-abc",
            docId: "d1",
            docDate: TODAY,
            logCount: 0,
            marker: " ",
            progress: 0,
            description: "",
            private: true
        });
    });

    it("omits custom-todo-private when created non-private or private is false", async () => {
        const attrsBodies: any[] = [];
        fakeKernel(
            createTaskRoutes({
                onTaskAttrs: (body) => {
                    attrsBodies.push(body);
                    return ok(null);
                }
            })
        );

        const plain = await createTask("nb", BASE_INPUT, NOW);
        const explicitFalse = await createTask("nb", { ...BASE_INPUT, private: false }, NOW);

        for (const body of attrsBodies) {
            expect("custom-todo-private" in body.attrs).toBe(false);
        }
        expect("private" in plain).toBe(false);
        expect("private" in explicitFalse).toBe(false);
    });

    it("throws when the appended list has no list item", async () => {
        fakeKernel(createTaskRoutes({ children: [] }));

        await expect(createTask("nb", BASE_INPUT, NOW)).rejects.toThrow(
            "task list item not found"
        );
        // Only the daily note's own attribute was written.
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body.id)).toEqual(["d1"]);
    });
});

describe("resolveCreatePrivate (v1.7.3 master-switch defense at the create entry)", () => {
    it("keeps private: true only when the box is checked and the master switch is on", () => {
        expect(resolveCreatePrivate({ ...BASE_INPUT, private: true }, true)).toEqual({
            ...BASE_INPUT,
            private: true
        });
    });

    it.each([false, undefined as unknown as boolean])(
        "strips the private flag when the master switch is off (input.private=%j)",
        (privacyEnabled) => {
            const resolved = resolveCreatePrivate({ ...BASE_INPUT, private: true }, privacyEnabled);
            expect("private" in resolved).toBe(false);
            expect(resolved).toEqual(BASE_INPUT);
        }
    );

    it("leaves an unchecked input untouched on and off", () => {
        expect(resolveCreatePrivate(BASE_INPUT, true)).toEqual(BASE_INPUT);
        expect("private" in resolveCreatePrivate(BASE_INPUT, true)).toBe(false);
        expect(resolveCreatePrivate(BASE_INPUT, false)).toEqual(BASE_INPUT);
    });

    it("odd explicit private values never mark a task private", () => {
        expect(resolveCreatePrivate({ ...BASE_INPUT, private: "yes" as any }, true)).toEqual(BASE_INPUT);
        expect(resolveCreatePrivate({ ...BASE_INPUT, private: 1 as any }, true)).toEqual(BASE_INPUT);
    });
});

describe("updateTaskTitle", () => {
    it("updates only the inner content paragraph, never the list item", async () => {
        fakeKernel({
            "/api/block/getChildBlocks": (body) => {
                expect(body).toEqual({ id: "t1" });
                return ok([
                    { id: "p1", type: "p", markdown: "Write report" },
                    { id: "p2", type: "p", markdown: "2026-12-07 09:00 · progress" }
                ]);
            },
            "/api/block/updateBlock": (body) => {
                expect(body).toEqual({ id: "p1", dataType: "markdown", data: "New title" });
                return ok(null);
            }
        });

        const updated = await updateTaskTitle(TASK, "  New title  ");

        expect(updated).toEqual({ ...TASK, title: "New title" });
        expect(callsTo("/api/block/updateBlock").map((call) => call.body.id)).toEqual(["p1"]);
        expect(callsTo("/api/block/updateBlock").some((call) => call.body.id === "t1")).toBe(false);
    });

    it("throws TaskValidationError when there is no content paragraph", async () => {
        fakeKernel({
            "/api/block/getChildBlocks": () => ok([{ id: "l2", type: "l" }])
        });

        await expect(updateTaskTitle(TASK, "New title")).rejects.toBeInstanceOf(
            TaskValidationError
        );
        expect(callsTo("/api/block/updateBlock")).toHaveLength(0);
    });

    it("rejects a blank title without touching the document", async () => {
        fakeKernel({});

        await expect(updateTaskTitle(TASK, "   ")).rejects.toBeInstanceOf(TaskValidationError);
        expect(calls).toHaveLength(0);
    });

    it.each([
        ["# Notes", "# Notes", "\\# Notes"],
        ["- Follow up", "- Follow up", "\\- Follow up"],
        ["1. Review", "1. Review", "1\\. Review"],
        ["> quote", "> quote", "\\> quote"],
        ["```js", "```js", "\\```js"],
        ["---|", "---|", "\\---|"],
        ["--- |", "--- |", "\\--- |"],
        ["1\\. Review", "1. Review", "1\\. Review"],
        ["\\- Follow up", "- Follow up", "\\- Follow up"]
    ])(
        "escapes block-level markdown in a title update (%j)",
        async (input, display, escaped) => {
            fakeKernel({
                "/api/block/getChildBlocks": () => ok([{ id: "p1", type: "p" }]),
                "/api/block/updateBlock": (body) => {
                    expect(body).toEqual({ id: "p1", dataType: "markdown", data: escaped });
                    return ok(null);
                }
            });

            const updated = await updateTaskTitle(TASK, input);

            expect(updated).toEqual({ ...TASK, title: display });
        }
    );

    it.each(["-5 degrees", "+1 degree", "#hashtag", "*bold*"])(
        "accepts an inline punctuation title (%j)",
        async (title) => {
            fakeKernel({
                "/api/block/getChildBlocks": () => ok([{ id: "p1", type: "p" }]),
                "/api/block/updateBlock": (body) => {
                    expect(body).toEqual({ id: "p1", dataType: "markdown", data: title });
                    return ok(null);
                }
            });

            const updated = await updateTaskTitle(TASK, title);

            expect(updated).toEqual({ ...TASK, title });
            expect(callsTo("/api/block/updateBlock")).toHaveLength(1);
        }
    );

    it("folds a lone CR and repeated whitespace into one line", async () => {
        fakeKernel({
            "/api/block/getChildBlocks": () => ok([{ id: "p1", type: "p" }]),
            "/api/block/updateBlock": (body) => {
                expect(body).toEqual({
                    id: "p1",
                    dataType: "markdown",
                    data: "Line one Line two"
                });
                return ok(null);
            }
        });

        const updated = await updateTaskTitle(TASK, "Line one\rLine   two");

        expect(updated.title).toBe("Line one Line two");
    });

    it("refuses to update a later paragraph when the first child is not the content paragraph", async () => {
        // A previous block-level title converted the content paragraph into a
        // list; the remaining `p` is the description and must never be
        // overwritten (nor its custom-todo-desc attribute cleared).
        fakeKernel({
            "/api/block/getChildBlocks": () =>
                ok([
                    { id: "list1", type: "l" },
                    { id: "desc1", type: "p", markdown: "Managed description" }
                ])
        });

        await expect(updateTaskTitle(TASK, "New title")).rejects.toBeInstanceOf(
            TaskValidationError
        );

        expect(callsTo("/api/block/updateBlock")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
        expect(urls()).toEqual(["/api/block/getChildBlocks"]);
    });
});

describe("saveTaskDescription (rich v2)", () => {
    const DESCRIPTION = "Line one\nLine two";

    /** Stateful fake of the immediate child-block API. */
    function fakeDescriptionKernel(
        initial: { id: string; type: string; markdown?: string }[]
    ) {
        let children = initial.map((child) => ({ ...child }));
        let seq = 0;
        const attrsById: Record<string, Record<string, string>> = {};
        for (const child of children) {
            if (child.id.startsWith("desc")) {
                attrsById[child.id] = { "custom-todo-desc": "1" };
            }
        }
        fakeKernel({
            "/api/block/getChildBlocks": () => ok(children.map((child) => ({ ...child }))),
            "/api/attr/getBlockAttrs": (body) => ok(attrsById[body.id] ?? {}),
            "/api/block/deleteBlock": (body) => {
                children = children.filter((child) => child.id !== body.id);
                delete attrsById[body.id];
                return ok(null);
            },
            "/api/block/appendBlock": (body) => {
                const previousIndex = body.previousID
                    ? children.findIndex((child) => child.id === body.previousID)
                    : -1;
                const created = body.data.split(/\n{2,}/).map((markdown: string) => ({
                    id: `new-${++seq}`,
                    type: "p",
                    markdown
                }));
                children.splice(previousIndex + 1, 0, ...created);
                return appendOk(created[0].id);
            },
            "/api/attr/setBlockAttrs": (body) => {
                attrsById[body.id] = { ...(attrsById[body.id] ?? {}), ...body.attrs };
                return ok(null);
            }
        });
    }

    it("deletes old blocks, appends the whole markdown after the title and tags only new blocks", async () => {
        fakeDescriptionKernel([
            { id: "title1", type: "p", markdown: "任务标题" },
            { id: "desc1", type: "p", markdown: "旧描述" },
            { id: "log1", type: "p", markdown: "2026-12-07 14:30" }
        ]);

        const markdown = "## 标题\n\n**粗体** 段落\n\n- 项一\n- 项二";
        const updated = await saveTaskDescription(TASK, markdown);

        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual([
            "desc1"
        ]);
        expect(callsTo("/api/block/appendBlock")).toHaveLength(1);
        expect(callsTo("/api/block/appendBlock")[0].body).toEqual({
            parentID: "t1",
            dataType: "markdown",
            data: markdown,
            previousID: "title1"
        });
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "new-1", attrs: { "custom-todo-desc": "1", "custom-todo-desc-seq": "1" } },
            { id: "new-2", attrs: { "custom-todo-desc": "1", "custom-todo-desc-seq": "2" } },
            { id: "new-3", attrs: { "custom-todo-desc": "1", "custom-todo-desc-seq": "3" } }
        ]);
        expect(updated).toEqual({ ...TASK, description: markdown });
        expect(callsTo("/api/block/updateBlock")).toHaveLength(0);
    });

    it("keeps a fenced code block with blank lines inside one append payload", async () => {
        fakeDescriptionKernel([{ id: "title1", type: "p", markdown: "任务标题" }]);
        const markdown = "```js\nconst a = 1;\n\nconst b = 2;\n```";

        await saveTaskDescription(TASK, markdown);

        expect(callsTo("/api/block/appendBlock")).toHaveLength(1);
        expect(callsTo("/api/block/appendBlock")[0].body.data).toBe(markdown);
    });

    it("deletes every description block when the text is blank", async () => {
        fakeDescriptionKernel([
            { id: "title1", type: "p", markdown: "任务标题" },
            { id: "desc1", type: "p", markdown: "旧一" },
            { id: "desc2", type: "p", markdown: "旧二" }
        ]);

        const updated = await saveTaskDescription(TASK, "  \n\n ");

        expect(updated.description).toBe("");
        expect(callsTo("/api/block/deleteBlock").map((call) => call.body.id)).toEqual([
            "desc1",
            "desc2"
        ]);
        expect(callsTo("/api/block/appendBlock")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });

    it("is a no-op when clearing a task that has no description", async () => {
        fakeDescriptionKernel([{ id: "title1", type: "p", markdown: "任务标题" }]);

        const updated = await saveTaskDescription(TASK, "   ");

        expect(updated).toEqual(TASK);
        expect(urls()).toEqual([
            "/api/block/getChildBlocks",
            "/api/attr/getBlockAttrs"
        ]);
        expect(callsTo("/api/block/deleteBlock")).toHaveLength(0);
    });

    it("normalizes CRLF and trims only the outer whitespace", async () => {
        fakeDescriptionKernel([{ id: "title1", type: "p", markdown: "任务标题" }]);

        await saveTaskDescription(TASK, "  Line one\r\nLine two   ");

        expect(callsTo("/api/block/appendBlock")[0].body.data).toBe("Line one\nLine two");
    });

    it("returns the read-back built from the created blocks", async () => {
        let children = [{ id: "title1", type: "p", markdown: "任务标题" }];
        fakeKernel({
            "/api/block/getChildBlocks": () => ok(children.map((child) => ({ ...child }))),
            "/api/attr/getBlockAttrs": () => ok({}),
            "/api/block/appendBlock": () => {
                children = [
                    ...children,
                    { id: "new-1", type: "h", markdown: "## 规范化标题" },
                    { id: "new-2", type: "p", markdown: "正文" }
                ];
                return appendOk("new-1");
            },
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        const updated = await saveTaskDescription(TASK, "## 规范化标题\n\n正文");

        expect(updated.description).toBe("## 规范化标题\n\n正文");
    });

    it("never updates the task block itself", async () => {
        fakeDescriptionKernel([{ id: "title1", type: "p", markdown: "任务标题" }]);

        await saveTaskDescription(TASK, DESCRIPTION);

        expect(callsTo("/api/block/updateBlock")).toHaveLength(0);
        expect(
            callsTo("/api/attr/setBlockAttrs").every((call) => call.body.id !== "t1")
        ).toBe(true);
    });

    it("reads the description through immediate APIs for legacy and new shapes", async () => {
        fakeKernel({
            "/api/block/getChildBlocks": () =>
                ok([
                    { id: "title1", type: "p", markdown: "标题" },
                    { id: "desc1", type: "h", markdown: "## 标题" },
                    { id: "desc2", type: "p", markdown: "**粗体**" }
                ]),
            "/api/attr/getBlockAttrs": (body) =>
                ok(body.id === "title1" ? {} : { "custom-todo-desc": "1" })
        });
        await expect(readTaskDescription("t1")).resolves.toBe("## 标题\n\n**粗体**");

        fakeKernel({
            "/api/block/getChildBlocks": () =>
                ok([
                    { id: "title1", type: "p", markdown: "标题" },
                    { id: "desc1", type: "p", markdown: "1\\. 旧格式" }
                ]),
            "/api/attr/getBlockAttrs": (body) =>
                ok(body.id === "title1" ? {} : { "custom-todo-desc": "1" })
        });
        await expect(readTaskDescription("t1")).resolves.toBe("1. 旧格式");
    });
});

describe("setTaskStatus", () => {
    /** Routes for a move to today's daily note; setBlockAttrs bodies are recorded. */
    function moveToTodayRoutes(docId = "dToday"): Record<string, (body: any) => any> {
        return {
            "/api/query/sql": () => ok([]),
            "/api/filetree/createDailyNote": (body) => {
                expect(body).toEqual({ notebook: "nb" });
                return ok({ id: docId });
            },
            "/api/attr/setBlockAttrs": (body) => {
                if (body.id === "t1" || body.id === "newId") {
                    return ok(null);
                }
                expect(body).toEqual({ id: docId, attrs: { "custom-dailynote-20261207": "20261207" } });
                return ok(null);
            },
            "/api/block/updateTaskListItemMarker": (body) => {
                expect(body).toEqual({ id: "newId", marker: "x" });
                return ok(null);
            }
        };
    }

    it("sets end=today, progress 100 and the marker for a task starting today", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/updateTaskListItemMarker": (body) => {
                expect(body).toEqual({ id: "t1", marker: "x" });
                return ok(null);
            }
        });

        const updated = await setTaskStatus(TASK, "done", "nb", NOW);

        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "t1", attrs: { "custom-todo-end": TODAY } },
            {
                id: "t1",
                attrs: {
                    "custom-todo-status": "done",
                    "custom-todo-progress": "100",
                    "custom-todo-done-at": NOW_STAMP
                }
            }
        ]);
        expect(callsTo("/api/block/updateTaskListItemMarker").map((call) => call.body)).toEqual([
            { id: "t1", marker: "x" }
        ]);
        expect(updated).toEqual({
            ...TASK,
            end: TODAY,
            status: "done",
            progress: 100,
            marker: "x",
            doneAt: NOW_STAMP
        });
        expect(callsTo("/api/filetree/createDailyNote")).toHaveLength(0);
    });

    it("does not rewrite an end date that already equals today", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/updateTaskListItemMarker": (body) => {
                expect(body).toEqual({ id: "t1", marker: "x" });
                return ok(null);
            }
        });

        const todayEnd = { ...TASK, end: TODAY };
        const updated = await setTaskStatus(todayEnd, "done", "nb", NOW);

        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            {
                id: "t1",
                attrs: {
                    "custom-todo-status": "done",
                    "custom-todo-progress": "100",
                    "custom-todo-done-at": NOW_STAMP
                }
            }
        ]);
        expect(updated).toEqual({
            ...todayEnd,
            status: "done",
            progress: 100,
            marker: "x",
            doneAt: NOW_STAMP
        });
    });

    it("moves a future start to today's note before completing it", async () => {
        const moveMock = vi.mocked(moveTaskBlock);
        moveMock.mockResolvedValue({ strategy: "rebuild", taskId: "newId" });

        fakeKernel(moveToTodayRoutes());

        const future: Task = {
            ...TASK,
            start: "2026-12-10",
            docDate: "2026-12-10",
            end: "",
            status: "todo"
        };

        const updated = await setTaskStatus(future, "done", "nb", NOW);

        expect(moveMock).toHaveBeenCalledTimes(1);
        expect(moveMock).toHaveBeenCalledWith(future, "dToday", TODAY);
        expect(callsTo("/api/filetree/createDailyNote")).toHaveLength(1);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "dToday", attrs: { "custom-dailynote-20261207": "20261207" } },
            { id: "newId", attrs: { "custom-todo-start": TODAY, "custom-todo-end": TODAY } },
            {
                id: "newId",
                attrs: {
                    "custom-todo-status": "done",
                    "custom-todo-progress": "100",
                    "custom-todo-done-at": NOW_STAMP
                }
            }
        ]);
        expect(callsTo("/api/block/updateTaskListItemMarker").map((call) => call.body)).toEqual([
            { id: "newId", marker: "x" }
        ]);
        expect(urls()).toEqual([
            "/api/query/sql",
            "/api/filetree/createDailyNote",
            "/api/attr/setBlockAttrs",
            "/api/attr/setBlockAttrs",
            "/api/attr/setBlockAttrs",
            "/api/block/updateTaskListItemMarker"
        ]);
        expect(updated).toEqual({
            ...future,
            id: "newId",
            docId: "dToday",
            docDate: TODAY,
            start: TODAY,
            end: TODAY,
            status: "done",
            progress: 100,
            marker: "x",
            doneAt: NOW_STAMP
        });
    });

    it("moves a future start to today when starting; an empty end stays empty", async () => {
        const moveMock = vi.mocked(moveTaskBlock);
        moveMock.mockResolvedValue({ strategy: "rebuild", taskId: "newId" });

        fakeKernel(moveToTodayRoutes());

        const future: Task = {
            ...TASK,
            start: "2026-12-10",
            docDate: "2026-12-10",
            end: "",
            status: "todo",
            progress: 0
        };

        const updated = await setTaskStatus(future, "doing", "nb", NOW);

        expect(moveMock).toHaveBeenCalledWith(future, "dToday", TODAY);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "dToday", attrs: { "custom-dailynote-20261207": "20261207" } },
            { id: "newId", attrs: { "custom-todo-start": TODAY, "custom-todo-end": null } },
            { id: "newId", attrs: { "custom-todo-status": "doing", "custom-todo-done-at": null } }
        ]);
        expect(callsTo("/api/block/updateTaskListItemMarker")).toHaveLength(0);
        expect(updated).toEqual({
            ...future,
            id: "newId",
            docId: "dToday",
            docDate: TODAY,
            start: TODAY,
            status: "doing"
        });
    });

    it("replaces a doing end date that is already before today", async () => {
        const moveMock = vi.mocked(moveTaskBlock);
        moveMock.mockResolvedValue({ strategy: "rebuild", taskId: "newId" });

        fakeKernel(moveToTodayRoutes());

        const future: Task = {
            ...TASK,
            start: "2026-12-10",
            docDate: "2026-12-10",
            end: "2026-12-05",
            status: "todo"
        };

        const updated = await setTaskStatus(future, "doing", "nb", NOW);

        expect(moveMock).toHaveBeenCalledWith(future, "dToday", TODAY);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "dToday", attrs: { "custom-dailynote-20261207": "20261207" } },
            { id: "newId", attrs: { "custom-todo-start": TODAY, "custom-todo-end": TODAY } },
            { id: "newId", attrs: { "custom-todo-status": "doing", "custom-todo-done-at": null } }
        ]);
        expect(callsTo("/api/block/updateTaskListItemMarker")).toHaveLength(0);
        expect(updated.end).toBe(TODAY);
        expect(updated.start).toBe(TODAY);
        expect(updated.status).toBe("doing");
    });

    it("keeps dates and progress when a task starting today moves to doing", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        const task: Task = { ...TASK, status: "todo", progress: 35 };
        const updated = await setTaskStatus(task, "doing", "nb", NOW);

        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "t1", attrs: { "custom-todo-status": "doing", "custom-todo-done-at": null } }
        ]);
        expect(callsTo("/api/block/updateTaskListItemMarker")).toHaveLength(0);
        expect(updated).toEqual({ ...task, status: "doing" });
    });

    it("resets progress to 0 for todo without touching dates", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/updateTaskListItemMarker": (body) => {
                expect(body).toEqual({ id: "t1", marker: " " });
                return ok(null);
            }
        });

        const task: Task = { ...TASK, status: "doing", marker: "x", progress: 42 };
        const updated = await setTaskStatus(task, "todo", "nb", NOW);

        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            {
                id: "t1",
                attrs: {
                    "custom-todo-status": "todo",
                    "custom-todo-progress": "0",
                    "custom-todo-done-at": null
                }
            }
        ]);
        expect(callsTo("/api/block/updateTaskListItemMarker").map((call) => call.body)).toEqual([
            { id: "t1", marker: " " }
        ]);
        expect(updated).toEqual({
            ...task,
            end: TASK.end,
            status: "todo",
            progress: 0,
            marker: " "
        });
    });

    it("keeps progress and dates for cancelled without writing a marker", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        const task: Task = { ...TASK, status: "doing", progress: 64 };
        const updated = await setTaskStatus(task, "cancelled", "nb", NOW);

        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "t1", attrs: { "custom-todo-status": "cancelled", "custom-todo-done-at": null } }
        ]);
        expect(callsTo("/api/block/updateTaskListItemMarker")).toHaveLength(0);
        expect(updated).toEqual({ ...task, status: "cancelled" });
    });

    it("reopens a done task to doing without moving or touching dates", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/updateTaskListItemMarker": (body) => {
                expect(body).toEqual({ id: "t1", marker: " " });
                return ok(null);
            }
        });

        const task: Task = {
            ...TASK,
            status: "done",
            marker: "x",
            end: "2026-12-20",
            progress: 100,
            doneAt: "2026-12-06 09:00"
        };
        const updated = await setTaskStatus(task, "doing", "nb", NOW);

        expect(callsTo("/api/filetree/createDailyNote")).toHaveLength(0);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            { id: "t1", attrs: { "custom-todo-status": "doing", "custom-todo-done-at": null } }
        ]);
        expect(callsTo("/api/block/updateTaskListItemMarker").map((call) => call.body)).toEqual([
            { id: "t1", marker: " " }
        ]);
        const { doneAt: _cleared, ...rest } = updated;
        expect(updated.doneAt).toBeUndefined();
        expect(rest).toEqual({ ...task, status: "doing", marker: " ", doneAt: undefined });
    });

    it("does not rewrite an already-correct marker", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null)
        });

        const updated = await setTaskStatus(TASK, "doing", "nb", NOW);

        expect(updated.status).toBe("doing");
        expect(updated.marker).toBe(" ");
        expect(callsTo("/api/block/updateTaskListItemMarker")).toHaveLength(0);
    });

    it("stamps completion time in local YYYY-MM-DD HH:mm when entering done", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/updateTaskListItemMarker": (body) => {
                expect(body).toEqual({ id: "t1", marker: "x" });
                return ok(null);
            }
        });
        const todo: Task = { ...TASK, status: "todo", marker: " ", end: TODAY };

        const updated = await setTaskStatus(todo, "done", "nb", new Date(2026, 11, 7, 9, 5));

        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            {
                id: "t1",
                attrs: {
                    "custom-todo-status": "done",
                    "custom-todo-progress": "100",
                    "custom-todo-done-at": "2026-12-07 09:05"
                }
            }
        ]);
        expect(updated.doneAt).toBe("2026-12-07 09:05");
    });

    it("refreshes the completion stamp when a done task is completed again", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/updateTaskListItemMarker": () => ok(null)
        });
        const done: Task = {
            ...TASK,
            status: "done",
            marker: "x",
            progress: 100,
            end: TODAY,
            doneAt: "2026-12-06 08:00"
        };

        const updated = await setTaskStatus(done, "done", "nb", new Date(2026, 11, 7, 16, 45));

        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            {
                id: "t1",
                attrs: {
                    "custom-todo-status": "done",
                    "custom-todo-progress": "100",
                    "custom-todo-done-at": "2026-12-07 16:45"
                }
            }
        ]);
        expect(updated.doneAt).toBe("2026-12-07 16:45");
    });

    it("clears the completion stamp when reopening to todo", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": () => ok(null),
            "/api/block/updateTaskListItemMarker": () => ok(null)
        });
        const done: Task = {
            ...TASK,
            status: "done",
            marker: "x",
            progress: 100,
            end: TODAY,
            doneAt: "2026-12-07 09:05"
        };

        const updated = await setTaskStatus(done, "todo", "nb", NOW);

        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body)).toEqual([
            {
                id: "t1",
                attrs: {
                    "custom-todo-status": "todo",
                    "custom-todo-progress": "0",
                    "custom-todo-done-at": null
                }
            }
        ]);
        expect(updated.doneAt).toBeUndefined();
    });
});

describe("setTaskProgress", () => {
    it.each([
        [45.6, "46", 46],
        [-5, "0", 0],
        [150, "100", 100],
        [100, "100", 100],
        [0, "0", 0]
    ])("rounds and clamps %d to %s", async (input, written, expected) => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "t1",
                    attrs: { "custom-todo-progress": written }
                });
                return ok(null);
            }
        });

        const updated = await setTaskProgress(TASK, input);

        expect(urls()).toEqual(["/api/attr/setBlockAttrs"]);
        expect(updated).toEqual({ ...TASK, progress: expected });
    });

    it("forces 100 for a done task even when a lower value is passed", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "t1",
                    attrs: { "custom-todo-progress": "100" }
                });
                return ok(null);
            }
        });

        const done: Task = { ...TASK, status: "done", progress: 100 };
        const updated = await setTaskProgress(done, 40);

        expect(updated).toEqual({ ...done, progress: 100 });
    });
});

describe("setTaskDates", () => {
    it("only updates the end attribute when the start date is unchanged", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1", attrs: { "custom-todo-end": "2026-12-10" } });
                return ok(null);
            }
        });

        const updated = await setTaskDates(TASK, TASK.start, "2026-12-10", "nb");

        expect(updated).toEqual({ ...TASK, end: "2026-12-10" });
        expect(urls()).toEqual(["/api/attr/setBlockAttrs"]);
    });

    it("clears the end attribute with null", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1", attrs: { "custom-todo-end": null } });
                return ok(null);
            }
        });

        const updated = await setTaskDates(TASK, TASK.start, "", "nb");

        expect(updated).toEqual({ ...TASK, end: "" });
        expect(callsTo("/api/block/moveBlock")).toHaveLength(0);
    });

    it("rejects an end date before the start date", async () => {
        fakeKernel({});

        await expect(
            setTaskDates(TASK, "2026-12-09", "2026-12-08", "nb")
        ).rejects.toBeInstanceOf(TaskValidationError);
        expect(calls).toHaveLength(0);
    });

    it("moves the task to the new daily note and writes dates on the resulting id", async () => {
        const moveMock = vi.mocked(moveTaskBlock);
        let moved = false;
        moveMock.mockImplementation(async () => {
            moved = true;
            return { strategy: "rebuild", taskId: "newId" };
        });

        fakeKernel({
            "/api/query/sql": (body) => {
                expect(body.stmt).toContain("custom-dailynote-20261209");
                expect(body.stmt).toContain("'nb'");
                return ok([{ id: "d2" }]);
            },
            "/api/attr/setBlockAttrs": (body) => {
                expect(moved).toBe(true);
                expect(body).toEqual({
                    id: "newId",
                    attrs: {
                        "custom-todo-start": "2026-12-09",
                        "custom-todo-end": "2026-12-10"
                    }
                });
                return ok(null);
            }
        });

        const updated = await setTaskDates(TASK, "2026-12-09", "2026-12-10", "nb", NOW);

        expect(moveMock).toHaveBeenCalledTimes(1);
        expect(moveMock).toHaveBeenCalledWith(TASK, "d2", "2026-12-09");
        expect(updated).toEqual({
            ...TASK,
            id: "newId",
            start: "2026-12-09",
            end: "2026-12-10",
            docId: "d2",
            docDate: "2026-12-09"
        });
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(1);
    });
});

describe("setTaskPriority", () => {
    it("writes the priority attribute and returns the updated task", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1", attrs: { "custom-todo-priority": "0" } });
                return ok(null);
            }
        });

        const updated = await setTaskPriority(TASK, "0");

        expect(updated).toEqual({ ...TASK, priority: "0" });
        expect(urls()).toEqual(["/api/attr/setBlockAttrs"]);
    });
});

describe("setTaskPrivate", () => {
    it("writes custom-todo-private=1 and returns the task with private: true", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1", attrs: { "custom-todo-private": "1" } });
                return ok(null);
            }
        });

        const updated = await setTaskPrivate(TASK, true);

        expect(updated).toEqual({ ...TASK, private: true });
        expect(updated.private).toBe(true);
        expect(urls()).toEqual(["/api/attr/setBlockAttrs"]);
    });

    it("clears the attribute (null) and drops the private field when unmarked", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1", attrs: { "custom-todo-private": null } });
                return ok(null);
            }
        });

        const updated = await setTaskPrivate({ ...TASK, private: true }, false);

        expect(updated.private).toBeUndefined();
        expect("private" in updated).toBe(false);
        expect(updated).toEqual(TASK);
    });
});

describe("deleteTask and detachTask", () => {
    it("deletes the task block", async () => {
        fakeKernel({
            "/api/block/deleteBlock": (body) => {
                expect(body).toEqual({ id: "t1" });
                return ok(null);
            }
        });

        await deleteTask("t1");

        expect(urls()).toEqual(["/api/block/deleteBlock"]);
    });

    it("detaches a task by marking custom-todo as 0", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1", attrs: { "custom-todo": "0" } });
                return ok(null);
            }
        });

        await detachTask("t1");

        expect(urls()).toEqual(["/api/attr/setBlockAttrs"]);
    });
});

describe("adoptTask", () => {
    it.each([
        ["x", "done", "100"],
        [" ", "todo", "0"]
    ] as const)("maps marker %j to status %s and progress %s", async (marker, status, progress) => {
        fakeKernel({
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1" });
                return ok({});
            },
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "t1",
                    attrs: {
                        "custom-todo": "1",
                        "custom-todo-start": TODAY,
                        "custom-todo-status": status,
                        "custom-todo-priority": "0",
                        "custom-todo-created": NOW_STAMP,
                        "custom-todo-progress": progress
                    }
                });
                return ok(null);
            }
        });

        await expect(
            adoptTask({ blockId: "t1", docDate: TODAY, marker, priority: "0", now: NOW })
        ).resolves.toBe(true);

        expect(urls()).toEqual(["/api/attr/getBlockAttrs", "/api/attr/setBlockAttrs"]);
    });

    it("does not overwrite an already-managed task's metadata", async () => {
        fakeKernel({
            "/api/attr/getBlockAttrs": () =>
                ok({
                    "custom-todo": "1",
                    "custom-todo-status": "doing",
                    "custom-todo-priority": "0"
                }),
            "/api/attr/setBlockAttrs": () => {
                throw new Error("must not rewrite an already-managed task");
            }
        });

        await expect(
            adoptTask({ blockId: "t1", docDate: TODAY, marker: " ", priority: "2", now: NOW })
        ).resolves.toBe(false);

        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });
});

describe("adoptUnmanagedInDoc", () => {
    it("adopts only task list items without a custom-todo attribute", async () => {
        fakeKernel({
            "/api/query/sql": (body) => {
                const stmt: string = body.stmt;
                expect(stmt).toContain("SELECT b.id, b.markdown FROM blocks b");
                expect(stmt).toContain("b.root_id = 'd1'");
                expect(stmt).toContain("b.type = 'i'");
                // Any existing custom-todo attribute ("0" or "1") excludes the block.
                expect(stmt).toContain(
                    "NOT IN (SELECT block_id FROM attributes WHERE name = 'custom-todo')"
                );
                // An explicit LIMIT disables the kernel's implicit 64-row cap.
                expect(stmt).toMatch(/\bLIMIT 1000000\b/);
                return ok([
                    { id: "t1", markdown: "- [X] Ship release" },
                    { id: "t2", markdown: "- ordinary bullet" }
                ]);
            },
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1" });
                return ok({});
            },
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "t1",
                    attrs: {
                        "custom-todo": "1",
                        "custom-todo-start": TODAY,
                        "custom-todo-status": "done",
                        "custom-todo-priority": "2",
                        "custom-todo-created": expect.stringMatching(
                            /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/
                        ),
                        "custom-todo-progress": "100"
                    }
                });
                return ok(null);
            }
        });

        await expect(adoptUnmanagedInDoc("d1", TODAY, "2")).resolves.toBe(1);
        expect(callsTo("/api/attr/setBlockAttrs").map((call) => call.body.id)).toEqual(["t1"]);
    });

    it("returns 0 and writes nothing when there are no task markers", async () => {
        fakeKernel({
            "/api/query/sql": () =>
                ok([
                    { id: "b1", markdown: "- ordinary bullet" },
                    { id: "b2", markdown: "1. numbered item" }
                ]),
            "/api/attr/setBlockAttrs": () => {
                throw new Error("must not adopt non-task list items");
            }
        });

        await expect(adoptUnmanagedInDoc("d1", TODAY, "2")).resolves.toBe(0);
        expect(calls).toHaveLength(1);
    });

    it("skips a just-adopted block that the lagged SQL index still lists", async () => {
        fakeKernel({
            "/api/query/sql": () => ok([{ id: "t1", markdown: "- [ ] Write report" }]),
            "/api/attr/getBlockAttrs": (body) => {
                expect(body).toEqual({ id: "t1" });
                // The immediate read already sees the managed state.
                return ok({
                    "custom-todo": "1",
                    "custom-todo-status": "doing",
                    "custom-todo-priority": "0"
                });
            },
            "/api/attr/setBlockAttrs": () => {
                throw new Error("must not re-adopt a managed task during index lag");
            }
        });

        await expect(adoptUnmanagedInDoc("d1", TODAY, "2")).resolves.toBe(0);
        expect(callsTo("/api/attr/setBlockAttrs")).toHaveLength(0);
    });
});

describe("setTaskRemind", () => {
    it("stores the reminder stamp and clears the sent flag", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "t1",
                    attrs: {
                        "custom-todo-remind": "2026-12-09 09:00",
                        "custom-todo-remind-sent": null
                    }
                });
                return ok(null);
            }
        });

        await setTaskRemind("t1", "2026-12-09 09:00");

        expect(urls()).toEqual(["/api/attr/setBlockAttrs"]);
    });

    it("clears the reminder when passed an empty stamp", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "t1",
                    attrs: { "custom-todo-remind": null, "custom-todo-remind-sent": null }
                });
                return ok(null);
            }
        });

        await setTaskRemind("t1", "");
    });
});

describe("markTaskRemindSent", () => {
    it("writes the sent flag", async () => {
        fakeKernel({
            "/api/attr/setBlockAttrs": (body) => {
                expect(body).toEqual({
                    id: "t1",
                    attrs: { "custom-todo-remind-sent": "1" }
                });
                return ok(null);
            }
        });

        await markTaskRemindSent("t1");
    });
});

describe("createTask with reminder", () => {
    it("writes the reminder attribute and returns it on the task", async () => {
        const attrsBodies: any[] = [];
        fakeKernel(
            createTaskRoutes({
                onTaskAttrs: (body) => {
                    attrsBodies.push(body);
                    return ok(null);
                }
            })
        );

        const task = await createTask(
            "nb",
            { ...BASE_INPUT, end: "2026-12-09", remind: "2026-12-09 09:00" },
            NOW
        );

        expect(attrsBodies).toContainEqual({
            id: "t1",
            attrs: expect.objectContaining({
                "custom-todo-remind": "2026-12-09 09:00"
            })
        });
        expect(task.remind).toBe("2026-12-09 09:00");
    });
});
