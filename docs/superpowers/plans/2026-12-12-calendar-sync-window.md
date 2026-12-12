# 日历同步窗口（过去 N + 未来 N）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 会议同步窗口可配置「过去 N 天 + 未来 N 天」（0–90，两个独立 N），未来会议写入对应日期日记并进入看板会议列（今天之后按日期分组）。

**Architecture:** 配置层把 `backfillDays: 7|14|30` 放宽为 `backfillDays: number (0–90)` 并新增 `forwardDays: number (0–90)`；`syncWindow` 生成 `[today−N, today+N]` 的日期与查询区间；`calendarStore` 从「只读今天」改为「读整个窗口」并缓存窗口会议；三个会议列表（桌面列 / 手机 B 分组 / 手机 A 会议页）共用同一拆分辅助函数，今天保持平铺、未来按日期分组。过去段同步/待补语义完全不变。

**Tech Stack:** Svelte 5 + TypeScript + Vitest + @testing-library/svelte；SiYuan 插件（无框架构建，Vite）。

**Spec:** Prd 任务 #21 设计口径（msg `a0545698` + `e3dd77e9`，2026-12-12 04:06/04:30Z）；owner 04:06Z msg `dbe15dab` 三个口径：两个独立 N、未来会议进会议列、手机端同样。

## Global Constraints

- 版本号不动（沿用 1.5.1），发布前由 owner 定新版本号（Prd 已声明）。
- 过去段同步语义不变：补记范围、待补结论、删除/移动/改期规则原样。
- 未来会议不产生「待补结论」（`applyMeetings` 现有 `date < today` 规则保持）。
- 窗口缩小不删除已写入内容；窗口内服务器不再返回的事件仍按现有规则标记移除。
- 无账号 / 未来 N=0 时，行为与现状完全一致。
- i18n `i18n/zh_CN.json` 与 `i18n/en_US.json` key 集合必须一致且非空。
- 门禁：`pnpm test`、`pnpm check` 0/0/0、`pnpm build` 全绿。

## Review Focus

- 旧设置迁移：已保存 `backfillDays: 7|14|30` 必须原值保留为过去 N，`forwardDays` 缺省 0（不能因放宽类型把旧值重置为默认）。
- 输入校验：空串、非数字、负值、>90、小数；失焦前不写入 draft，非法时回退到上次有效值。
- 91 天窗口性能：一次性并行读取存在的日记，不逐日串行阻塞；不得为读会议创建日记。
- 今天无会议但未来有会议：不得显示「今天没有会议」空态，也不得把过去会议当今日卡片渲染。
- 未来组日期跨月/跨年与本地化：`明天 · 12月13日`，其余 `12月14日` / `December 14`。
- 窗口外旧会议：窗口缩小后不再显示，但日记内容保留、不被删除。

---

### Task 1: 配置字段与迁移

**Files:**
- Modify: `src/model/calendar/config.ts:7-23,101-116`
- Modify: `src/ui/calendarPresets.ts:105-119`
- Test: `tests/model/calendar/config.test.ts`, `tests/ui/calendarPresets.test.ts`

**Interfaces:**
- Produces: `CalendarConfig.backfillDays: number`（0–90，默认 7）、`CalendarConfig.forwardDays: number`（0–90，默认 0）；`normalizeCalendarConfig` 对两者做整数截断 + 0/90 截断，非法回退默认。

- [ ] **Step 1: 写失败测试**：旧值 7/14/30 迁移为过去 N；`backfillDays: 10` 保留 10；`forwardDays` 缺省 0；`-1→0`、`100→90`、`7.9→7`、`"14"→7`；`calendarConfigChanged` 在 `forwardDays` 不同时为 true。
- [ ] **Step 2: 运行测试确认失败**。
- [ ] **Step 3: 实现**：类型放宽 + `clampDays(value)`；`calendarConfigChanged` 加 `forwardDays` 比较。
- [ ] **Step 4: 运行测试通过**。
- [ ] **Step 5: 提交** `feat(config): widen sync window to past/forward day counts`。

### Task 2: 同步窗口与同步管线

**Files:**
- Modify: `src/model/calendar/sync.ts:13-30,160`
- Test: `tests/model/calendar/sync.test.ts`

**Interfaces:**
- Produces: `syncWindow(today: string, backfillDays: number, forwardDays: number): SyncWindow`；`dates = [today−N … today+N]` 升序；`end = today+forwardDays+1 00:00`（exclusive）。
- Consumes: Task 1 的 `config.forwardDays`。

- [ ] **Step 1: 写失败测试**：`syncWindow("2026-12-11", 7, 0)` 与原用例完全一致；`(…, 7, 2)` → `dates` 到 `2026-12-13`、`end = 12-14 00:00`；`(…, 0, 0)` → `["2026-12-11"]`；`runSync` 把 `forwardDays` 传入窗口、未来日期进入 `apply` 的 `dates`；未来事件写入 `apply`（不在 pending）。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现** `syncWindow` 与 `runSync` 调用。
- [ ] **Step 4: 运行通过**（含既有 7 天用例零改动）。
- [ ] **Step 5: 提交** `feat(sync): add forward window days`。

### Task 3: 设置页两个整数输入

**Files:**
- Modify: `src/ui/calendarSettings.ts:125-170`
- Modify: `src/index.ts:1015-1035`（若选项标题/描述需换 key）
- Modify: `i18n/zh_CN.json`, `i18n/en_US.json`
- Test: `tests/ui/calendarSettings.test.ts`

**Interfaces:**
- Produces: `buildPastDaysInput(draft)` / `buildForwardDaysInput(draft)`（`input type="number" min=0 max=90 step=1`，`data-testid="calendar-backfill"` / `"calendar-forward"`）；`change` 事件时 `parseInt` → clamp 0–90 → 写 draft；非法/空恢复为 draft 当前值并回写 input。
- 新增 i18n：`settingsCalendarPastDays`「过去天数」/“Past days”、`settingsCalendarPastDaysDesc`、`settingsCalendarFutureDays`「未来天数」/“Future days”、`settingsCalendarFutureDaysDesc`；移除仅被旧下拉使用的 `settingsCalendarBackfill_7/14/30` 三条（两语言同步）。

- [ ] **Step 1: 写失败测试**：设置项标题为两个新 key；输入默认 `7`/`0`；输入 `14` 后 draft.backfillDays=14；输入 `120` → 90；`-5` → 0；清空失焦 → 恢复上次值；`forward=3` 写入 draft.forwardDays。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**输入与文案。
- [ ] **Step 4: 运行通过**（含 i18n parity 测试）。
- [ ] **Step 5: 提交** `feat(settings): edit past and forward sync days`。

### Task 4: 窗口会议加载进 store

**Files:**
- Modify: `src/stores/calendarStore.ts:117-159`
- Modify: `src/model/calendar/runtime.ts:76-98`
- Modify: `src/ui/KanbanTab.svelte:225-235`
- Modify: `src/stores/calendarStore.ts` state：新增 `forwardDays: number`（`applyCalendarVisibility`/`applySyncToStore` 从 config 写入，`EMPTY_CALENDAR_VIEW` 为 0）。
- Test: `tests/stores/calendarStore.test.ts`, `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Produces: `loadWindowMeetings(notebook: string, today: string, config?: CalendarConfig): Promise<StoredMeeting[]>`（内部 `syncWindow(today, config.backfillDays, config.forwardDays).dates`，`Promise.all(findDailyNote)`，跳过不存在日记，汇总后按配置过滤，不创建日记）；保留 `loadTodayMeetings` 作为仅今天的薄封装或删除并更新调用点（二选一，推荐直接替换）。
- Produces: `CalendarViewState.forwardDays`。

- [ ] **Step 1: 写失败测试**：窗口内 3 天日记返回合并会议；不存在的日期不报错；91 天窗口对 `findDailyNote` 调用 91 次且不调用 `ensureDailyNote`；禁用账号/未选日历被过滤；`applySyncToStore(..., {forwardDays: 2})` 后 state.forwardDays=2。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**加载与 state 字段，runtime/KanbanTab 改用新函数。
- [ ] **Step 4: 运行通过**（既有 today 用例按新签名迁移）。
- [ ] **Step 5: 提交** `feat(calendar): load meetings across the sync window`。

### Task 5: 会议列未来分组（桌面 / 手机 B / 手机 A）

**Files:**
- Create: `src/model/calendar/meetingDays.ts`
- Modify: `src/ui/MeetingColumn.svelte`
- Modify: `src/ui/mobile/MobileKanban.svelte`
- Modify: `src/ui/KanbanBoard.svelte`（透传 `forwardDays`）
- Modify: `src/ui/KanbanTab.svelte`（向 KanbanBoard/MobileKanban 传 `calendarForwardDays`）
- Modify: `i18n/zh_CN.json`, `i18n/en_US.json`
- Test: `tests/model/calendar/meetingDays.test.ts`（新）、`tests/ui/MeetingColumn.test.ts`、`tests/ui/MobileKanban.test.ts`

**Interfaces:**
- Produces: `splitMeetingDays(meetings: StoredMeeting[], today: string): { today: StoredMeeting[]; future: { date: string; meetings: StoredMeeting[] }[] }`（过滤 `date < today`；today 与 future 组内均为**全天会议排最前，再按开始时间升序**；future 按日期升序；无会议的日期不产生组）。
- Produces: `meetingDayLabel(date: string, today: string): string`（`date === addDays(today,1)` → `${t("meetingTomorrow")} · ${formatMonthDayLabel(date)}`；否则 `formatMonthDayLabel(date)`）。
- 新增 i18n：`meetingTomorrow`「明天」/“Tomorrow”、`meetingColumnSubtitleFuture`「今天与未来 {count} 天 · 不计入任务统计」/“Today + next {count} days · not counted as tasks”。
- 列头计数 = today+future 会议数；副标题：`forwardDays > 0` 用新 key，否则原样；空态仅在 today+future+pending 全空时显示；搜索同时过滤未来会议（标题/地点）。
- 手机 A 会议页：今天小节标题保持「今天」，其下加未来分组；空态同样仅全空显示。

- [ ] **Step 1: 写失败测试**：模型拆分（过去剔除、未来分组排序、**全天会议排最前**、明天标签）；桌面列出现未来组头与卡片、计数、N=0 无未来组、仅未来时无「今天没有会议」、搜索过滤未来；手机 B/A 同断言。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**共享辅助 + 三处渲染 + props 透传。
- [ ] **Step 4: 运行通过**。
- [ ] **Step 5: 提交** `feat(calendar): group future meetings by day`。

### Task 6: 门禁与合并验收

- [ ] **Step 1:** `pnpm test` 全绿（目标 ≥1173 + 新增）。
- [ ] **Step 2:** `pnpm check` 0 错误 0 警告。
- [ ] **Step 3:** `pnpm build` 通过；记录 `package.zip` 哈希（仅供走查，不发布）。
- [ ] **Step 4:** 装机真机自检（本机 SiYuan）：过去默认 7/未来 0 行为与 1.5.1 一致；设未来 2 后同步写入未来日记并出现在会议列；窗口缩小不删内容。
- [ ] **Step 5:** 贴任务结果，交 Prd 走查、Cindy 终验；发布等 owner 定版本号并确认。
