# Finished-Task Detail & Auto Progress Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hide description/log editing for `done` / `cancelled` tasks and append an automatic progress entry whenever a task's status changes or its progress is adjusted.

**Architecture:** `TaskDetail.svelte` renders a read-only description and omits the log composer when the task is finished. `KanbanTab.svelte` writes automatic entries through the existing `addLog` model after `setTaskStatus` / `setTaskProgress` succeed, updating `logCount` and the open drawer optimistically. `loadTaskLogs` merges entries the lagging SQL index has not returned yet so a rebuilt task's in-flight reload cannot drop the new entry.

**Tech Stack:** Svelte 5 runes, TypeScript strict, Vitest + @testing-library/svelte, SiYuan kernel API (mocked in tests).

**Spec:** `docs/superpowers/specs/2026-12-09-finished-task-detail-auto-log-design.md`

## Global Constraints

- End state means `status === "done" || status === "cancelled"`; both hide the same controls.
- Automatic entries are written only from `KanbanTab` UI actions; the loader (`loadTasks`) never writes logs.
- Log line format is owned by `addLog`: `YYYY-MM-DD HH:mm · text`.
- Status labels reuse `columnTodo` / `columnDoing` / `columnDone` / `columnCancelled`.
- Every new UI string needs a key in both `i18n/zh_CN.json` and `i18n/en_US.json`; `tests/i18n.test.ts` enforces parity.
- Svelte 5 runes, TypeScript strict with `verbatimModuleSyntax`, 4-space indentation, `import type` for types.
- The package manager on PATH is pnpm 9, which cannot read this repo's pnpm 11 workspace config. Run binaries directly: `./node_modules/.bin/vitest`, `./node_modules/.bin/tsc`, `./node_modules/.bin/svelte-check`, `./node_modules/.bin/vite`.
- Do not commit or push; the user has not requested it.
- Deploy target for real-machine verification: `/Users/apple/Desktop/1工作空间/workspace/data/siyuan/data/plugins/daily-todo-kanban`.

## Review Focus

- Automatic log write fails after status/progress landed: the mutation must stay applied, `logCount` must not increment, and the user sees `addLogFailed`.
- Status change rebuilds the task under a new block id: the automatic entry must target the new id and survive the drawer's in-flight log reload.
- Status change resets progress (`done` → 100, `todo` → 0): exactly one status entry, no progress entry.
- Progress change whose clamped value equals the old value: no entry.
- Reopening a finished task (`done` → `doing`): description textarea, save button, log input and add button all return.

---

### Task 1: TaskDetail finished-state rendering

**Files:**
- Modify: `src/ui/TaskDetail.svelte`
- Test: `tests/ui/TaskDetail.test.ts`

**Interfaces:**
- Consumes: `Task.status: TaskStatus`, existing `t()` messages.
- Produces: test ids `detail-description-readonly` (new), and absence of `detail-description-input`, `save-description-button`, `log-input`, `add-log-button` when finished.

- [ ] **Step 1: Update the failing tests**

In `tests/ui/TaskDetail.test.ts`, replace the two tests `"disables progress input when the task is %s"` and `"keeps the progress input enabled while the task is in progress"` with:

```ts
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `./node_modules/.bin/vitest run tests/ui/TaskDetail.test.ts`
Expected: FAIL — `detail-description-readonly` not found and the editing controls still render for finished tasks.

- [ ] **Step 3: Implement the finished-state rendering**

In `src/ui/TaskDetail.svelte`:

Replace `const logDisabled = $derived(status === "done" || status === "cancelled");` with:

```ts
const finished = $derived(status === "done" || status === "cancelled");
```

In `handleAddLog`, change the guard to `if (text === "" || finished) { return; }`.

In the description field, wrap the existing textarea + save button:

```svelte
{#if finished}
    <div
        class="task-detail-description-readonly"
        data-testid="detail-description-readonly"
    >{description}</div>
{:else}
    <textarea
        class="task-detail-description-input"
        data-testid="detail-description-input"
        rows="3"
        placeholder={t("descriptionPlaceholder")}
        bind:value={description}
        onblur={saveDescription}
    ></textarea>
    <button
        class="task-detail-button"
        data-testid="save-description-button"
        type="button"
        onclick={saveDescription}
    >
        {t("saveDescription")}
    </button>
{/if}
```

In the logs section, render the textarea and button only when `!finished`, and delete the `{#if logDisabled}` hint block. The `textarea`, `button` and their handlers otherwise stay identical.

Add the style:

```css
.task-detail-description-readonly {
    box-sizing: border-box;
    width: 100%;
    min-height: 58px;
    padding: 6px 8px;
    border: 1px solid var(--b3-border-color, #d0d0d0);
    border-radius: 4px;
    background: var(--b3-theme-surface, #f5f5f5);
    color: inherit;
    font-size: 13px;
    line-height: 1.5;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `./node_modules/.bin/vitest run tests/ui/TaskDetail.test.ts`
Expected: PASS, including the unchanged description-save, title, status and progress tests.

---

### Task 2: Automatic status entry from KanbanTab

**Files:**
- Modify: `src/ui/KanbanTab.svelte`
- Modify: `i18n/zh_CN.json`
- Modify: `i18n/en_US.json`
- Test: `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Consumes: `addLog(taskId: string, text: string): Promise<LogEntry>` from `@/model/logs`; `tf(key, values)` and `t()` from `@/i18n`; `applyTask(task, notebook)`, `selectedTaskId`, `logs`.
- Produces: `appendAutoLog(task: Task, text: string): Promise<void>` and `autoStatusLogText(from: TaskStatus, to: TaskStatus): string` inside `KanbanTab.svelte`. Later tasks reuse `appendAutoLog`.

- [ ] **Step 1: Add the i18n keys**

In `i18n/zh_CN.json`, next to the log keys:

```json
"autoLogStatus": "状态：{from} → {to}",
"autoLogProgress": "进度：{from}% → {to}%",
```

In `i18n/en_US.json`, next to the log keys:

```json
"autoLogStatus": "Status: {from} → {to}",
"autoLogProgress": "Progress: {from}% → {to}%",
```

- [ ] **Step 2: Write the failing tests**

In `tests/ui/KanbanTab.test.ts`:

Add `autoLogStatus: "状态：{from} → {to}"`, `autoLogProgress: "进度：{from}% → {to}%"` and `addLogFailed: "添加进展失败"` to the `setMessages` call, and add `addLog` to the `@/model/logs` import:

```ts
import { addLog, loadLogs } from "@/model/logs";
```

In `beforeEach`, after `vi.resetAllMocks()` and the existing `loadLogs` setup, give `addLog` a working default so existing status/progress tests that now write an automatic entry keep a valid entry:

```ts
vi.mocked(addLog).mockImplementation(async (_taskId, text) => log("auto", text));
```

Append these tests inside `describe("KanbanTab")`:

```ts
it("writes an automatic status update after a status change", async () => {
    const base = task({ status: "todo" });
    const updated = { ...base, status: "doing" as const };
    vi.mocked(loadTasks).mockResolvedValue([base]);
    vi.mocked(setTaskStatus).mockResolvedValue(updated);
    vi.mocked(addLog).mockImplementation(async (_taskId, text) => log("auto", text));

    const { getByTestId, getByText } = renderTab();
    await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
    await fireEvent.click(getByTestId("task-t1"));
    await waitFor(() => expect(getByTestId("detail-status")).toBeTruthy());

    await fireEvent.change(getByTestId("detail-status"), { target: { value: "doing" } });

    await waitFor(() => expect(addLog).toHaveBeenCalledWith("t1", "状态：未开始 → 进行中"));
    expect(addLog).toHaveBeenCalledTimes(1);
    expect(get(taskState).tasks[0].logCount).toBe(1);
    await waitFor(() => expect(getByText("状态：未开始 → 进行中")).toBeTruthy());
});

it("keeps the status change when the automatic log fails", async () => {
    const base = task({ status: "todo" });
    const updated = { ...base, status: "doing" as const };
    vi.mocked(loadTasks).mockResolvedValue([base]);
    vi.mocked(setTaskStatus).mockResolvedValue(updated);
    vi.mocked(addLog).mockRejectedValue(new Error("kernel down"));

    const { getByTestId } = renderTab();
    await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
    await fireEvent.click(getByTestId("task-t1"));
    await waitFor(() => expect(getByTestId("detail-status")).toBeTruthy());

    await fireEvent.change(getByTestId("detail-status"), { target: { value: "doing" } });

    await waitFor(() => expect(get(taskState).tasks[0].status).toBe("doing"));
    await waitFor(() =>
        expect(showMessage).toHaveBeenCalledWith(
            expect.stringContaining("添加进展失败"),
            5000,
            "error"
        )
    );
    expect(get(taskState).tasks[0].logCount).toBe(0);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanTab.test.ts -t "automatic"`
Expected: FAIL — `addLog` has not been called after a status change.

- [ ] **Step 4: Implement the status entry**

In `src/ui/KanbanTab.svelte`:

Add `tf` to the i18n import: `import { t, tf } from "@/i18n";`

Add a module-scope label map after the imports:

```ts
const STATUS_LABEL_KEYS: Record<TaskStatus, string> = {
    todo: "columnTodo",
    doing: "columnDoing",
    done: "columnDone",
    cancelled: "columnCancelled"
};
```

Add these functions inside the component, above `handleStatusChange`:

```ts
function autoStatusLogText(from: TaskStatus, to: TaskStatus): string {
    return tf("autoLogStatus", {
        from: t(STATUS_LABEL_KEYS[from]),
        to: t(STATUS_LABEL_KEYS[to])
    });
}

/**
 * Appends an automatic progress entry after a mutation succeeded.
 *
 * A failed log write is reported but never rolls back the mutation: the
 * status/progress change already landed in the document. When the open
 * drawer shows the affected task its list is updated optimistically; the
 * lagging SQL index is reconciled later by `loadTaskLogs`.
 */
async function appendAutoLog(task: Task, text: string): Promise<void> {
    const notebook = settings.dailyNoteNotebook;
    if (!notebook) {
        return;
    }
    try {
        const entry = await addLog(task.id, text);
        applyTask({ ...task, logCount: task.logCount + 1 }, notebook);
        if (selectedTaskId === task.id) {
            logs = [...logs, entry];
        }
    } catch (err) {
        showMessage(`${t("addLogFailed")}: ${String(err)}`, 5000, "error");
    }
}
```

In `handleStatusChange`, after `applyTask(updated, notebook);` and before `scheduleRefresh(notebook, 3500);`, add:

```ts
await appendAutoLog(updated, autoStatusLogText(task.status, status));
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanTab.test.ts`
Expected: PASS. The existing rebuild test now also writes an automatic entry through the `beforeEach` mock and still finds `新进展`.

---

### Task 3: Automatic progress entry from KanbanTab

**Files:**
- Modify: `src/ui/KanbanTab.svelte`
- Test: `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Consumes: `appendAutoLog(task, text)` and the `autoLogProgress` key from Task 2.
- Produces: `autoProgressLogText(from: number, to: number): string` inside `KanbanTab.svelte`.

- [ ] **Step 1: Write the failing tests**

Append inside `describe("KanbanTab")`:

```ts
it("writes an automatic progress update after a progress change", async () => {
    const base = task({ progress: 0 });
    const updated = { ...base, progress: 60 };
    vi.mocked(loadTasks).mockResolvedValue([base]);
    vi.mocked(setTaskProgress).mockResolvedValue(updated);
    vi.mocked(addLog).mockImplementation(async (_taskId, text) => log("auto", text));

    const { getByTestId, getByText } = renderTab();
    await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
    await fireEvent.click(getByTestId("task-t1"));
    await waitFor(() => expect(getByTestId("detail-progress")).toBeTruthy());

    await fireEvent.change(getByTestId("detail-progress"), { target: { value: "60" } });

    await waitFor(() => expect(addLog).toHaveBeenCalledWith("t1", "进度：0% → 60%"));
    expect(get(taskState).tasks[0].logCount).toBe(1);
    await waitFor(() => expect(getByText("进度：0% → 60%")).toBeTruthy());
});

it("does not write a progress update when the value did not change", async () => {
    const base = task({ progress: 40 });
    vi.mocked(loadTasks).mockResolvedValue([base]);
    vi.mocked(setTaskProgress).mockResolvedValue(base);

    const { getByTestId } = renderTab();
    await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
    await fireEvent.click(getByTestId("task-t1"));
    await waitFor(() => expect(getByTestId("detail-progress")).toBeTruthy());

    await fireEvent.change(getByTestId("detail-progress"), { target: { value: "40" } });

    await waitFor(() => expect(setTaskProgress).toHaveBeenCalled());
    expect(addLog).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanTab.test.ts -t "progress update"`
Expected: FAIL — `addLog` is never called from the progress handler.

- [ ] **Step 3: Implement the progress entry**

Add inside the component:

```ts
function autoProgressLogText(from: number, to: number): string {
    return tf("autoLogProgress", { from, to });
}
```

In `handleChangeProgress`, after `applyTask(updated, notebook);`, add:

```ts
if (updated.progress !== task.progress) {
    await appendAutoLog(updated, autoProgressLogText(task.progress, updated.progress));
}
```

Keep the existing `scheduleRefresh(notebook, 3500);` after it.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanTab.test.ts -t "progress"`
Expected: PASS for both new tests and the existing description/progress test.

---

### Task 4: Keep optimistic entries through a lagging reload

**Files:**
- Modify: `src/ui/KanbanTab.svelte`
- Test: `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Consumes: `loadTaskLogs(taskId)` currently replaces `logs` with the SQL result.
- Produces: `loadTaskLogs` keeps local entries whose ids the reload did not return, appended after the SQL rows.

- [ ] **Step 1: Write the failing test**

Append inside `describe("KanbanTab")`:

```ts
it("keeps an automatic entry when the reloaded timeline lags", async () => {
    const base = task({ id: "t1", logCount: 1 });
    const rebuilt = {
        ...base,
        id: "t2",
        status: "done" as const,
        progress: 100,
        marker: "x" as const
    };
    let resolveReload: (entries: LogEntry[]) => void = () => {};
    vi.mocked(loadTasks).mockResolvedValue([base]);
    vi.mocked(setTaskStatus).mockResolvedValue(rebuilt);
    vi.mocked(addLog).mockImplementation(async (_taskId, text) => log("auto", text));
    vi.mocked(loadLogs).mockImplementation((taskId) => {
        if (taskId === "t1") {
            return Promise.resolve([log("l1", "旧进展")]);
        }
        return new Promise<LogEntry[]>((resolve) => {
            resolveReload = resolve;
        });
    });

    const { getByTestId, getByText } = renderTab();
    await waitFor(() => expect(getByTestId("task-t1")).toBeTruthy());
    await fireEvent.click(getByTestId("task-t1"));
    await waitFor(() => expect(getByText("旧进展")).toBeTruthy());

    await fireEvent.change(getByTestId("detail-status"), { target: { value: "done" } });
    await waitFor(() => expect(addLog).toHaveBeenCalledWith("t2", "状态：未开始 → 已完成"));

    // The SQL index has not caught up: the rebuilt task's reload omits the
    // entry that was just written.
    resolveReload([log("l1", "旧进展")]);

    await waitFor(() => expect(getByText("状态：未开始 → 已完成")).toBeTruthy());
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanTab.test.ts -t "reloaded timeline lags"`
Expected: FAIL — the auto entry disappears when the deferred reload resolves.

- [ ] **Step 3: Implement the merge**

In `loadTaskLogs`, replace `logs = entries;` with:

```ts
const loadedIds = new Set(entries.map((entry) => entry.id));
const pending = logs.filter((entry) => !loadedIds.has(entry.id));
logs = pending.length > 0 ? [...entries, ...pending] : entries;
```

Keep the existing `selectedTaskId === taskId` guard and error handling unchanged.

- [ ] **Step 4: Run the test to verify it passes**

Run: `./node_modules/.bin/vitest run tests/ui/KanbanTab.test.ts`
Expected: PASS, including the existing rebuild test, which now runs with an automatic entry in the list.

---

### Task 5: Full verification and deployment

**Files:**
- No source changes.

- [ ] **Step 1: Run the full test suite**

Run: `./node_modules/.bin/vitest run`
Expected: all test files pass.

- [ ] **Step 2: Run type and Svelte checks**

Run: `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/svelte-check --tsconfig ./tsconfig.json`
Expected: `0 ERRORS 0 WARNINGS 0 FILES_WITH_PROBLEMS`.

- [ ] **Step 3: Build and deploy to the running SiYuan workspace**

Run:

```bash
NODE_ENV=production ./node_modules/.bin/vite build
rm -rf /tmp/daily-todo-kanban-backup-auto-log
cp -R "/Users/apple/Desktop/1工作空间/workspace/data/siyuan/data/plugins/daily-todo-kanban" /tmp/daily-todo-kanban-backup-auto-log
cp -R dist/* "/Users/apple/Desktop/1工作空间/workspace/data/siyuan/data/plugins/daily-todo-kanban/"
open "http://127.0.0.1:6806/"
```

Expected: build succeeds; the browser opens the SiYuan web UI.

- [ ] **Step 4: Report the verification checklist**

Tell the user to hard reload (`Cmd+Shift+R`) and verify:

1. A `done` / `cancelled` task's detail has no description textarea, save button, log input or add button; the description is read-only and history remains.
2. A `todo` / `doing` task keeps all four controls.
3. Dragging a card to a new status adds `状态：旧 → 新` to its progress and increments the count.
4. Changing the progress slider adds `进度：旧% → 新%`; a status change that resets progress adds only the status entry.
5. Reopening a finished task restores the editing controls.

---

## Follow-up Delta (2026-12-09, user-requested after the original plan)

- [x] Progress composer moved above the list; numeric markers removed; entries displayed newest-first (storage remains oldest-first).
- [x] Automatic entries tagged `custom-todo-log-auto=1` via `addAutoLog`; `loadLogs` returns `auto`; the detail defaults to manual entries with a `展开全部动态（N）` toggle.
- [x] `mergeLogs` shared by `loadTaskLogs` and `handleAddLog`, so a lagging manual reload cannot drop optimistic automatic entries. Regression test: `keeps automatic entries when a manual add-log reload lags`.
- [x] Verification: full suite 615 passed; tsc/svelte-check 0 errors / 0 warnings; rebuilt and deployed.

## Follow-up Delta (priority labels)

See `docs/superpowers/specs/2026-12-09-custom-priority-labels-design.md` and `docs/superpowers/plans/2026-12-09-custom-priority-labels.md`.
