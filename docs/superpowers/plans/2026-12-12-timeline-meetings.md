# 日历会议进入时间线（桌面 + 手机）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 桌面时间线与手机端新增的时间线版式按天展示会议：每天先会议（按开始时间）后任务；会议条目含图标/时间/地点/待补标记，点击打开会议详情；无日历账号时零变化。

**Architecture:** 时间线数据从「只任务」扩为「每天 = 会议 + 任务」，复用 #21 已写入 store 的窗口会议（过去 N + 未来 N）。桌面 TimelineView 增加会议节点/会议行与弹层条目；手机版式偏好扩为三态（grouped → paged → timeline），新增 `MobileTimeline.svelte` 单列版式；会议条目抽成共享的 `TimelineMeetingItem` 组件供桌面与手机复用。

**Tech Stack:** Svelte 5 + TypeScript + Vitest + @testing-library/svelte。

**Spec:** Prd 任务 #22 设计口径（msg `0237b4ec` + `50ad78c3`，2026-12-12 04:06/04:30Z）；owner 04:06Z msg `dbe15dab`：会议排任务前、手机也加时间线。

## Global Constraints

- 不改变 `src/model/calendar/` 的同步与待补语义（本任务只读展示）。
- 无日历账号（`calendarVisible === false`）时桌面/手机时间线与现状完全一致。
- 会议范围 = 同步窗口（过去 N + 未来 N）；依赖 #21 的 store 窗口会议。
- 任务筛选（状态/优先级/搜索）不影响会议；时间线期间筛选（全部/年/月）对会议生效。
- 手机版式记忆沿用同一 localStorage key；旧值兼容，默认 `grouped`。
- i18n 两语言 key 集合一致；门禁 `pnpm test` / `pnpm check` 0/0/0 / `pnpm build` 全绿。

## Review Focus

- 只有会议没有任务的日子：必须出现该天分组；空态只在整个时间段无任何条目时出现。
- 会议与任务详情互斥：打开会议走现有 `onOpenMeeting`（KanbanTab 已做 `closeDetail()`），不新增互斥逻辑。
- 同日多条目：会议必须排在任务前；弹层内同样先会议后任务，且每条可独立点击。
- 手机三态循环与记忆：B→A→时间线→B；`aria-pressed`/图标/`data-layout` 状态正确；重开保持。
- 时间线蛇形节点布局：会议-only 日期不能让栈索引/年份轴/骨架线（spine）错位；单条目会议卡与任务卡高度同类。
- 待补标记口径：已结束且未填结论（`meetingCardStatus === "pending"`），与看板一致；取消/移除不算待补。

---

### Task 1: 时间线日分组模型

**Files:**
- Modify: `src/model/timeline.ts:1-27`
- Test: `tests/model/timeline.test.ts`

**Interfaces:**
- Produces: `TimelineDayGroup` 改为 `{ date: DateStr; meetings: StoredMeeting[]; tasks: Task[] }`；`buildTimelineDays(tasks: Task[], meetings: StoredMeeting[]): TimelineDayGroup[]`（按日期并集、日期降序=最近在前；组内会议按 `event.start` 升序、任务用 `sortTasks`；无条目的日期不出现）。
- 保留 `groupTasksByDay` 仅供现有测试/其他调用，或改为薄封装（二选一，若删除则更新全部调用点）。

- [ ] **Step 1: 写失败测试**：任务+会议同日 → 一个组、meetings/tasks 均正确排序；会议-only 日出现；过去/未来日期都在（模型不裁剪，由调用方传窗口会议）；日期降序。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现** `buildTimelineDays`。
- [ ] **Step 4: 运行通过**。
- [ ] **Step 5: 提交** `feat(timeline): group meetings and tasks by day`。

### Task 2: 共享会议条目组件

**Files:**
- Create: `src/ui/TimelineMeetingItem.svelte`
- Test: `tests/ui/TimelineMeetingItem.test.ts`（新）

**Interfaces:**
- Props: `meeting: StoredMeeting`, `current: Date`, `onOpen(blockId: string): void`, `compact?: boolean`（默认 false）。
- 渲染：📅 图标 + 时间（全天显示「全天」，否则 `HH:mm–HH:mm`）+ 标题 + 地点（非空时）；`meetingCardStatus(meeting, current) === "pending"` 时显示 `t("meetingPending")` 徽标；`cancelled` 样式沿用 `meeting-card.is-cancelled`（删除线/透明度）。
- 输出按钮 `data-testid="timeline-meeting-{blockId}"`，点击/Enter/Space 调 `onOpen`。

- [ ] **Step 1: 写失败测试**：时间/地点/标题渲染；待补徽标只在 pending 出现；点击回调携带 blockId；全天显示「全天」。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**组件与样式（沿用时间线配色变量）。
- [ ] **Step 4: 运行通过**。
- [ ] **Step 5: 提交** `feat(timeline): add a shared meeting item`。

### Task 3: 桌面时间线接入会议

**Files:**
- Modify: `src/ui/TimelineView.svelte`（props、derived、toolbar 统计、节点渲染、空态）
- Modify: `src/ui/TimelineDayPopover.svelte`（分组会议 + `onOpenMeeting`）
- Modify: `src/ui/KanbanBoard.svelte:762`
- Test: `tests/ui/TimelineView.test.ts`, `tests/ui/TimelineDayPopover.test.ts`, `tests/ui/KanbanBoard.test.ts`

**Interfaces:**
- `TimelineView` props 增加：`meetings: StoredMeeting[]`（默认 `[]`）、`onOpenMeeting(blockId: string): void`（默认 noop）。
- 期间筛选：`period` 同时过滤 `meeting.event.date.startsWith(period)`；统计「项」数 = tasks + meetings（筛选后）。
- 节点规则：当天条目数 `n = meetings.length + tasks.length`；
  - `n === 0` 跳过；`n === 1` 且是会议 → 渲染 `TimelineMeetingItem` 作为 `node-card`；`n === 1` 且是任务 → 现有任务卡；
  - `n > 1` → 现有 day-card（计数 = n，预览前 3 条：会议在前、再任务；点击打开弹层）。
- 弹层：`TimelineDayPopover` 增加 `meetings` 与 `onOpenMeeting`；列表先渲染会议行（`TimelineMeetingItem compact`），再任务行；日期计数 = meetings + tasks。
- 会议-only 日的节点圆点用 `status-meeting` 类（accent 色），不影响任务圆点。
- `KanbanBoard` 把 `meetings` 和 `onOpenMeeting` 传给 `TimelineView`（已有同名 props）。

- [ ] **Step 1: 写失败测试**：会议-only 日出现节点；同日先会议后任务（DOM 顺序）；点击单会议节点回调；多条目日打开弹层且会议行在前、点击会议行回调；期间筛选（月/年）过滤会议；无账号（meetings=[]）时快照/行为与现状一致；统计项数含会议。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**（含 spine 测量对会议节点的兼容：`.node-dot` 仍存在）。
- [ ] **Step 4: 运行通过**。
- [ ] **Step 5: 提交** `feat(timeline): show meetings before tasks`。

### Task 4: 手机版式三态

**Files:**
- Modify: `src/ui/mobile/layoutPreference.ts:7-55`
- Test: `tests/ui/layoutPreference.test.ts`

**Interfaces:**
- `MobileLayout = "grouped" | "paged" | "timeline"`；`parseMobileLayout` 接受三者，未知值回退 `grouped`。
- `nextMobileLayout(layout: MobileLayout): MobileLayout`：grouped → paged → timeline → grouped。

- [ ] **Step 1: 写失败测试**：解析三值；未知回退；循环顺序三圈回到原点；存储写入 `timeline`。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**。
- [ ] **Step 4: 运行通过**。
- [ ] **Step 5: 提交** `feat(mobile): remember a third timeline layout`。

### Task 5: 手机时间线版式

**Files:**
- Create: `src/ui/mobile/MobileTimeline.svelte`
- Modify: `src/ui/mobile/MobileKanban.svelte`
- Test: `tests/ui/MobileTimeline.test.ts`（新）、`tests/ui/MobileKanban.test.ts`

**Interfaces:**
- `MobileTimeline` props：`tasks: Task[]`, `meetings: StoredMeeting[]`, `calendarVisible: boolean`, `onOpenDetail(taskId)`, `onOpenMeeting(blockId)`, `onToggleDone`, `onLongPress`, `now?: Date`（测试注入）。
- 渲染：单列、按日期降序；每天标题：今天 = `filterToday`，明天 = `meetingTomorrow` + 月日，其余 `formatMonthDayLabel`；组内先会议（`TimelineMeetingItem`）后任务（`TaskCard mobile`）；整页无条目时显示 `timelineEmpty`；无账号时不显示会议且与任务列表一致。
- `MobileKanban`：`toggleLayout` 改用 `nextMobileLayout`；`layout === "timeline"` 分支渲染 `MobileTimeline`（不受 `calendarVisible` 影响，会议为空即纯任务）；`data-layout` 取三值；按钮 `aria-pressed` = `layout !== "grouped"` 或增加 `aria-label` 含当前版式；图标增加时间线形态。

- [ ] **Step 1: 写失败测试**：三态点击循环 + localStorage 值；`data-layout`；时间线页会议在任务前、点击会议/任务回调正确；仅会议日出现；无账号只显示任务；重开恢复 timeline。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**组件与集成。
- [ ] **Step 4: 运行通过**。
- [ ] **Step 5: 提交** `feat(mobile): add the timeline layout with meetings`。

### Task 6: 门禁与合并验收

- [ ] **Step 1:** `pnpm test` 全绿。
- [ ] **Step 2:** `pnpm check` 0 错误 0 警告。
- [ ] **Step 3:** `pnpm build` 通过；记录包哈希（不发布）。
- [ ] **Step 4:** 真机自检：桌面时间线会议在前、点击详情；手机三态循环与记忆；无账号零变化。
- [ ] **Step 5:** 贴任务结果，交 Prd 走查、Cindy 终验；发布等 owner 定版本号并确认。
