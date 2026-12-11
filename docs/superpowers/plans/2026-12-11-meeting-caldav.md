# v1.5.0 会议 CalDAV 同步与会议记录 · 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 CalDAV 日历里的会议只读同步到当天日记的「会议」托管区，在任务看板最左侧提供独立会议列与会议详情抽屉（结论、行动项转任务），会议不是任务、不计入任务统计；未配置日历账号时整个日历 UI 与网络请求都不出现。

**Architecture:** 会议是日记里的原生 Callout 块（`NodeCallout` + `custom-calendar-*` 属性），与任务块完全隔离；同步层经思源内核 `/api/network/forwardProxy` 走 CalDAV（PROPFIND/REPORT/GET + Basic），解析 iCalendar 后按「账号+日历+UID+recurrence」幂等写入；UI 从设置派生的可见性决定是否渲染会议列与同步条。

**Tech Stack:** TypeScript + Svelte 5 + Vite（现有插件栈）；`ical.js@2.2.1`（iCalendar 解析/循环展开）；浏览器 `DOMParser`（CalDAV multistatus，不引入 XML 依赖）；思源内核 HTTP API（现有 `src/api.ts` 传输层）。

**Spec:** `docs/superpowers/specs/2026-12-11-meeting-caldav-design.md`（Prd 产品规格的仓库副本，**规格 v3**：v2 更新同步窗口 `[今天−N 天 00:00, 明天 00:00)`、待补横幅只统计过去日期；v3 定导出不含会议（§8 #15）、同日改时间不重排块、结论区=除标题/行动项/任务外全部内容且抽屉整体替换。原文 artifact https://app.raft.build/artifacts/SnrEEmFb9PX5bWbXddcWnG ，demo v2 https://app.raft.build/artifacts/8eppifUoLNFvh3y324wpm7）。规格与本文冲突时以规格 §8 验收标准为准；实现口径以本文为准。

## Spike 结论（2026-12-11 已用本机思源 3.9.0 实测）

1. **内核 `forwardProxy` 满足 CalDAV 需求**（`/api/network/forwardProxy`）：
   - `method` 可为任意字符串（PROPFIND/REPORT 实测 207）；`headers` 数组透传（Basic Authorization、Depth、Content-Type 均到达服务端）；`timeout` 毫秒可调；响应返回 `status/body/headers`，401 与 `WWW-Authenticate` 原样透传；外部 HTTPS（TLS）正常；响应体上限 32 MB。
   - **坑 1**：`payloadEncoding: "text"` 时内核**不发送请求体**（Go 空 case）。统一用 `payloadEncoding: "base64"` 传 XML 体。
   - **坑 2**：默认跟随重定向；301/302 会把 PROPFIND 改成 GET，跨主机重定向会丢 Authorization。实现必须 `redirect: false` 并自行重放同源重定向（最多 3 次，保留方法与 Authorization）。
   - **坑 3**：网络/超时失败时内核返回 `code=8`（`forward request failed`），不是 HTTP 状态；同步层按账号网络失败处理。
2. **Callout 可由 Markdown 创建**：`appendBlock(parentID, "> [!NOTE]\n> <标题>")` 得到 `data-type="NodeCallout"`；标题是 callout 的第一个 `p` 子块；属性可用 `setBlockAttrs` 挂在 callout 上。
3. **日历图标**：`getBlockDOM` 取 callout DOM，替换 `<span class="callout-icon">` 文本为 📅 后 `updateBlock({dataType:"dom"})`，子块 ID 全保留（实测）。创建后设置一次即可，后续同步不动 DOM。
4. **跨文档移动 callout**：`moveBlock(calloutId, targetDocId)` 成功，子块（结论/行动项）随行、ID 不变。
5. **行动项转任务**：普通列表项不能直接调 `updateTaskListItemMarker`（内核报 `block is not a task list item`）；改用 `updateBlock({dataType:"markdown", data:"- [ ] <title>"})` 原地转换，**块 ID 不变、子块保留**（实测），随后 `setBlockAttrs` 写 `custom-todo-*` 与 `custom-todo-meeting`。

## Confirmed technical decisions

- **账号配置与凭据**：并入现有 `Settings`（`settings.json`，插件本机 `data/storage/petal/daily-todo-kanban/`），新增字段 `calendar: CalendarConfig`。密码只存在该文件；不得进入文档属性、导出包、日志、消息。设置界面以密码框掩码，显示明文存储风险与「应用专用密码」建议。
- **XML**：用浏览器 `DOMParser` 解析 multistatus（jsdom 测试可用），不新增 XML 依赖。
- **iCalendar**：用 `ical.js@2.2.1` 解析 + 循环展开（RRULE/EXDATE/RECURRENCE-ID/TZID）。若 Task 3 发现该依赖无法在 Vite/jsdom 下打包运行，降级方案为 `rrule@2.8.1` + 自写 ICS 属性解析；不得自研完整 RRULE。
- **同步窗口**：本地时间「今天 − N 天 00:00」到「**明天 00:00（exclusive）**」，N∈{7,14,30}，默认 7；**今天全天（含下午尚未开始的会议）必须在窗口内**，不预写未来日记。
- **托管区**：H2 标题块属性 `custom-calendar-section=1`；范围为该标题后、下一个 H1/H2 前；会议 callout 与标题同级（文档级兄弟块），按 `custom-calendar-start` 升序插入。
- **幂等键**：`custom-calendar-account` + `-calendar` + `-uid` + `-recurrence`。匹配可发生在文档任意位置：**从文档根递归 `getChildBlocks` + `getBlockAttrs` 扫描 callout**（覆盖用户缩进/拖入列表或引用的嵌套块；即时 API，不受 SQL 索引滞后影响，不使用 attributes SQL）；重复同步只更新属性与标题 p，**永不改写子块**。
- **同步单飞**：`syncCalendar` 层 in-flight 互斥；打开看板/30 分钟/手动重叠时第二次复用同一 Promise，绝不并发「先读后写」。
- **删除检测接线**：每次同步按账号取范围内已存会议，对「本次 REPORT 未出现」的会议按 `custom-calendar-href` 定向复查；只有 404 才标 `removed`，401/5xx/网络错误保留原状态。
- **HTTPS**：账号服务器地址必须 `https://`；仅 `localhost` / `127.0.0.1` / `[::1]` 允许 `http://`（本机 mock 用）；其余 http 拒绝并提示明文凭据风险。
- **同日改时间**：同步只更新属性，不在文档内移动块；UI 以 `start` 排序为准（不 delete/重建，避免丢用户内容）。
- **结论区与抽屉**（规格 v3 #13）：结论区 = 会议块下**除标题、行动项、任务外的所有块**；抽屉读取最新内容，保存时**整体替换结论区**（保留标题/行动项/任务），文档手写与抽屉是同一份数据、不会出现两份；保存会重建结论块（块 ID 变化、区内块引用可能失效，v1.5.0 接受）；`custom-calendar-conclusion` 仅内部标记，**不作保存边界**。
- **导出范围**：v1.5.0 导出仍只按任务渲染，**不含会议**；月度笔记通过 `query_embed` 自动包含会议。导出会议留待下一版（待 Prd 确认 §6 措辞）。
- **行动项转任务**：开始日期 = **会议日期**（callout 的 `custom-calendar-date`），不是转换当天（任务不变量：start 真源是所在日记日期）；转换后清除 `custom-calendar-action=1`，改挂 `custom-todo-meeting`。
- **待补结论横幅**：只统计 `date < today` 的会议；今天已结束未记录的会议只在会议列显示「待补结论」，不进横幅。
- **跨账号去重**：UID + recurrence 相同只保留设置顺序最靠前的账号。
- **改期移动失败**：保留原块并写内部属性 `custom-calendar-reschedule-pending=1`（界面提示「已改期」），不回滚、不丢用户内容。
- **凭据不外泄**：任何日志/错误消息只含账号 ID、状态码与 URL（不含 userinfo）；测试断言导出的设置摘要不含 token/password。
- **版本号**：本计划不改版本号；发布任务按 owner 决定 bump 到 1.5.0（发布闸门：验收后 owner 明确同意）。

## Review Focus

以下 5 类输入/失败模式最容易伤到真实用户，计划在各任务的测试里钉死：

1. **CalDAV 服务器重定向**（`/dav` → `/dav/`、http→https）：内核默认会把 PROPFIND 变成 GET、跨主机丢 Authorization → Task 1 必须测试「同源 301 保留方法/认证重放」「跨源 301 拒绝」。
2. **时区/DST/全天**（UTC、TZID=Asia/Shanghai、跨午夜、DST 边界、全天事件）：错误会写错日期 → Task 3 用固定 ICS fixture 断言本地日期/时间。
3. **同步覆盖用户内容**（结论、行动项、手写备注）：Task 5/6 测试「只更新属性与标题，子块逐项不变」；Task 10 测试结论只替换带 `custom-calendar-conclusion=1` 的块。
4. **未配置/全部停用时仍发网络请求或显示会议 UI**：Task 4 的 `calendarVisible` + Task 8 的调度器 + Task 9 列渲染三条测试同时钉死。
5. **凭据泄漏**（文档属性、导出、日志、错误文案）：Task 4/12 测试账号摘要与错误信息不含密码；Task 13 测试导出包不含 `custom-calendar-*` 会议内容，且任务统计不含会议。

## File Structure

新增：
- `src/model/calendar/types.ts` — 全模块共享类型（CalendarAccount/Config/Event/StoredMeeting/ActionItem/SyncSummary…）。
- `src/model/calendar/caldav.ts` — forwardProxy 之上的 CalDAV 客户端：请求、同源重定向、错误分类、multistatus 解析、列日历、REPORT 查询、href 复查。
- `src/model/calendar/ical.ts` — iCalendar 解析与循环展开（ical.js 封装；输出本地时间 occurrence）。
- `src/model/calendar/config.ts` — 配置默认值/归一化、可见性规则、账号摘要（脱敏）。
- `src/model/calendar/meetings.ts` — 日记「会议」托管区与 callout 读写：确保区、扫描、插入排序、元数据更新、状态、跨文档移动。
- `src/model/calendar/actionItems.ts` — 行动项读取/新增/转任务。
- `src/model/calendar/sync.ts` — 同步编排：取数（按账号隔离）→ 去重 → 按日期写入/更新/移动 → 返回摘要与待补结论。
- `src/model/calendar/scheduler.ts` — 触发器：打开看板、30 分钟、手动；无可同步配置时不启动。
- `src/stores/calendarStore.ts` — 看板/详情共享状态（今日会议、可见性、同步状态、待补数）。
- `src/ui/MeetingColumn.svelte` — 会议列（列头、卡片、空态、横幅入口）。
- `src/ui/MeetingDetail.svelte` — 会议抽屉（元数据、结论编辑、行动项、转任务）。
- `src/ui/calendarSettings.ts` — 设置面板的账号列表/日历勾选/选项 DOM 构建（沿用 index.ts 的命令式 Setting 风格）。
- 测试：`tests/model/calendar/*.test.ts`、`tests/ui/MeetingColumn.test.ts`、`tests/ui/MeetingDetail.test.ts`。

修改：
- `src/api.ts` — 新增 `forwardProxy()` 传输封装。
- `src/model/settings.ts` — `Settings.calendar` 字段与归一化接线。
- `src/model/tasks.ts` — `Task.meetingId?`（`custom-todo-meeting`）解析。
- `src/ui/KanbanBoard.svelte` — 最左会议列、同步条、横幅、统计分离、搜索含会议。
- `src/ui/KanbanTab.svelte` — 触发打开看板同步、传入会议 props/handlers。
- `src/ui/TaskDetail.svelte` — 「来自会议」回链（如详情组件在当前结构中）。
- `src/index.ts` — 启动调度器、设置面板接入日历配置。
- `i18n/zh_CN.json`、`i18n/en_US.json` — 新增文案。
- `package.json` + `pnpm-lock.yaml` — `ical.js@2.2.1`。

---

### Task 1: forwardProxy 传输 + CalDAV 请求核心

**Files:**
- Modify: `src/api.ts`
- Create: `src/model/calendar/caldav.ts`, `src/model/calendar/types.ts`（仅本任务需要的类型）
- Test: `tests/api.test.ts`, `tests/model/calendar/caldav.test.ts`

**Interfaces:**
- Consumes: 现有 `post<T>(url, body)` 传输（测试注入 fake transport）、`ApiError`。
- Produces:
  - `src/api.ts`: `export interface ForwardProxyOptions { url: string; method?: string; timeoutMs?: number; headers?: Record<string, string>; contentType?: string; payload?: string; redirect?: boolean }`；`export interface ForwardProxyResult { status: number; contentType: string; body: string; headers: Record<string, string[]>; elapsed: number }`；`export async function forwardProxy(options: ForwardProxyOptions): Promise<ForwardProxyResult>`。
  - `src/model/calendar/caldav.ts`: `export type CalDavErrorKind = "unauthorized" | "network" | "server" | "parse" | "redirect"`；`export class CalDavError extends Error { readonly kind: CalDavErrorKind; readonly status: number }`；`export function basicAuthHeader(username: string, password: string): string`；`export function normalizeServerUrl(url: string): string`；`export async function davRequest(account: CalendarAccount, request: { method: string; url: string; body?: string; headers?: Record<string, string>; contentType?: string; timeoutMs?: number }): Promise<ForwardProxyResult>`。
  - `src/model/calendar/types.ts`: `export interface CalendarChoice { href: string; displayName: string; selected: boolean }`；`export interface CalendarAccount { id: string; name: string; serverUrl: string; username: string; password: string; enabled: boolean; calendars: CalendarChoice[] }`；`export interface ActionItem { id: string; text: string; taskId: string | null; done: boolean }`。

- [ ] **Step 1: 写失败测试（api.test.ts）**：`forwardProxy` 发送 `payloadEncoding: "base64"` 与单个 `headers` 对象数组，并映射返回。

```ts
it("forwards CalDAV bodies as base64 and passes headers", async () => {
  responder = () => ({ code: 0, data: { status: 207, contentType: "application/xml", body: "<xml/>", headers: { Dav: ["1"] }, elapsed: 3 } });
  const res = await forwardProxy({ url: "https://cal.example/dav/", method: "PROPFIND", headers: { Depth: "0", Authorization: "Basic x" }, payload: "<propfind/>", contentType: "application/xml" });
  const body = calls[0].body;
  expect(calls[0].url).toBe("/api/network/forwardProxy");
  expect(body.method).toBe("PROPFIND");
  expect(body.payloadEncoding).toBe("base64");
  expect(Buffer.from(body.payload, "base64").toString()).toBe("<propfind/>");
  expect(body.headers).toEqual([{ Depth: "0" }, { Authorization: "Basic x" }]);
  expect(res.status).toBe(207);
});
```

- [ ] **Step 2: 跑测试确认失败**：`pnpm vitest run tests/api.test.ts` → FAIL（`forwardProxy` 未定义）。
- [ ] **Step 3: 实现 `forwardProxy`**：`post("/api/network/forwardProxy", {...})`；`payload` 存在时用 base64（浏览器 `btoa` 不能直接编码非 Latin1，先 `TextEncoder` 转 bytes 再按块转 base64；测试环境用 `Buffer` 不引入；写一个纯函数 `toBase64Utf8`）；`headers` 转 `Object.entries().map(([k,v]) => ({[k]:v}))`；`timeout` 仅在给出时传。
- [ ] **Step 4: 写失败测试（caldav.test.ts）**：认证头、URL 归一化、401→unauthorized、code 8→network、同源 301 重放、跨源 301 拒绝、请求体 base64。

```ts
it("replays a same-origin redirect with the same method and auth", async () => {
  transport = vi.fn()
    .mockResolvedValueOnce({ code: 0, data: { status: 301, headers: { Location: ["https://cal.example/dav/"] }, body: "", contentType: "", elapsed: 1 } })
    .mockResolvedValueOnce({ code: 0, data: { status: 207, headers: {}, body: "<multistatus/>", contentType: "application/xml", elapsed: 1 } });
  const res = await davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav", body: "<propfind/>", contentType: "application/xml" });
  expect(transport).toHaveBeenCalledTimes(2);
  const second = transport.mock.calls[1][1];
  expect(second.method).toBe("PROPFIND");
  expect(second.headers).toContainEqual({ Authorization: "Basic dGVzdDp0ZXN0" });
  expect(res.status).toBe(207);
});
it("refuses a cross-origin redirect so credentials never leave the host", async () => {
  transport.mockResolvedValueOnce({ code: 0, data: { status: 301, headers: { Location: ["https://evil.example/dav/"] }, body: "" } });
  await expect(davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav/" })).rejects.toMatchObject({ kind: "redirect" });
});
it("maps kernel code 8 to a network error", async () => {
  transport.mockResolvedValueOnce({ code: 8, msg: "forward request failed: timeout", data: null });
  await expect(davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav/" })).rejects.toMatchObject({ kind: "network" });
});
it("maps 401 to unauthorized and keeps the status", async () => {
  transport.mockResolvedValueOnce({ code: 0, data: { status: 401, headers: { "Www-Authenticate": ['Basic realm="x"'] }, body: "" } });
  await expect(davRequest(account, { method: "PROPFIND", url: "https://cal.example/dav/" })).rejects.toMatchObject({ kind: "unauthorized", status: 401 });
});
```

- [ ] **Step 5: 实现 `davRequest`**：始终 `redirect:false`；`basicAuthHeader` 用 UTF-8 安全的 base64（同 `toBase64Utf8`，抽到 `src/model/calendar/base64.ts` 供两处使用）；重定向仅允许同 scheme+host+port，最多 3 次；301/302/303/307/308 一律用原方法重放（CalDAV 语义）；`status>=400` 分类：401→unauthorized，其余 4xx/5xx→server；`code 8`→network；XML 解析失败由上层映射 parse。
- [ ] **Step 6: 全量跑相关测试并提交**：`pnpm vitest run tests/api.test.ts tests/model/calendar/caldav.test.ts` → PASS；`git add ... && git commit -m "feat(calendar): forwardProxy transport and CalDAV request core"`。

---

### Task 2: CalDAV 发现（multistatus → 日历列表）与连接测试

**Files:**
- Modify: `src/model/calendar/caldav.ts`
- Test: `tests/model/calendar/caldav.test.ts`（追加）

**Interfaces:**
- Produces: `export function parseCalendarList(xml: string, baseUrl: string): CalendarChoice[]`（只保留 `resourcetype` 含 `calendar` 且组件集含 VEVENT 的集合）；`export async function listCalendars(account: CalendarAccount): Promise<CalendarChoice[]>`（PROPFIND `Depth:1`，请求 `displayname` 与 `supported-calendar-component-set`）；`export async function testConnection(account: CalendarAccount): Promise<{ ok: true } | { ok: false; kind: CalDavErrorKind; status?: number }>`。

- [ ] **Step 1: 失败测试**：用两段 fixture（含一个日历集合、一个普通集合、一个只支持 VTODO 的集合、相对与绝对 href）断言只返回 VEVENT 日历，href 解析为绝对 URL，displayName 为空时回退 href。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `parseCalendarList`**（`DOMParser`，`getElementsByTagNameNS("DAV:","response")`；`resourcetype` 下 `calendar`；`supported-calendar-component-set` 的 `comp@name=VEVENT`；缺该元素时保留并标记可选）。
- [ ] **Step 4: 实现 `listCalendars`/`testConnection`**：账号 serverUrl 归一化后 PROPFIND；401→`{ok:false,kind:"unauthorized"}`；空列表算成功但 `calendarVisible` 仍为 false。
- [ ] **Step 5: 跑测试并提交**：`git commit -m "feat(calendar): discover CalDAV calendars from multistatus"`。

---

### Task 3: iCalendar 解析与循环展开

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`（`pnpm add ical.js@2.2.1`）
- Create: `src/model/calendar/ical.ts`
- Test: `tests/model/calendar/ical.test.ts`
- Fixtures: `tests/fixtures/calendar/*.ics`（同目录内联字符串亦可）

**Interfaces:**
- Produces:
  - `export interface RawOccurrence { uid: string; recurrenceId: string; href: string; start: Date; end: Date; allDay: boolean; title: string; location: string; attendees: string[]; status: "confirmed" | "tentative" | "cancelled"; rrule: string }`
  - `export function expandIcs(ics: string, href: string, rangeStart: Date, rangeEnd: Date, options: { includeAllDay: boolean }): RawOccurrence[]`
  - `export function localDateTime(date: Date): { date: string; stamp: string }`（`YYYY-MM-DD` / `YYYY-MM-DD HH:mm`，本地时区）。

- [ ] **Step 1: 安装依赖并写失败测试**：`pnpm add ical.js@2.2.1`；测试覆盖：
  - 单次 VEVENT（TZID=Asia/Shanghai）→ 本地 10:00–11:00；
  - UTC 事件（Z）→ 本地时间换算；
  - 每周 RRULE + UNTIL → 范围内 3 次；
  - EXDATE 排除其中 1 次；
  - RECURRENCE-ID 覆盖实例（改时间/改标题）；
  - 全天事件：`includeAllDay:false` 不返回；true 返回 `allDay:true`；
  - DST 边界（America/New_York 跨 3 月第二个周日）日期不偏移；
  - STATUS:CANCELLED 保留并标记 `cancelled`。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `expandIcs`**：`ICAL.parse` → 按 UID 分组 VEVENT；主事件（无 RECURRENCE-ID）用 `ICAL.RecurExpansion` 展开，应用 EXDATE；例外组件（有 RECURRENCE-ID）替换对应 occurrence；`status` 取 `STATUS`；`RRULE` 原文取 `event.component.getFirstPropertyValue("rrule")?.toString()`；时间转换统一 `toJSDate()` 后按本地时区格式化；未知 TZID 时按 floating/本地处理并在事件上保留原始 TZID 到 `rrule` 以外的调试字段（不写文档）。
- [ ] **Step 4: 跑单文件测试**：`pnpm vitest run tests/model/calendar/ical.test.ts` → PASS。
- [ ] **Step 5: 提交**：`git add package.json pnpm-lock.yaml src/model/calendar/ical.ts tests/... && git commit -m "feat(calendar): parse iCalendar and expand recurrences"`。

> 若 ical.js 在 Vite/jsdom 下无法打包或行为不符：在任务内改用 `rrule@2.8.1` + 自写属性解析（unfold、property 参数、DTSTART/DTEND/EXDATE/STATUS），保持上面同一组测试与 `RawOccurrence` 接口不变；在 SDD ledger 记录降级理由。

---

### Task 4: 日历配置模型、归一化与可见性规则

**Files:**
- Create: `src/model/calendar/config.ts`
- Modify: `src/model/settings.ts`
- Test: `tests/model/calendar/config.test.ts`, `tests/model/settings.test.ts`（追加）

**Interfaces:**
- Produces:
  - `export interface CalendarConfig { accounts: CalendarAccount[]; autoSyncOnOpen: boolean; syncInterval: "30min" | "open" | "manual"; backfillDays: 7 | 14 | 30; includeAllDay: boolean; autoCreateDailyNote: boolean }`
  - `export const DEFAULT_CALENDAR_CONFIG: CalendarConfig`
  - `export function normalizeCalendarConfig(raw: unknown): CalendarConfig`（丢坏账号、唯一 id、坐标字段类型校验）
  - `export function calendarVisible(config: CalendarConfig): boolean`（至少 1 个 `enabled` 账号且该账号至少 1 个 `calendars[].selected`）
  - `export function accountSummary(account: CalendarAccount): { id: string; name: string; serverUrl: string; username: string }`（脱敏，无 password）
  - `export function newAccountId(now?: Date): string`
  - `Settings.calendar: CalendarConfig`（`normalizeSettings` 接线；缺省 `DEFAULT_CALENDAR_CONFIG`）

- [ ] **Step 1: 失败测试**：
  - 缺省/空配置 → 默认值；
  - 坏账号（缺 id/serverUrl）被丢弃；重复 id 重新生成；
  - `backfillDays: 10` → 7；
  - 可见性：0 账号 false；1 账号 disabled false；启用但 0 日历 false；启用且 1 选中 true；
  - `accountSummary` 不含 `password`；
  - `normalizeSettings({...})` 带 calendar → 完整 CalendarConfig；带坏 calendar → 默认值。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `config.ts` 与 `settings.ts` 接线**（`DEFAULT_SETTINGS.calendar = DEFAULT_CALENDAR_CONFIG`，`normalizeSettings` 调用 `normalizeCalendarConfig`）。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): config model, normalization and visibility rule"`。

---

### Task 5: 日记「会议」托管区与 callout 读写

**Files:**
- Create: `src/model/calendar/meetings.ts`
- Test: `tests/model/calendar/meetings.test.ts`

**Interfaces:**
- Produces:
  - `export const CALENDAR_SECTION_ATTR = "custom-calendar-section"`
  - `export interface StoredMeeting { blockId: string; docId: string; titleBlockId: string | null; event: MeetingEvent; hasConclusion: boolean; reschedulePending: boolean; actionItems: ActionItem[] }`（`reschedulePending` 读 `custom-calendar-reschedule-pending=1`）
  - `export async function ensureMeetingSection(docId: string): Promise<string>`（文档级 H2，attr=1；没有则在文末 `appendBlock` 并设属性；已有则返回）
  - `export async function listMeetingBlocks(docId: string): Promise<StoredMeeting[]>`（**递归扫描**：`getChildBlocks(docId)` 逐层向下，遇到 `type="callout"` 即读属性判定是否会议块，覆盖用户把 callout 缩进/拖进列表或引用的嵌套场景；按 start 升序）
  - `export async function insertMeeting(docId: string, event: MeetingEvent): Promise<string>`（按 start 找插入点，previousID=前一个会议或 sectionId；创建 callout + 图标 📅 + 全部属性）
  - `export async function updateMeetingMeta(meeting: StoredMeeting, event: MeetingEvent): Promise<boolean>`（只写变化的 `custom-calendar-*` 与标题 p；返回是否写）
  - `export async function setMeetingStatus(blockId: string, status: MeetingStatus): Promise<void>`
  - `export async function readMeetingDetail(blockId: string): Promise<StoredMeeting>`
  - 纯函数（可单测）：`export function meetingAttrs(event: MeetingEvent): Record<string, string | null>`、`export function parseMeetingAttrs(blockId: string, docId: string, attrs: Record<string, string>): MeetingEvent | null`、`export function calloutTitle(event: MeetingEvent): string`（`HH:mm–HH:mm 标题` / `全天 标题`）、`export function insertionPreviousId(existing: StoredMeeting[], event: MeetingEvent, sectionId: string): string`。
- Consumes: Task 1/4 类型；`appendBlock/getChildBlocks/setBlockAttrs/updateBlockMarkdown/deleteBlock/getBlockDOM/updateBlock`。

- [ ] **Step 1: 失败测试（纯函数 + fake transport）**：
  - `meetingAttrs` 全字段映射（attendees JSON、recurrence 空串、rrule 空串）；
  - `parseMeetingAttrs` 坏 JSON attendees → `[]`；缺 uid/account → null；
  - `calloutTitle`：`10:00–11:00 周会`、`全天 团建`、空标题 → `10:00–11:00 ${t("meetingUntitled")}`（规格 §3「无标题会议」）；
  - `insertionPreviousId`：空列表→sectionId；早于全部→sectionId；中间→前一个 blockId；
  - `ensureMeetingSection`：无 section 时 appendBlock 的 markdown 是 `## ${t("calendarSectionTitle")}` 且随后 setBlockAttrs `{custom-calendar-section:"1"}`；已有不重复创建；
  - `insertMeeting`：先 appendBlock `> [!NOTE]\n> <title>`，再 getBlockDOM/updateBlock 设图标 📅，再 setBlockAttrs；断言调用顺序与 attr；
  - `listMeetingBlocks`：递归 `getChildBlocks` 返回**嵌套在列表/引用里的 callout**（fake 内核在深层返回 callout，断言被识别）；按 start 排序；读到 hasConclusion（有非标题、非行动项、非空子块为 true）、reschedulePending 与 actionItems；
  - `updateMeetingMeta`：只 setBlockAttrs 变化的键；标题 p 用 updateBlockMarkdown 只在标题文本变化时调用；**不调用 deleteBlock/appendBlock**（用户子块不动）。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `meetings.ts`**。注意：标题 p 是 callout 第一个 `p` 子块；判断「结论内容」规则：排除第一个 p（标题）、排除带 `custom-calendar-action=1` 或 `custom-todo-meeting` 的块、排除空 markdown。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): daily-note meeting section and callout IO"`。

---

### Task 6: 同步应用（幂等 upsert / 改期移动 / 删除标记 / 上限）

**Files:**
- Create: `src/model/calendar/apply.ts`
- Test: `tests/model/calendar/apply.test.ts`

**Interfaces:**
- Produces:
  - `export interface ApplyDeps { ensureDailyNote(notebook: string, date: DateStr): Promise<string>; findDailyNote(notebook: string, date: DateStr): Promise<string | null>; listMeetingBlocks(docId: string): Promise<StoredMeeting[]>; ensureMeetingSection(docId: string): Promise<string>; insertMeeting(docId: string, event: MeetingEvent): Promise<string>; updateMeetingMeta(meeting: StoredMeeting, event: MeetingEvent): Promise<boolean>; setMeetingStatus(blockId: string, status: MeetingStatus): Promise<void>; relocateMeeting(blockId: string, targetDocId: string): Promise<boolean> }`
  - `export async function applyMeetings(notebook: string, eventsByDate: Map<DateStr, MeetingEvent[]>, options: { autoCreateDailyNote: boolean; dates: DateStr[]; maxPerDay?: number }, deps: ApplyDeps): Promise<{ created: number; updated: number; moved: number; removed: number; skipped: number; pending: PendingMeeting[] }>`
  - `export interface PendingMeeting { blockId: string; date: DateStr; title: string }`
  - `export function groupByDate(events: MeetingEvent[]): Map<DateStr, MeetingEvent[]>`
  - `export async function markDisappeared(meetings: StoredMeeting[], events: MeetingEvent[], exists: (href: string) => Promise<"exists" | "missing" | "unknown">, deps: Pick<ApplyDeps, "setMeetingStatus">): Promise<number>`（仅范围内、本账号已同步的块；`missing`→removed；`exists`/`unknown`（401/5xx/网络）保留原状态）
- Consumes: Task 5 接口；`DateStr`。

- [ ] **Step 1: 失败测试**：
  - 新事件→insertMeeting；已存在同键→updateMeetingMeta；重复调用不新建；
  - 用户手删会议块（范围内事件仍在）→ 下一次 apply 重新 insertMeeting（规格 §3 已知行为）；
  - 事件 date 与块 `custom-calendar-date` 不同→relocateMeeting(target doc)；relocate 返回 false→块保留并写 `custom-calendar-reschedule-pending=1`；
  - **同日改时间**→只 updateMeetingMeta，不调用 relocateMeeting/moveBlock（块不重排，UI 按 start 排序）；
  - `autoCreateDailyNote:false` 且当天无文档→跳过且不创建；
  - 一天 51 场→写 50、`skipped:1`；
  - 消失事件：exists="missing"→setMeetingStatus("removed")；"exists"/"unknown"（401/5xx/网络）→不标记、保留原状态；
  - 待补结论：**只统计 date < today** 且 `hasConclusion:false` 的已结束会议；today 当天已结束未记录的会议**不进** `pending`（会议列仍显示「待补结论」状态）。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `apply.ts`**（纯编排，所有内核调用走 deps 注入，便于测试）。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): idempotent meeting application with relocation and removal"`。

---

### Task 7: 同步编排（按账号隔离、去重、摘要）

**Files:**
- Create: `src/model/calendar/sync.ts`
- Test: `tests/model/calendar/sync.test.ts`

**Interfaces:**
- Produces:
  - `export interface AccountSyncResult { accountId: string; status: "ok" | "unauthorized" | "network" | "server"; events: MeetingEvent[] }`
  - `export interface SyncSummary { perAccount: AccountSyncResult[]; created: number; updated: number; moved: number; removed: number; skipped: number; pending: PendingMeeting[] }`
  - `export function syncWindow(today: DateStr, backfillDays: number): { start: Date; end: Date; dates: DateStr[] }`
  - `export function dedupeAcrossAccounts(events: MeetingEvent[], accountOrder: string[]): MeetingEvent[]`
  - `export interface SyncDeps { listEvents(account: CalendarAccount, calendarHref: string, start: Date, end: Date): Promise<RawOccurrence[]>; listStoredMeetings(dates: DateStr[]): Promise<StoredMeeting[]>; checkEventExists(account: CalendarAccount, href: string): Promise<"exists" | "missing" | "unknown">; apply: typeof applyMeetings }`
  - `export async function syncCalendar(config: CalendarConfig, today: DateStr, deps: SyncDeps): Promise<SyncSummary>`（**模块级 in-flight 互斥**：并发调用复用同一 Promise；账号级 try/catch；每个账号取数后对范围内已存会议调用 `markDisappeared` 做定向删除检测；失败账号的事件不写入；`perAccount` 状态供 UI）
- Consumes: Task 2 `listCalendars` 不需要（配置里已存 href）；Task 3 `expandIcs`；Task 6 `applyMeetings`。

- [ ] **Step 1: 失败测试**：
  - 两个账号，账号 A 401、B 正常→summary.perAccount=[unauthorized, ok]，B 的事件仍写入；
  - 同 UID+recurrence 跨账号→只保留设置靠前账号；
  - 同一事件在范围内展开多次→按日期分组写；
  - `syncWindow`：today=2026-12-11, N=7 → dates 2026-12-04..2026-12-11（含今天），start=2026-12-04 00:00 本地、**end=2026-12-12 00:00 本地（exclusive）**；**today=2026-12-11 14:00 的会议必须落在窗口内**（今天全天覆盖、不预写明天）；
  - 全部账号 disabled / 无选中日历→`perAccount:[]` 且 apply 不被调用；
  - **删除检测接线**：A 账号的已存会议不在本次 REPORT 结果中且 `checkEventExists` 返回 `"missing"` → `setMeetingStatus(removed)`；B 账号不受影响；`"unknown"`（401/5xx/网络）→ 不标记；
  - **单飞**：两次并发 `syncCalendar` 只触发一次 `deps.apply`/`listEvents`，两个调用拿到同一结果。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `sync.ts`**（取数 → 转 MeetingEvent → 去重 → groupByDate → applyMeetings → 汇总）。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): sync orchestration with per-account isolation"`。

---

### Task 8: 调度器与触发器

**Files:**
- Create: `src/model/calendar/scheduler.ts`
- Test: `tests/model/calendar/scheduler.test.ts`
- Modify: `src/index.ts`, `src/ui/KanbanTab.svelte`

**Interfaces:**
- Produces:
  - `export interface SchedulerDeps { now(): Date; setInterval(fn: () => void, ms: number): number; clearInterval(id: number): void; sync(reason: "open" | "interval" | "manual"): Promise<void> }`
  - `export function createCalendarScheduler(config: () => CalendarConfig, deps: SchedulerDeps): { start(): void; stop(): void; boardOpened(): void; syncNow(): Promise<void>; isRunning(): boolean }`
  - 行为：`calendarVisible(config())===false` → start 不注册定时器、boardOpened/syncNow 不调用 sync；`autoSyncOnOpen` 且 visible → boardOpened 调 sync("open")；`syncInterval==="30min"` → 每 30 分钟 sync("interval")；`"open"`/`"manual"` 不注册间隔。
- Consumes: Task 4 `calendarVisible`；`settingsStore`。

- [ ] **Step 1: 失败测试（fake timers/deps）**：不可见时零调用；visible+30min 时启动注册 30*60*1000 并触发；open-only 不注册；manual 不注册；stop 清定时器；配置变化后 `start()` 幂等。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `scheduler.ts`**；在 `index.ts` 的 `onload` 末尾创建并用 settings 驱动（`settingsStore.subscribe` 变化时重配）；`KanbanTab` 的 `onMount` 调 `calendarScheduler.boardOpened()`；看板按钮「立即同步」调 `syncNow()`。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): scheduler for board open and 30-minute sync"`。

---

### Task 9: 看板会议列（可见性、卡片、同步条、横幅、统计分离）

**Files:**
- Create: `src/ui/MeetingColumn.svelte`, `src/stores/calendarStore.ts`
- Modify: `src/ui/KanbanBoard.svelte`, `src/ui/KanbanTab.svelte`
- Test: `tests/ui/MeetingColumn.test.ts`, `tests/ui/KanbanBoard.test.ts`（追加）

**Interfaces:**
- Produces:
  - `calendarStore`：`export interface CalendarViewState { visible: boolean; meetings: StoredMeeting[]; pendingCount: number; syncing: boolean; failedAccountIds: string[]; lastSyncAt: string }`；`export const calendarStore: Writable<CalendarViewState>`；`export function meetingCardStatus(meeting: StoredMeeting, now: Date): "upcoming" | "ongoing" | "pending" | "recorded" | "cancelled"`（`event.status="cancelled"` 或 `"removed"` 均返回 `"cancelled"`，UI 样式相同）；`export function meetingStatusKey(meeting: StoredMeeting, now: Date): "meetingUpcoming" | "meetingOngoing" | "meetingPending" | "meetingRecorded" | "meetingCancelled" | "meetingRemoved"`（详情/卡片文案：removed → `meetingRemoved`「已从日历移除」）；`export async function loadTodayMeetings(notebook: string, today: DateStr): Promise<StoredMeeting[]>`（findDailyNote→listMeetingBlocks，无文档返回 []）；`export function applySyncToStore(summary: SyncSummary, todayMeetings: StoredMeeting[], config: CalendarConfig): void`（写 visible/pendingCount/failedAccountIds/lastSyncAt，sync 完成后调用）
  - `MeetingColumn.svelte` props：`{ visible, meetings, pendingCount, syncing, failedAccountIds, onOpenMeeting(blockId: string), onSyncNow(): void, onFixAccounts(): void }`
  - `KanbanBoard.svelte` 新增 props：`meetings, calendarVisible, calendarPendingCount, calendarSyncing, calendarFailedAccountIds, onOpenMeeting, onSyncNow, onFixAccounts`；渲染顺序：会议列（若 visible）→ 四列任务；统计区显示「会议 N · 待补结论 M」，不并入任务数/完成率；顶部横幅（pendingCount>0）点击最早一场；搜索同时过滤会议标题/地点（任务筛选不变）。
- Consumes: Task 5/7 类型；现有 `searchable` 过滤逻辑。

- [ ] **Step 1: 失败测试**：
  - `calendarVisible=false` → 不渲染 `data-testid="meeting-column"`、不渲染同步条；
  - visible=true → 会议列在最左（比较列容器顺序）、卡片按 start 升序、已取消置灰+删除线 class、失败账号卡片带「上次同步」标记；
  - `meetingCardStatus` 5 种状态（固定 now）；`status=removed` → 卡片与「已取消」同样式、文案「已从日历移除」；`reschedulePending` → 卡片显示「已改期」徽标；今天已结束未记录 → 卡片「待补结论」，但**不进**横幅计数（横幅只统计过去日期）；
  - 统计文案不含会议数；横幅存在时显示数量并点击最早会议；
  - 搜索「周会」只留对应会议卡；切换范围/优先级筛选不影响会议列。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 store + MeetingColumn + 看板接线**（保持现有列 DOM/测试 id 不变）。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): meeting column with visibility, sync bar and pending banner"`。

---

### Task 10: 会议详情抽屉（只读元数据、结论保存、行动项）

**Files:**
- Create: `src/ui/MeetingDetail.svelte`
- Modify: `src/ui/KanbanTab.svelte`（挂载抽屉）、`src/ui/KanbanBoard.svelte`（回调）
- Test: `tests/ui/MeetingDetail.test.ts`

**Interfaces:**
- Produces:
  - `MeetingDetail.svelte` props：`{ open: boolean; meeting: StoredMeeting | null; now: Date; onClose(): void; onSaveConclusion(blockId: string, markdown: string): Promise<void>; onAddAction(blockId: string, text: string): Promise<void>; onConvertAction(blockId: string, itemId: string): Promise<void>; onOpenSource(blockId: string): void }`
  - `src/model/calendar/actionItems.ts`（本任务先实现读取/新增；转任务在 Task 11）：`export async function listActionItems(calloutId: string): Promise<ActionItem[]>`（普通行动项 `custom-calendar-action=1` + 已转任务项 `custom-todo-meeting=<calloutId>`，后者 `taskId` 非空、`done` 读 checkbox）；`export async function addActionItem(calloutId: string, text: string): Promise<string>`
  - `src/model/calendar/meetings.ts` 追加：`export async function saveConclusion(calloutId: string, markdown: string): Promise<void>`（**结论区 = 除标题 p、行动项、任务外的所有子块**；删除结论区块后按 markdown 重建，插在标题 p 之后、行动项之前；空字符串只删不建；新块带 `custom-calendar-conclusion=1` 仅作内部标记）。
- Consumes: Task 5 读取；Task 11 转任务回调。

- [ ] **Step 1: 失败测试**：
  - 未开始会议：结论区禁用并显示提示；进行中/已结束可编辑；
  - 保存结论：调用 `saveConclusion`，**整体替换结论区**（fake 断言只删除结论区块、标题/行动项/任务块 ID 不变；append 的新块带 `custom-calendar-conclusion=1` 内部标记）；
  - **抽屉预填包含文档手写内容**（未标记块也是结论区）；保存后手写内容只出现一份（不重复）、标题/行动项/任务完好；
  - `saveConclusion("")` 删除旧块且不新增；
  - `status=removed` 时详情显示「已从日历移除」；`reschedulePending` 时详情显示「已改期」提示；
  - 行动项列表：普通行动项显示「转为任务」；已转任务显示任务标题+勾选；
  - 点击「转为任务」调用 `onConvertAction(blockId,itemId)` 且不直接改状态；
  - 元数据只读（无 input 编辑元数据）、参与人可展开。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `actionItems.ts`（读取/新增）与 `saveConclusion`，再写 `MeetingDetail.svelte`**。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): meeting detail drawer with conclusions and action items"`。

---

### Task 11: 行动项转任务 + 任务回链

**Files:**
- Modify: `src/model/calendar/actionItems.ts`, `src/model/tasks.ts`, `src/ui/TaskDetail.svelte`, `src/ui/MeetingDetail.svelte`
- Test: `tests/model/calendar/actionItems.test.ts`, `tests/model/taskLoader.test.ts`（追加）, `tests/ui/TaskDetail.test.ts`（追加）

**Interfaces:**
- Produces:
  - `export async function convertActionItem(calloutId: string, itemId: string, meetingDate: DateStr, priority: Priority): Promise<string>`：读 item markdown 首行标题 → `updateBlock(itemId, dataType:"markdown", data:"- [ ] <escaped title>")` → `setBlockAttrs`：`custom-todo=1`、**`custom-todo-start=meetingDate`（会议日期，不是转换当天）**、`custom-todo-status=todo`、`custom-todo-priority`、`custom-todo-progress=0`、`custom-todo-created`、`custom-todo-meeting=calloutId`、**`custom-calendar-action: null`（清除普通行动项标记，避免详情重复列出）**；返回 taskId（=itemId）。
  - `Task.meetingId?: string`；`loadTasks` 读取 `custom-todo-meeting`（现有查询已 `LIKE 'custom-todo%'`）。
  - `TaskDetail`：当 `task.meetingId` 存在时显示 `来自会议：<标题>（<日期>）` 链接；标题/日期由 `getMeetingSummary(calloutId)` 提供（新函数：`export async function getMeetingSummary(blockId: string): Promise<{ title: string; date: DateStr } | null>`）。
- Consumes: Task 5 callout 读取；现有 `escapeBlockMarkdown`、`parseTaskTitle`。

- [ ] **Step 1: 失败测试**：
  - `convertActionItem`：fake transport 断言 updateBlock(markdown `- [ ] 标题`) → setBlockAttrs 全套（含 meeting 回链、**start=会议日期**、`custom-calendar-action: null`、priority）；
  - 已转任务的行动项再次转换 → 抛错（已有 `custom-todo`）；转换后 `listActionItems` 只返回一条（已转任务形态，不重复）；
  - **不变量回归**：转换后重新 `loadTasks`，`task.start` 仍 = 会议日期（`custom-todo-start` 与所在日记日期一致，不被加载器改写）；
  - `loadTasks`：带 `custom-todo-meeting` 的行 → `Task.meetingId`；不带 → undefined；
  - TaskDetail：meetingId 存在时渲染「来自会议」链接并触发回调；无则不渲染；
  - 转为任务后任务出现在看板 todo 列（用 taskStore 现有刷新链路；UI 测试断言 refreshTasks 被调用）。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现转换、加载与 UI 回链**。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): convert action items to tasks with meeting backlink"`。

---

### Task 12: 设置面板（账号/日历/选项）

**Files:**
- Create: `src/ui/calendarSettings.ts`
- Modify: `src/index.ts`
- Test: `tests/ui/calendarSettings.test.ts`

**Interfaces:**
- Produces:
  - `export interface CalendarSettingsHandlers { testConnection(input: { serverUrl: string; username: string; password: string }): Promise<{ ok: boolean; kind?: string }>; listCalendars(input): Promise<CalendarChoice[]>; onSyncNow(accountId: string): void }`
  - `export function buildCalendarSettings(draft: Settings, handlers: CalendarSettingsHandlers): HTMLElement`（账号行：名称/地址/账号/密码（type=password）、启用开关、测试连接、日历勾选、删除、立即同步；选项：自动同步、频率、补记范围、全天、自动建日记；密码输入不回显已保存值，留空表示不修改；明文存储风险提示文案）
  - `export function validateAccountInput(input: { name: string; serverUrl: string; username: string }): string | null`（返回 i18n key 或 null）；`export function validateServerUrl(url: string): string | null`（必须 `https://`；仅 `localhost`/`127.0.0.1`/`[::1]` 允许 `http://`；否则返回 `settingsCalendarHttpsRequired`）
- Consumes: Task 2 `listCalendars`；Task 4 类型；`Setting` 面板的 `draft` 模式（`index.ts` 确认时 `normalizeSettings(draft)` 落盘）。

- [ ] **Step 1: 失败测试**：校验（空名称/空地址/非 http(s)；https 必填，http 仅 localhost/127.0.0.1/[::1] 放行，远程 http 返回 `settingsCalendarHttpsRequired`）；可见性开关与 draft 同步；密码字段 type=password 且 value 为空；删除账号后 calendars 一并移除；勾选日历写回 `selected`。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现 `calendarSettings.ts` 并在 `index.ts` 的 `setupSettingsPanel` 加一个 `setting.addItem({title: t("settingsCalendarGroup"), createActionElement: () => buildCalendarSettings(draft, handlers)})`；确认回调沿用现有保存逻辑。
- [ ] **Step 4: 跑测试并提交**：`git commit -m "feat(calendar): account and option settings UI"`。

---

### Task 13: i18n、隔离校验与整体验证

**Files:**
- Modify: `i18n/zh_CN.json`, `i18n/en_US.json`, `src/index.scss`（如需要）
- Test: `tests/i18n.test.ts`（自动覆盖 key 一致）、`tests/model/export.test.ts`（追加隔离用例）、`tests/ui/KanbanTab.test.ts`（集成）

**Steps:**
- [ ] **Step 1: 补齐全部新 key（中英一致）**：`settingsCalendarGroup`、`settingsCalendarAccounts`、`calendarSectionTitle`、`meetingColumnTitle`、`meetingEmpty`、`meetingUntitled`、`meetingPending`、`meetingRecorded`、`meetingUpcoming`、`meetingOngoing`、`meetingCancelled`、`meetingRemoved`、`meetingSyncNormal`、`meetingSyncFailed`、`meetingSyncLastData`、`meetingPendingBanner`、`meetingConclusionPlaceholder`、`meetingSaveConclusion`、`meetingAddAction`、`meetingConvertAction`、`meetingConverted`、`meetingFromSource`、`settingsCalendarAutoSync`、`settingsCalendarInterval`、`settingsCalendarBackfill`、`settingsIncludeAllDay`、`settingsAutoCreateDailyNote`、`settingsCalendarCredentialWarning`、`meetingMetadataReadonly`、`meetingNotStartedHint`、`meetingLocation`、`meetingAttendees`、`meetingSource`、`meetingRecurring` 等（以实际用到的为准）。
- [ ] **Step 2: 写隔离测试**：构造含会议 callout（`custom-calendar-*`）与任务的文档，`loadTasks`/导出只含任务、导出 zip/md 不含会议属性（**规格 §8 #15**）；`accountSummary` 与错误消息不含 password（Task 4/1 已测，这里补导出断言）。v1.5.0 导出不含会议已定；月度笔记整篇嵌入包含会议；会议导出列下版候选。
- [ ] **Step 3: 全量门禁**：`pnpm test`（预期 ≥ 现有 863 + 新增）、`pnpm check` 0/0、`pnpm build` 通过。
- [ ] **Step 4: 真机自测（本机思源）**：装开发包 → 设置添加 mock 账号不可行（需真实服务），至少验证「未配置时无会议列、无网络请求、任务四列不变」；用本地 mock CalDAV（`tmp/caldav-research/mock_caldav.py` 或测试夹具）走通一次真实内核 E2E（可临时把 serverUrl 指向本机 mock，测试后清空账号）。
- [ ] **Step 5: 提交**：`git commit -m "feat(calendar): i18n, isolation checks and integration verification"`。交 Prd 真机走查（附走查清单）。

---

## Self-Review 记录（写完计划后自查）

- 规格 §2.1 数据模型 → Task 5；§2.2 同步 → Task 1/2/3/6/7；§2.3 看板 → Task 9；§2.4 详情 → Task 10；§2.5 行动项 → Task 10/11；§2.6 设置 → Task 4/12；§2.7 状态/失败 → Task 7/9；§3 边界表 → Task 3/6/7/10；§8 验收 1-14 → Task 4/8/9（可见性）、Task 7/9（同步）、Task 6（幂等/移动）、Task 10（详情）、Task 11（行动项）、Task 7（失败隔离）、Task 3（循环）、Task 6（取消/删除）、Task 12（设置）、Task 13（卸载可读/i18n/凭据）。
- 类型一致性：`MeetingEvent` 在 Task 1/3/5/6/7 使用同一字段名；`StoredMeeting` 在 Task 5 定义、Task 6/9/10/11 使用；`CalendarChoice.href` 为绝对 URL。
- 已知待实现期验证：ical.js 打包（Task 3 降级方案已写）；`updateBlock` DOM 更新在真实文档上的图标保留（spike 已验）；跨文档移动失败降级（Task 6 写属性 + 保留原块）。
- Cindy 评审补点落位：递归扫描（Task 5，弃 attributes SQL）；删除检测接线（Task 7）；`reschedulePending` UI（Task 5/9/10）；removed 详情文案（Task 9/10）；导出不含会议（规格 §8 #15，Task 13）；同步单飞（Task 7）；HTTPS 校验（Task 12）；同日排序以 UI 为准（Task 6）；结论区整体替换（规格 v3 #13，Task 10）。
