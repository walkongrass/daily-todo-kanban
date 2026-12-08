# 任务标题支持行首块级 Markdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务标题可以包含 `1. `、`- `、`# `、`> ` 等行首块级 Markdown，同时保持任务项内容段落结构正确、UI 只显示原文。

**Architecture:** 与描述共享 `src/model/markdown.ts` 的转义/还原：三个写入路径（新建、改名、重建）在写入内核前转义标题；`parseTaskTitle` 在读回时窄还原。返回给 store/UI 的 `task.title` 始终是原文。

**Tech Stack:** TypeScript、Svelte 5、Vitest；内核 HTTP API（经 `src/api.ts`）。

**Spec:** `docs/superpowers/specs/2026-12-08-title-block-markdown-design.md`

## Global Constraints

- 空标题仍抛 `TaskValidationError`；换行折叠为空格、重复空白折叠、trim。
- 转义使用 `escapeBlockMarkdown` / `unescapeBlockMarkdownLine`（`src/model/markdown.ts` 已有）。
- 不修改 UI；`task.title` 始终是展示原文。
- 不修复外部创建、首子块已非段落的任务。
- **不要提交 git**（用户未要求）；变更留在工作区。
- pnpm 11 路径：`/Users/apple/workspace/node/global/bin/pnpm`。

## Review Focus

- 内联标点（`-5 degrees`、`#hashtag`、`*bold*`）不得被转义或还原。
- 已存在、无转义的普通标题读写行为不变。
- 重建时列表被合并为多项时，靠标题匹配新项必须仍能命中（转义写入 + 解析还原一致）。
- 多行标题先折叠为单行再转义。
- 用户自己输入的 `\-5 degrees` 这类反斜杠不能被误剥离。

---

### Task 1: 新建与改名路径转义标题

**Files:**
- Modify: `src/model/taskActions.ts`（`sanitizeTitle` → `normalizeTitle`；`createTask`；`updateTaskTitle`）
- Test: `tests/model/taskActions.test.ts`

**Interfaces:**
- Consumes: `escapeBlockMarkdown(text: string): string` from `@/model/markdown`.
- Produces: `createTask` 与 `updateTaskTitle` 返回的 `Task.title` 为展示原文；写入内核的 markdown 为转义形式。

- [x] **Step 1: 写失败测试（createTask）**

把 `tests/model/taskActions.test.ts` 中 createTask 的“rejects a block-level title before creating the task”表改为：

```ts
it.each([
    ["# Notes", "# Notes", "- [ ] \\# Notes"],
    ["- Follow up", "- Follow up", "- [ ] \\- Follow up"],
    ["1. Review", "1. Review", "- [ ] 1\\. Review"],
    ["> quote", "> quote", "- [ ] \\> quote"],
    ["```js", "```js", "- [ ] \\```js"],
    ["---|", "---|", "- [ ] \\---|"],
    ["--- |", "--- |", "- [ ] \\--- |"]
])("escapes block-level markdown in the title (%j)", async (title, display, line) => {
    fakeKernel(createTaskRoutes());

    const task = await createTask("nb", { ...BASE_INPUT, title }, NOW);

    expect(callsTo("/api/block/appendBlock")[0].body.data).toBe(line);
    expect(task.title).toBe(display);
});
```

- [x] **Step 2: 运行并确认失败**

Run: `/Users/apple/workspace/node/global/bin/pnpm test tests/model/taskActions.test.ts`
Expected: FAIL，抛 `TaskValidationError`（标题仍被拒绝）。

- [x] **Step 3: 写失败测试（updateTaskTitle）**

把 updateTaskTitle 的“rejects a block-level title without touching the document”表改为：

```ts
it.each([
    ["# Notes", "\\# Notes"],
    ["- Follow up", "\\- Follow up"],
    ["1. Review", "1\\. Review"],
    ["> quote", "\\> quote"],
    ["```js", "\\```js"],
    ["---|", "\\---|"],
    ["--- |", "\\--- |"]
])("escapes block-level markdown in a title update (%j)", async (title, escaped) => {
    fakeKernel({
        "/api/block/getChildBlocks": () => ok([{ id: "p1", type: "p" }]),
        "/api/block/updateBlock": (body) => {
            expect(body).toEqual({ id: "p1", dataType: "markdown", data: escaped });
            return ok(null);
        }
    });

    const updated = await updateTaskTitle(TASK, title);

    expect(updated).toEqual({ ...TASK, title });
});
```

- [x] **Step 4: 实现最小代码**

`src/model/taskActions.ts`：

- `sanitizeTitle` 重命名为 `normalizeTitle`，删除 `isBlockMarkdownLine` 拒绝分支，保留空标题校验；从 import 中移除 `isBlockMarkdownLine`。
- `createTask`：`appendBlock(docId, \`- [ ] ${escapeBlockMarkdown(title)}\`)`。
- `updateTaskTitle`：`updateBlockMarkdown(paragraph.id, escapeBlockMarkdown(singleLine))`，返回 `{ ...task, title: singleLine }`。

- [x] **Step 5: 运行并确认通过**

Run: `/Users/apple/workspace/node/global/bin/pnpm test tests/model/taskActions.test.ts`
Expected: PASS（原 inline punctuation 与空标题用例仍通过）。

---

### Task 2: 读回解析还原标题

**Files:**
- Modify: `src/model/tasks.ts`（`parseTaskTitle`）
- Test: `tests/model/tasks.test.ts`

**Interfaces:**
- Consumes: `unescapeBlockMarkdownLine(line: string): string` from `@/model/markdown`.
- Produces: `parseTaskTitle(markdown)` 返回的 `title` 为展示原文；marker 逻辑不变。

- [x] **Step 1: 写失败测试**

在 `tests/model/tasks.test.ts` 的 `parseTaskTitle` describe 中加：

```ts
it("restores escaped block-level markers in the title", () => {
    expect(parseTaskTitle("- [ ] 1\\. Review")).toEqual({ title: "1. Review", marker: " " });
    expect(parseTaskTitle("- [x] \\- Follow up")).toEqual({ title: "- Follow up", marker: "x" });
    expect(parseTaskTitle("- [ ] \\# Notes")).toEqual({ title: "# Notes", marker: " " });
});

it("keeps a backslash that does not escape a block-level marker", () => {
    expect(parseTaskTitle("- [ ] \\-5 degrees")).toEqual({
        title: "\\-5 degrees",
        marker: " "
    });
});
```

- [x] **Step 2: 运行并确认失败**

Run: `/Users/apple/workspace/node/global/bin/pnpm test tests/model/tasks.test.ts`
Expected: FAIL，标题仍带反斜杠。

- [x] **Step 3: 实现最小代码**

`src/model/tasks.ts` 的 `parseTaskTitle`：

```ts
title: unescapeBlockMarkdownLine(firstLine.slice(match[0].length).trim()),
```

并从 `@/model/markdown` 导入该函数。

- [x] **Step 4: 运行并确认通过**

Run: `/Users/apple/workspace/node/global/bin/pnpm test tests/model/tasks.test.ts`
Expected: PASS。

---

### Task 3: 重建路径转义标题并保持匹配

**Files:**
- Modify: `src/model/dailyNote.ts:281`（重建追加行）
- Test: `tests/model/taskMove.test.ts`

**Interfaces:**
- Consumes: `escapeBlockMarkdown` from `@/model/markdown`; Task 2 的 `parseTaskTitle` 还原行为。
- Produces: 重建追加行 `- [${marker}] ${escapeBlockMarkdown(task.title)}`；`resolveAppendedItemId` 以展示标题命中。

- [x] **Step 1: 写失败测试**

在 `tests/model/taskMove.test.ts` 的 rebuild describe 中加一个用例（复用现有 fake kernel 结构，标题用 `"1. Review"`）：

```ts
it("escapes block-level title markers when rebuilding and still matches the new item", async () => {
    fakeKernel({
        "/api/query/sql": (body) => {
            if (body.stmt.includes("COUNT(*)")) return ok([{ count: 1 }]);
            return ok([{ parent_id: "l1" }]);
        },
        "/api/block/appendBlock": (body) => {
            if (body.data === "- [ ] 1\\. Review") return appendOk("l3");
            return appendOk("l2");
        },
        "/api/block/getChildBlocks": (body) => {
            if (body.id === "l2") return ok([{ id: "ph1", type: "i" }]);
            if (body.id === "t1") return ok([]);
            if (body.id === "l3") {
                return ok([
                    { id: "sibling", type: "i", markdown: "- [ ] Other" },
                    { id: "newId", type: "i", markdown: "- [ ] 1\\. Review" }
                ]);
            }
            return ok([{ id: "newId", type: "i" }]);
        },
        "/api/attr/getBlockAttrs": (body) =>
            body.id === "t1" ? ok({}) : ok({}),
        "/api/block/moveBlock": () => {
            throw new Error("move failed");
        },
        "/api/block/deleteBlock": () => ok(null),
        "/api/attr/setBlockAttrs": () => ok(null),
        "/api/block/transferBlockRef": () => ok(null)
    });

    await expect(moveTaskBlock({ ...TASK, title: "1. Review" }, "d2", "2026-12-09")).resolves.toEqual({
        strategy: "rebuild",
        taskId: "newId"
    });
    expect(callsTo("/api/block/appendBlock").map((call) => call.body.data)).toContain(
        "- [ ] 1\\. Review"
    );
});
```

若 `moveBlock` 抛错会让 `moveTaskBlock` 的早期策略回退顺序不同，按现有 rebuild 用例的路由（`moveBlock` 对 `l1`/`t1` 抛错、其余成功）调整，但必须保留断言的追加行与 `taskId: "newId"`。

- [x] **Step 2: 运行并确认失败**

Run: `/Users/apple/workspace/node/global/bin/pnpm test tests/model/taskMove.test.ts -t "escapes block-level title markers"`
Expected: FAIL，追加行为未转义的 `- [ ] 1. Review` 或匹配失败。

- [x] **Step 3: 实现最小代码**

`src/model/dailyNote.ts:281`：

```ts
const newListId = await appendBlock(
    targetDocId,
    `- [${marker}] ${escapeBlockMarkdown(task.title)}`
);
```

并导入 `escapeBlockMarkdown`。

- [x] **Step 4: 运行并确认通过**

Run: `/Users/apple/workspace/node/global/bin/pnpm test tests/model/taskMove.test.ts`
Expected: PASS。

---

### Task 4: 文档同步与完整验证

**Files:**
- Modify: `docs/superpowers/specs/2026-12-07-siyuan-daily-todo-plugin-design.md`（标题规则）
- Modify: `CLAUDE.md`（内核行为 bullet 补充标题）
- Modify: `docs/superpowers/spikes/2026-12-08-description-escape-probe.md`（补充标题探测）
- Modify: `README.md`、`README.zh-CN.md`（描述/标题不再“拒绝”，改为转义）

- [x] **Step 1: 更新设计规范中的标题说明**

把“标题单行、拒绝行首块级 Markdown”改为：标题规范化后转义写入、读回还原；空标题仍拒绝；引用 `docs/superpowers/spikes/2026-12-08-description-escape-probe.md`。

- [x] **Step 2: 更新 CLAUDE.md**

把已有的 “Line-leading block Markdown in paragraph markdown becomes a separate block” bullet 扩展到标题：新建、改名、重建三条写入路径都转义，`parseTaskTitle` 还原。

- [x] **Step 3: 补充探测记录**

在 `docs/superpowers/spikes/2026-12-08-description-escape-probe.md` 增加“标题/列表项”小节：未转义 `- [ ] 1. foo` 会产生嵌套列表子块、无内容段落；转义后保持 `p`；改名未转义会把内容段落变成列表。

- [x] **Step 4: 完整验证**

Run: `/Users/apple/workspace/node/global/bin/pnpm test`
Expected: 全部测试通过。

Run: `/Users/apple/workspace/node/global/bin/pnpm check`
Expected: 0 errors、0 warnings。

Run: `NODE_ENV=development ./node_modules/.bin/vite build`
Expected: 构建成功，`dev/` 已更新。

- [x] **Step 5: 汇报**

列出变更文件与验证结果；不提交 git。
