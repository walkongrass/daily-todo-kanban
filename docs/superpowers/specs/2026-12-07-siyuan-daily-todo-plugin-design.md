# 思源日记任务看板插件设计

- 日期：2026-12-07
- 状态：已确认；2026-12-07 按 Task 1 内核探测结果修订（标题编辑路径、marker 大小写、SQL 索引延迟、日记创建幂等性）
- 工作名：`siyuan-plugin-daily-todo`（暂定，最终名称待定）
- 目标用户：在思源笔记里用 daily note 记录工作、希望统一管理任务但不想再维护一套独立任务库的用户

## 1. 意图

用户在思源里以 daily note 为工作台。待办散落在各天的日记里，目前没有一个统一视图；同时希望任务数据仍然"长"在日记文档里（可搜索、可导出、可引用），而不是搬进插件私有数据库或单独的任务库。

本插件给这些任务加一层轻量元数据（开始/结束日期、状态、优先级）和一个统一看板，并把跨天任务按日期"投影"回每一天的日记视图里。

## 2. 目标

- G1 提供全屏看板，汇总**配置的日记笔记本**内所有"受管任务"，按状态分列、可拖拽改状态。
- G2 任务以思源原生任务列表项（复选框列表项）的形式存放在 **开始日期对应的 daily note** 里；没有开始日期时归创建当天。任务必须位于配置的日记笔记本内的日记文档中（v1 单笔记本）。
- G3 每条任务有开始日期、可选结束日期、四种状态（未开始 / 进行中 / 已完成 / 已取消）、三级优先级（P0/P1/P2）。
- G4 在任务完成或取消之前，可以不断追加带时间戳的进展明细；明细以子块形式留在文档里。
- G5 跨天任务（开始早于某天、结束不早于该天）在覆盖范围内的每一天的日记里都能被看到；默认不向文档写入任何额外块（方案 A）。
- G6 修改开始日期时，任务块从旧日期的日记移动到新日期的日记，块 ID 不变，引用不断；手动把块拖到另一天的日记里，效果等同于改开始日期（以所在日记为准）。
- G7 文档内与看板内的修改双向生效：在日记里勾选/取消勾选复选框会反映到看板状态，在看板里改状态会同步复选框标记。
- G8 设置、国际化（zh-CN / en-US）、可打包上架集市。

## 3. 非目标（v1 不做）

- 重复任务（recurring）、提醒/通知、番茄钟、习惯打卡。
- 子任务层级、任务依赖、项目/标签体系。
- 精确到分钟的开始/结束时间（v1 只到"天"）。
- 与外部服务（Todoist、CalDAV、Microsoft To Do 等）同步。
- 手机端专用 UI（plugin.json 可先声明桌面端；移动端后续再适配）。
- 物理嵌入块 / 把跨日任务"固化"进目标日记文档（方案 B，作为未来可选项）。
- 自动接管日记里所有复选框（默认关闭，见第 12 节）。
- 为未来日期自动应用"日记模板"中的复杂内容（见 8.5 限制）。

## 4. 反目标（即使能工作也算失败）

- 任务数据以插件私有存储为唯一真源，文档里只剩引用或影子块。
- 默认把用户所有清单类复选框都当成任务，造成误伤。
- 改期通过"复制 + 删除"导致块 ID 变化、块引用失效（允许的降级方案见 8.4，且必须先尝试保留 ID 的移动）。
- 跨日任务在每个日期的文档里写重复的正文块，造成编辑冲突和数据碎片。
- 插件停用后文档里的任务变成不可读的私有格式——任务必须始终是可读的原生块。

## 5. 已确认的关键决策

| 决策点 | 结论 |
|---|---|
| 任务存放位置 | 开始日期对应的 daily note；改期则移动块 |
| 跨日呈现 | 方案 A：日记内虚拟任务条，不写入文档 |
| 看板形态 | 独立全屏标签页（Plugin.addTab） |
| 任务块形态 | 原生任务列表项（`- [ ]`，块类型 `i`） |
| 元数据 | 块自定义属性 `custom-todo-*` |
| 进展明细 | 任务下的段落子块，带 `custom-todo-log=1` 标记 |
| 任务描述 | 任务下带 `custom-todo-desc=1` 的段落子块；可多行，文档原生可读 |
| 进度 | 手动百分比 0–100 + 状态联动：`done` 固定 100，切到 `todo` 重置 0 |
| 提前执行 | 未到开始日期就拖到 `doing`/`done`：开始日期改为今天并移入今天日记；`done` 的结束日期改为今天（实际完成日） |
| 日期粒度 | 天（YYYY-MM-DD），本地时区 |
| 任务范围 | v1 只管理配置的日记笔记本内的任务；不支持跨笔记本 |
| 开始日期真源 | 任务所在日记的日期；`custom-todo-start` 是同步投影 |
| 今天缺日记 | 优先内核 `createDailyNote`（应用日记模板）；非今天走路径模板 + `createDocWithMd` |
| 解除管理 | 支持 detach（`custom-todo="0"`，保留块）；自动接管永不覆盖已有属性 |
| 文档内新建任务 | 默认不自动接管；提供"转为任务"命令 + 可选自动接管开关 |
| 技术栈 | Vite + Svelte 5（社区样板），`minAppVersion` 3.8.3 |

## 6. 方案比较（回顾）

### 方案 A：虚拟跨日任务条（已选）

任务只存在于开始日期的日记里；打开某天日记时，插件在标题与正文之间渲染一条"跨日任务"UI，列出开始更早、覆盖当天的任务。

- 优点：文档干净；数据源唯一；改期/状态无需维护影子块；交互可以做得比嵌入块更丰富。
- 缺点：跨日视图依赖插件；导出单篇日记时看不到跨日任务；DOM 注入需要跟随思源前端结构。

### 方案 B：向日记写入嵌入块（未选）

插件自动把跨日任务以 `{{块ID}}` 嵌入块写进覆盖范围内的每一天，并用自定义属性标记这些由插件维护的块。

- 优点：任务真的出现在文档里，导出/打印/未装插件也能看到。
- 缺点：污染日记；嵌入块不可直接编辑；改期、删除、用户手改影子块都有大量边缘情况。
- 结论：v1 不做；未来可作为"把某天固化为嵌入块"的可选功能。

### 方案 C：集中任务库（排除）

任务存插件数据或单个数据库，日记只放引用。与"底层分散在 daily note"的核心诉求相悖，排除。

## 7. 数据模型

### 7.1 任务块

- 任务是一个**原生任务列表项**块：Lute 类型 `NodeListItem`，SQL `blocks.type = 'i'`，带 task list marker（复选框）。
- 插件在文档里创建任务时使用 markdown `- [ ] <标题>`，标题行首块级标记先转义。思源会在文档下生成一个列表块（`l`）包住列表项（`i`）；**任务的权威块 ID 是列表项 `i` 的 ID**，列表块只是容器。
- 任务块可以是任意层的列表项（用户手动写、或插件接管），不要求是文档直接子块。插件创建的任务默认追加到日记文档根部，每个任务通常有独立的单项目列表容器。
- 任务必须位于配置笔记本内的日记文档中；块所在日记的日期就是任务的开始日期（见 7.2）。任务若被移出日记文档或该笔记本，将不再被加载（不会自动搬回或改写）。

### 7.2 任务属性

所有属性写在任务块的自定义属性（IAL）上，通过 `/api/attr/setBlockAttrs` 或 `batchSetBlockAttrs` 写入：

| 属性名 | 必填 | 取值 | 说明 |
|---|---|---|---|
| `custom-todo` | 是 | `"1"` \| `"0"` | `"1"` = 受管任务 + 数据版本；`"0"` = 已解除管理（保留块）。只有 `"1"` 会被加载 |
| `custom-todo-start` | 是 | `YYYY-MM-DD` | 开始日期；决定任务所在日记 |
| `custom-todo-end` | 否 | `YYYY-MM-DD` | 结束日期；缺省/空 = 只覆盖开始当天 |
| `custom-todo-status` | 是 | `todo` \| `doing` \| `done` \| `cancelled` | 默认 `todo` |
| `custom-todo-priority` | 是 | `"0"` \| `"1"` \| `"2"` | 0=P0 高，1=P1 中，2=P2 低；默认 `2` |
| `custom-todo-progress` | 否 | `"0"`–`"100"` 的整数 | 完成百分比；缺失视为 `0`；`done` 固定 `100` |
| `custom-todo-created` | 否 | `YYYY-MM-DD HH:mm` | 接管/创建时间，用于排序兜底 |

任务标题取 `blocks.markdown` 第一行去掉列表标记和复选框后的文本，并还原行首块级标记的转义（`parseTaskTitle`）。不要用 `blocks.content`：它带前导空格，且会把子块文本无分隔符地拼接进去（Task 1 spike 实测）。

任务描述不是任务块属性，而是任务下带 `custom-todo-desc="1"` 的段落子块；多行文本保存在同一段落块内（内核 `getChildBlocks` 的 `markdown` 保留换行）。见 7.4.1。

`custom-todo-start` 是任务所在日记日期的同步投影：加载时以日记日期为准，若属性不同则回写（用户手动把块拖到另一天日记时，效果等同改开始日期）。

### 7.3 状态与复选框映射

- 原生复选框 marker：API 入参未勾选为 `" "`、勾选为 `"x"`（通过 `/api/block/updateTaskListItemMarker` 写入，`marker` 必须是单字符）。但内核落库/渲染时勾选会变成大写 `[X]`，因此从 `blocks.markdown` 检测时必须大小写不敏感。
- 四态与 marker 的投影关系：
  - `done` ⇔ marker `x`
  - `todo` / `doing` / `cancelled` ⇒ marker `" "`
- 状态属性是四态的真源，marker 是它在文档里的投影。加载/刷新任务时做一次对账：
  - marker 为 `x` 且 status ≠ `done` → status 改为 `done`（即用户在文档里勾选了）。
  - marker 为 `" "` 且 status = `done` → status 改为 `todo`（用户取消了勾选）。
  - `cancelled` 只由看板/详情设置；用户在文档里勾选一个已取消任务会把它变成 `done`。
- 看板拖拽 → 先改属性，再调用 marker API；文档勾选 → 内核事务广播 → 防抖后刷新任务并回写属性。
- 进度与状态联动：
  - 切到 `done` → `custom-todo-progress = "100"`（固定，详情里的进度控件禁用）。
  - 切到 `todo` → `custom-todo-progress = "0"`（"退回未开始重置 0"）。
  - 切到 `doing` / `cancelled` → 保留当前进度，之后可手动改 0–100。
  - 文档勾选对账：marker `x` 且 status ≠ done → status=done、progress=100；marker 空且 status=done → status=todo、progress=0。其它状态下已有手动进度不被加载器重置。
  - 看板卡片、详情显示进度条；跨日条显示百分比文本。
- 状态与日期联动（拖拽/详情改状态时，`today = 本地当天`；文档里直接勾选不触发日期修改）：
  - 改到 `done`：结束日期改为 `today`（实际完成日，覆盖原计划结束日期）；若开始日期晚于 `today`，先把开始日期改为 `today` 并移动到今天日记，再写 status/marker/progress。
  - 改到 `doing`：仅当开始日期晚于 `today` 时，把开始日期改为 `today` 并移动到今天日记；此时若原结束日期早于 `today`，则把结束日期也改为 `today`。开始日期不晚于 `today` 的 `doing` 不改任何日期（已过期的结束日期保留，用户可手动修改）。
  - 改到 `todo` / `cancelled`：不改日期。
  - 状态变更可能触发移动/重建并改变任务块 ID，调用方必须移除旧 ID、重指详情选中项。

### 7.4 进展明细块

- 每条进展是任务块下的一个**段落子块**，内容形如 `2026-12-07 14:30 · 完成接口联调`。
- 该段落带 `custom-todo-log = "1"` 属性，用于和普通子块区分。
- 创建方式：`/api/block/appendBlock`，`parentID = 任务块 ID`，`dataType = "markdown"`，`data = "<时间戳> · <文本>"`；返回的 transaction 里读新块 ID，再 `setBlockAttrs` 打标记。
- 排序按块 `created` 升序；详情抽屉按时间线展示。
- 状态为 `done` / `cancelled` 时，详情里禁用"添加进展"输入；已有进展保留可读。状态改回 `todo` / `doing` 后恢复可编辑。
- 进展文本视为单行 markdown（用户可加粗等），禁止换行；插件做单行化处理。

### 7.4.1 任务描述块

- 描述是任务块下可选的**一个段落子块**，带 `custom-todo-desc = "1"` 属性，直接位于任务列表项下；在日记文档中原生可读。
- 允许换行：`appendBlock`/`updateBlock` 的 markdown 中单个换行保留在同一段落块内（2026-12-07 内核实测 `getChildBlocks` 的 `markdown` 为 `line one\nline two`，仍是一个 `p` 块）。
- 描述按纯文本规范化：CRLF→LF、去首尾空白、去掉每行行尾空白、删除空行后以 `\n` 连接（连续空行折叠）。内核实测空行会把 markdown 拆成多个段落、行首 `- ` 会生成列表块、行首 `1. ` 会生成有序列表块；因此写入前对行首块级 Markdown 标记做**反斜杠转义**（`- `→`\- `，`1.`→`1\.`，有序标记转义数字后的 `.`/`)`，其余标记转义首字符），保证描述始终是一个 `p` 块。2026-12-08 内核（3.8.12）实测：转义行保持 `type='p'`，`blocks.markdown` 保留反斜杠，`updateBlock` 保持同一段落块 ID。
- 读取：任务加载器用一条带显式 `LIMIT` 的 SQL 把带 `custom-todo-desc=1` 的子段落按 `parent_id` 映射到任务；读回的 `markdown` 先按行还原转义（仅当反斜杠后的内容确实是块级标记时剥离），UI 只展示用户原文；SQL 索引延迟期间看板用乐观值，约 3.5s 后对账。
- 新建：`appendBlock(任务ID, 转义后的描述)` → 对返回的段落 ID `setBlockAttrs({ "custom-todo-desc": "1" })`。
- 编辑：`updateBlock(段落ID, 转义后的描述)` 后**必须重新写 `custom-todo-desc=1`**：内核实测 `updateBlock` 会清空该段落的块属性。若更新后属性写入失败，报错并保留可读文本（下次加载器扫描不到该描述，需重试保存）。
- 清空描述：删除该描述段落块。
- 删除任务时描述随任务级联删除；移动任务时描述随列表/列表项移动；重建降级路径必须像进展日志一样用即时 API 枚举并迁移描述子块，任一标记子块迁移失败或残留则不删除旧任务。
- 卡片显示描述摘要（最多两行）；详情抽屉提供多行编辑框；新建任务弹窗可选填描述。

### 7.5 受管任务的识别与校验

- 范围：只管理 `dailyNoteNotebook` 配置的笔记本内的任务；v1 不做跨笔记本。
- 任务的"家"必须是日记文档：块的 `root_id` 所在文档需要带 `custom-dailynote-YYYYMMDD` 属性；否则不视为受管任务（不加载、不修改）。
- `custom-todo-start` 是所在日记日期的投影（见 7.2）。

```sql
-- 候选任务 ID（再按 box 过滤；必须显式 LIMIT）
SELECT a.block_id FROM attributes a
JOIN blocks b ON b.id = a.block_id
WHERE a.name = 'custom-todo' AND a.value = '1' AND a.box = '<dailyNoteNotebook>'
LIMIT 1000000;
```

**SQL 行数上限（Task 18 最终评审发现）**：思源 `/api/query/sql` 会给所有没有 `LIMIT` 的 SELECT 自动追加 `LIMIT = 设置里的搜索条数上限`（默认 64）。插件所有无界 SELECT（任务 ID、blocks、attrs、日志计数、loadLogs、unmanaged 查询）必须显式写 `LIMIT 1000000`（或分页合并），否则十几个任务后查询会被静默截断，属性缺失会被当成损坏并"修复"，导致状态/优先级被重置或任务消失。

任务加载分步（避免复杂 SQL join 的兼容性风险）：

1. 取候选任务 ID 列表（上句）。
2. `SELECT id, content, markdown, type, parent_id, root_id, box, path, created, updated FROM blocks WHERE id IN (...)`。
3. 校验块是 `type='i'` 且 markdown 带 task marker；不满足的跳过并 `console.warn`，不修改块（不调用 marker API）。
4. 查 `root_id` 文档的 `custom-dailynote-*` 属性；查不到则跳过（不是日记里的任务）。
5. `SELECT block_id, name, value FROM attributes WHERE block_id IN (...) AND name LIKE 'custom-todo%'`，在 JS 里组装属性 map；缺失/非法值按以下规则修复（批量回写）：
   - start 缺失/非法 → 用所在日记日期；
   - end 非法 → 清空；
   - status 缺失/非法 → 由 marker 推导（x→done，否则 todo）；
   - priority 缺失/非法 → `"2"`；
   - progress 缺失/非法 → `0`（仅当属性存在但非法时回写 `"0"`）；
   - status=done → 强制 progress=`"100"` 并回写（文档勾选对账同样置 100）；
   - marker 取消勾选使 done→todo 时，progress 置 `"0"` 并回写。
6. 对账 start 投影与 marker/status（7.3），必要时批量回写属性。
7. 进展计数：查 `custom-todo-log` 的块及其 `parent_id`，按任务聚合。
8. 描述：`SELECT b.parent_id AS task_id, b.markdown FROM blocks b WHERE b.parent_id IN (...) AND b.id IN (SELECT block_id FROM attributes WHERE name='custom-todo-desc' AND value='1') LIMIT 1000000`，按任务聚合；多段落用换行拼接。

标识符列表规模按个人工作空间估计在几百到几千，分步查询 + 内存组装足够；如遇 SQLite 变量上限，按 500 个一批。

### 7.6 日记文档识别

- 思源给自己的日记文档设置属性 `custom-dailynote-YYYYMMDD = YYYYMMDD`（内核 `CreateDailyNote` 的行为）。
- 打开编辑器时优先从 `protyle.background.ial` 里解析 `custom-dailynote-(\d{8})`；解析不到时用 doc ID 查 `/api/attr/getBlockAttrs` 兜底。
- 不是日记文档 → 不注入跨日任务条。
- 查某天是否已有日记：按属性名 `custom-dailynote-<YYYYMMDD>` + 笔记本过滤查 `attributes` 表。

## 8. 每日笔记与任务移动

### 8.1 读取笔记本配置

- 设置里保存 `dailyNoteNotebook`（笔记本 ID）。
- 首次运行自动探测：`/api/notebook/lsNotebooks` 列出笔记本，逐个 `/api/notebook/getNotebookConf`，若只有一个笔记本的 `conf.dailyNoteSavePath` 非空，自动选中它；否则在看板顶部提示去设置里选择。
- 笔记本未配置日记路径（`dailyNoteSavePath` 为空）时，不允许创建未来日记，提示："请先在思源笔记本设置中配置日记存放路径"。

### 8.2 确保某天日记存在

给定日期 `D`（YYYY-MM-DD）：

1. 在配置的笔记本内查属性 `custom-dailynote-YYYYMMDD`，命中则取该 doc ID。
2. 若 `D` 是今天：调用 `/api/filetree/createDailyNote`（`notebook = dailyNoteNotebook`）。内核会查找/创建今天的日记、应用日记模板并自动设置 `custom-dailynote-YYYYMMDD`；取返回的 doc ID。失败时直接报错（通常是日记路径未配置），**不静默创建空白文档**。
3. 若 `D` 不是今天：读取该笔记本 `conf.dailyNoteSavePath`，用目标日期渲染路径模板（8.3），得到 hPath；调 `/api/filetree/createDocWithMd`（`{ notebook, path: hPath, markdown: "" }`）；调 `/api/attr/setBlockAttrs` 设置 `custom-dailynote-YYYYMMDD = YYYYMMDD`；返回 doc ID。
4. 重复保护：先按属性查；今天的 `createDailyNote` 按 hPath 查找已存在文档；非今天先 `getIDsByHPath` 查重，为空才 `createDocWithMd`。`createDocWithMd` **不幂等**（同 hpath 会建出第二份文档），必须由插件显式查重。
5. `createDailyNote` 复用已有同 hpath 文档时**不会补写** `custom-dailynote-*`；插件在调用后始终再 `setBlockAttrs` 一次（幂等）。
6. 按 hpath 直接 SQL 查日记文档必须加 `type='d'`：子块会继承文档的 `hpath`，不过滤会把子块当成文档。

内核没有独立的"日记笔记本"概念，日记配置挂在每个笔记本自己的 `DailyNoteSavePath` 上；本插件始终传入配置的 `dailyNoteNotebook`，因此不会和内核的"今天"入口冲突。

### 8.3 日记路径模板渲染

思源默认模板：

```
/daily note/{{now | date "2006/01"}}/{{now | date "2006-01-02"}}
```

v1 支持的子集：

- `{{now | date "GO_LAYOUT"}}`，可出现在任意位置、可多次出现；表达式两侧可有普通文本。
- Go layout 按常用 token 映射为日期格式：`2006`→年，`01`→月，`02`→日，`15`→时，`04`→分，`05`→秒，`Mon`/`Monday`/`Jan`/`January`/`06` 等常用项。实现时按最长 token 优先替换，避免 `1`/`2` 被误替换。
- 不支持其他 Sprig 函数（`date_modify`、`WeekdayCN`、`ISOWeek`、SQL 模板函数等）。遇到不支持的表达式直接报错并给出模板原文，不静默生成错误路径。

渲染结果做路径规范化：确保以 `/` 开头、去掉多余尾斜杠；用 `dayjs` 或原生 Date 生成本地日期。

### 8.4 创建任务 / 改期 / 删除

**创建任务（看板）**

1. 校验标题非空、start 合法、end 为空或 ≥ start。
2. `ensureDailyNote(start)` 取目标 doc ID。
3. `/api/block/appendBlock`，`parentID = docID`，`data = "- [ ] <转义后的 title>"`，`dataType = "markdown"`。
4. 从返回 transactions 读操作 ID；若该 ID 对应列表块 `l`，用 `/api/block/getChildBlocks` 立即找到其第一个列表项 `i` 的 ID，作为任务 ID。**不要依赖写后 SQL**：实测 `blocks` 索引约 1.5–1.9s、attributes 约 3s 才可见，`getChildBlocks` 约 60ms。
5. `setBlockAttrs(任务ID, { custom-todo:"1", custom-todo-start:start, custom-todo-end:end, custom-todo-status:"todo", custom-todo-priority:priority, custom-todo-progress:"0", custom-todo-created:now })`。
6. 描述非空时：`appendBlock(任务ID, 转义后的描述)` → 对返回段落 `setBlockAttrs({ "custom-todo-desc": "1" })`。
7. 刷新看板；可选提示"已写入 X 月 X 日日记"。

**改开始日期**

- 新日期 = 旧日期：只更新属性。
- 否则 `ensureDailyNote(newStart)` 取目标 doc ID，然后移动。**已确认内核的结构规则：文档块不能直接包含列表项**（Lute `CanContain`：`NodeDocument` 不接受 `NodeListItem`），所以不能把任务列表项直接 move 到文档下；列表块（`l`）可以挂在文档下。移动流程：
  1. 任务所在的列表容器只有这一个列表项（插件创建的任务都是这种形态）：移动列表块，`/api/block/moveBlock { id: 列表块ID, parentID: 目标docID }`。任务列表项及其进展子块随列表一起移动，块 ID 不变。
  2. 任务在共享列表中：在目标文档 append 一个临时任务列表项 → 拿到目标列表块 ID → `moveBlock { id: 任务ID, parentID: 目标列表块ID }` 把任务移入目标列表（列表项挂到列表下是合法结构）→ 删除临时项 → 完成。任务列表项 ID 及其进展子块保持不变。
  3. 若上述两条都失败，降级为重建：在新文档创建同标题（行首块级标记转义后写入）、**同勾选状态**的任务（done 用 `- [x]`，其余 `- [ ]`）、复制 `custom-todo-progress`，并从旧任务的即时 `getBlockAttrs` 读取并复制 `custom-todo-created`（缺省则省略；不要直接把 `task.created` 的紧凑块时间戳写进该属性）、移动进展与描述子块、`/api/block/transferBlockRef` 转移引用、删除旧块。**进展/描述子块必须用 `getChildBlocks` + `getBlockAttrs` 即时枚举**（不要用有 1.5–3s 索引延迟的 SQL）；**若任一标记子块移动失败，或移动后仍有 `custom-todo-log`/`custom-todo-desc` 子块残留，不删除旧任务并报错**（避免级联删除丢日志/描述）；记录日志并提示"任务 ID 已变化"。
- 移动完成后再写 `custom-todo-start`。`moveBlock` 服务端会 reload 两端 doc，打开的日记会自动刷新。
- 移动失败时不改属性，向用户报错，保持数据一致。

**改结束日期 / 状态 / 优先级**

- 改结束日期/优先级：只写属性；看板与跨日条在刷新后更新。
- 改状态按 7.3 的"状态与日期联动"：`done` 写 end=today、progress=100；`todo` 写 progress=0；提前到 `doing`/`done` 时先改开始日期并移动（可能改变任务 ID）。状态与 marker 最后写，确保移动重建时旧任务仍带原 marker。
- 描述编辑：见 7.4.1；改描述只更新描述段落，不触碰任务块本身。

**删除任务**：确认后 `/api/block/deleteBlock {id: 任务ID}`。验证内核是否级联删除子块（进展）；若未级联，先删子块再删任务。

### 8.5 限制（v1 明确告知用户）

- 自动创建的**未来/过去日期日记不会应用**笔记本配置的"日记模板"（今天的日记走 `createDailyNote`，会正常应用模板）。模板可能包含日期相关动作、数据库块等，v1 不用 JS 模拟。用户在设置页/首次创建时可看到提示；非今天的自动创建日记是空白文档（可能只有标题）。
- 路径模板只支持 8.3 的子集；不支持的模板会在创建未来日记时明确报错。
- 任务标题在编辑时按单行 markdown 处理；换行折叠为空格。行首块级标记（`1.`、`-`、`#`、`>` 等）写入前做反斜杠转义、`parseTaskTitle` 读回时还原，UI 只显示原文；这样标题不会把列表项的内容段落变成嵌套列表/标题块（内核探测见 `docs/superpowers/spikes/2026-12-08-description-escape-probe.md`）。多行/复杂块内容请去文档里编辑。

## 9. 看板（全屏标签页）

### 9.1 入口与打开

- `this.addTopBar({ icon: "iconTodo", title: i18n.openKanban, callback })`。
- 命令 `addCommand({ langKey: "openKanban", callback })`，可配置快捷键。
- 标签页：`this.addTab({ type: "todoKanban", init })`；点击入口时 `openTab({ app: this.app, custom: { id: this.name + "todoKanban", icon: "iconTodo", title: i18n.kanbanTitle } })`。重复打开聚焦已有页签。
- 单实例；不额外加 dock。

### 9.2 布局

看板只加载 `dailyNoteNotebook` 内的任务；未配置时显示引导横幅（见 13.1）。

```
┌ 任务看板   [全部▾] [优先级▾] [搜索…]        ⟳  + 新建任务 ┐
│                                                         │
│ 未开始 (5)        进行中 (2)       已完成 (8)    已取消 (1) │
│ ┌────────────┐   ┌────────────┐   ┌─────────┐   ┌───────┐ │
│ │▍P1 写季度总结│   │▍P0 评审材料 │   │ ...     │   │ ...   │ │
│ │ 12-05→12-08 │   │ 12-06→12-07 │   │         │   │       │ │
│ │ 3 条进展    │   │ 1 条进展    │   │         │   │       │ │
│ └────────────┘   └────────────┘   └─────────┘   └───────┘ │
└─────────────────────────────────────────────────────────┘
```

- 四列固定：未开始 / 进行中 / 已完成 / 已取消；列头显示数量。
- 卡片：左侧 priority 色条（P0 红、P1 橙、P2 蓝灰）、标题、描述摘要（最多两行）、进度条 + 百分比、日期范围（`MM-DD → MM-DD`，单日只显示一个日期；逾期红色）、进展条数、来源日记日期。
- 排序：优先级升序（P0 先）、开始日期升序、创建时间升序。列内不支持手动拖拽排序（v1）。
- 空列显示空状态；「未开始」列的空白处支持双击新建任务。

### 9.3 交互

- 拖拽卡片到另一列：更新 status + marker；`doing`/`todo`/`cancelled` → marker `" "`，`done` → marker `"x"`；失败回滚并提示。
- 点击卡片：打开右侧详情抽屉（约 250ms 延迟，以便区分双击）。
- 单击看板空白区域：关闭已打开的详情抽屉；点击卡片、顶栏控件或详情面板内部不会误关闭。
- 双击卡片：直接在源日记中打开并聚焦该任务块；双击不应同时打开详情抽屉。
- 双击「未开始」列的空白处：打开新建任务弹窗；其它列的空白处不响应。
- 详情抽屉：
  - 标题（单行输入，失焦/回车保存；先 `getChildBlocks` 取列表项的第一个内容段落，再 `updateBlock(段落ID, 转义后的纯标题)`。**不要直接 `updateBlock` 列表项**：实测会删除进展子块并清空 `custom-todo-*` 属性，任务会从看板消失。回车保存前必须忽略输入法组合态：`event.isComposing` 或 `keyCode === 229` 时直接返回）。
  - 描述（多行文本域**紧贴标题**，与标题同组、间距小于普通字段；失焦自动保存 + 保存按钮。保存成功后更新本地已保存值，失败时保留草稿以便重试；空内容删除描述段落；保存后重新给描述段落写 `custom-todo-desc=1`）。
  - 开始日期、结束日期（日期选择器；end 可清空）。
  - 状态下拉（四态；改状态按 7.3 联动日期与进度）。
  - 进度滑块 0–100 + 百分比；`done` 时禁用并固定 100。
  - 优先级下拉（P0/P1/P2）。
  - "打开源日记"：`openTab({ app, doc: { id: 任务ID, action: ["cb-get-focus"] } })`。
  - 进展时间线：按时间升序；每条显示时间戳 + 文本。
  - 添加进展输入框（done/cancelled 时禁用并提示"任务已完成/已取消"）。
  - 解除任务管理（保留块，二次确认；设 `custom-todo="0"`）。
  - 删除任务（二次确认）。
- 新建任务弹窗/抽屉：标题、描述（可选、多行）、开始日期（默认今天）、结束日期（可选）、优先级（默认 P2）；提交后创建并刷新。
- 顶部筛选：日期范围（全部 / 今天 / 本周 / 逾期）、优先级（全部 / P0 / P1 / P2）、标题搜索（客户端过滤）。筛选是纯前端，不改数据。
- 刷新按钮；加载失败显示错误和重试。

### 9.4 筛选定义

- 今天：`start <= today` 且（`end` 有值且 `end >= today`，或 `end` 为空且 `start == today`）。
- 本周：任务区间与本周一至周日有交集（单日任务按 start）。
- 逾期：status ∈ {todo, doing} 且（`end` 有值且 `end < today`，或 `end` 为空且 `start < today`）。
- 已完成/已取消默认仍显示在各自列；日期/优先级/搜索过滤对四列同时生效。

## 10. 日记内跨日任务条

### 10.1 注入时机与位置

- 监听 `loaded-protyle-static` 与 `switch-protyle` 事件（只处理主编辑器 wysiwyg 模式）。
- 判断当前文档是否为日记（7.6），取出日期 D。
- 在 `.protyle-wysiwyg` 元素前插入一个容器 `<div class="todo-strip" data-todo-strip-for="<docId>">`（即位于标题之后、正文之上，作为 `.protyle-content` 的子节点，**不在可编辑区内部**）。
- 切换文档时先移除旧容器，再按新文档重新注入；`destroy-protyle` 和插件 `onunload` 时清理。
- 容器上打 `data-todo-strip-for` 防重复；若同一 doc 已存在则跳过。

### 10.2 内容与规则

- 只在配置笔记本的日记文档中注入（doc 的 `box = dailyNoteNotebook`）；其他笔记本的日记不注入。
- 查询覆盖 D 的跨日任务：`start < D AND end != '' AND end >= D`，且任务所属日记 ≠ 当前文档（`root_id !== 当前docID`）；默认只显示 status ∈ {todo, doing}，设置 `includeDoneInStrip=true` 时也显示 done/cancelled（置灰）。
- 排序同看板（优先级、开始日期）。
- 无任务时不渲染任何东西。
- UI：

```
┌ 跨日任务 · 2                                     ⌄ ┐
│ ☐ 写季度总结   12-05 → 12-08  P1  3 条进展  ↗      │
│ ☐ 准备评审     12-06 → 12-07  P0  1 条进展  ↗      │
└────────────────────────────────────────────────────┘
```

  - 复选框：勾选 → done；取消 → todo；写 marker + 属性，刷新看板/任务条。
  - 点击标题/↗：`openTab` 打开源块并定位（`cb-get-focus`）。
  - 折叠状态在本次会话内记忆（按 docId），不持久化。
  - 任务条是插件 UI，不进入文档数据；导出文档不包含它。

### 10.3 刷新

- 插件内维护一个轻量刷新信号（Svelte store / 事件总线）；看板写入后、WS `transactions` 事件后（防抖 3.5s，覆盖 SQL 索引延迟）、窗口重新获得焦点时刷新任务条。
- 只对当前打开的日记实例生效；多窗口各自监听。
- 任务条查询失败时静默降级为不显示，并在控制台记录错误，不打断编辑。

### 10.4 月度笔记聚合

用户已确认：整篇日记嵌入、按日记路径推导月份笔记、托管区块自动更新。

- **路径推导**：用笔记本的 `dailyNoteSavePath` 渲染该月第一天（如 `2026-12-01`），取渲染结果的**父目录**本身，不追加 `YYYY-MM`。例：日记路径 `/daily note/2026/12/2026-12-01` 的月份汇总是文档 `/daily note/2026/12`。不再创建 `2026-12` 这类月份名文档。
- **创建**：先读跨窗口共享的 localStorage 标记 `daily-todo-month-doc:<notebook>:<month>`（值为 docId），并用 `getHPathByID` 验证文档仍存在且其 hpath 等于按模板推导的父路径（3.8.3 对缺失块调用 `getBlockAttrs` 仍返回 code 0，不能用于存在性判断；`getHPathByID` 缺失时返回 code -1）；失效或仍指向旧的 `YYYY-MM` 文档时只清除标记（不删除旧文档）。然后按 `getIDsByHPath` 查找父路径文档；命中则复用并在缺少 `custom-todo-month-note` 时回填。父路径文档缺失时用 `createDocWithMd` 在该父路径创建（路径形如 `/daily note/2026/12`，不是 `2026-12`）；父路径为根 `/` 时无法挂载块，明确报错。写 `custom-todo-month-note = "YYYY-MM"` 并记录共享标记。支持 Web Locks 的环境用按 notebook+month 命名的锁串行化 ensure/update；不支持时回退到窗口内 in-flight promise 映射，避免多窗口重复创建文档或交错改写托管区块。
- **识别触发**：父路径文档由 `custom-todo-month-note` 属性识别（任一日记打开或“打开本月笔记”命令会写入）。打开该文档时更新托管区块后不注入跨日条；打开普通日记时，异步更新其月份父文档（父文档已由日记路径存在；缺失则按上述父路径创建）。
- **托管区块**：只维护月份笔记末尾带 `custom-todo-month-section` / `custom-todo-month-day` 属性的块，其他用户内容不删除。区块标题为“本月日记（自动生成）”，每天一个日期标题 `### YYYY-MM-DD` 加一个整篇日记嵌入块，嵌入块同时写 `custom-todo-month-doc = <dailyDocId>`：
  ```
  {{SELECT * FROM blocks WHERE id='<dailyDocId>' LIMIT 1}}
  ```
  内核实测该查询渲染整篇日记（含任务、描述、进展），内容随日记实时更新。
- **每日范围**：查询配置笔记本内带 `custom-dailynote-YYYYMMDD` 属性、日期属于该月的文档，按日期升序；只包含日记文档。SQL 结果按文档 ID 与日期去重（同日多文档时确定性地取 ID 最小者），重复行/重复日记不会产生重复嵌入或无休止重建。
- **更新**：用即时 `getChildBlocks` + `getBlockAttrs` 读取月份笔记的托管块；严格幂等——section 结构必须符合预期（非空月份恰好一个本月 type `h` 标题；空月份为一个 type `h` 标题加一个 type `p` 空状态段落），且每个应有日期恰好一个 tagged 标题（type `h`）和一个 tagged `query_embed`（`custom-todo-month-doc` 等于该日期当前日记文档 ID），没有多余 tagged day 块/重复项时才跳过（避免重复写/事件循环）；否则先枚举每个托管块的子块，把未标记子块移到月份笔记根（移动失败则在任何删除前中止，绝不级联删除用户内容），再删除所有托管块，并按日期追加标题与嵌入块。跨窗口更新用 Web Locks（回退窗口内串行链）串行化。新出现/删除的日记在下次打开该月份笔记或任一日记时更新。
- **命令**：新增“打开本月笔记”（`openMonthNote`）：在当前日记月份（非日记则今天）确保/更新该月的父路径文档并打开；父路径文档不存在时在该父路径创建（不创建 `YYYY-MM` 文档）。
- **限制**：整篇嵌入会使月份笔记较长，渲染开销高于普通文档；只在配置笔记本内工作；不向任何日记写入内容。若模板让所有日记共用一个父目录（如 `/daily/YYYY-MM-DD` → `/daily`），该父文档的属性/托管区块同一时间只能对应一个月份；默认年/月模板每月有独立父文档，不受影响。
- **测试**：父目录路径推导、按月查询与去重、ensure 复用/按父路径创建/回填/标记/锁、托管块严格跳过与重建（缺嵌入、同日重建日记、多余块）、用户子块保留与移动失败中止、属性识别、嵌入 markdown 精确值；打开父文档的自动更新由纯函数/模块测试覆盖。

## 11. 同步与刷新

- 任务加载器是唯一数据源：看板、跨日条、详情都通过它取数据。
- **刷新竞争**：store 的刷新带 generation。只发布最新一次请求的结果；`applyTask`/`removeTask` 使在途加载失效；`scheduleRefresh` 的定时器在代次过期后不执行；切换笔记本（包括清空）后旧刷新/定时器自动作废，不能把旧笔记本的任务画进当前看板。
- **SQL 索引延迟**（Task 1 实测）：写后 `blocks` 约 1.5–1.9s、`attributes`/markdown 约 3s 才能在 SQL 中看到；`getChildBlocks`/`getBlockAttrs` 立即生效。因此：
  - 写操作后先用返回值做**乐观更新**（store 的 `applyTask` / `removeTask`），让看板/任务条立即反映；随后安排约 3.5s 后的 SQL 对账刷新。
  - 需要立即读取某个块/文档时，用直接 API（`getChildBlocks`/`getBlockAttrs`），不要写后立刻 SQL。
- 刷新触发：
  - 看板打开 / 手动刷新 / 窗口 focus。
  - 插件自己的写操作完成后：乐观更新 + 3.5s 延迟刷新。
  - `ws-main` 且 `detail.cmd === "transactions"` 时防抖刷新（默认 3.5s，覆盖 SQL 索引延迟）；忽略自己刚写入造成的重复刷新（防抖即可）。
- 任务对账（7.3）在加载时执行；只看当前加载到的任务，避免全库扫描。
- 多窗口：每个前端实例独立查询；WS 事件帮助同步；插件私有存储只放设置，不做任务缓存真源。

## 12. 文档内任务的接管与解除

- 默认**不自动接管**日记里的复选框。
- 范围：只接管配置笔记本内、日记文档中的任务列表项。非日记文档或其他笔记本的块，命令提示不支持（不自动搬移）。
- 命令"将当前块转为任务"（`addCommand`）：
  - 作用于当前光标/选区所在的任务列表项；必须是 task list item（带复选框）。
  - 默认属性：`custom-todo="1"`、start = 所在日记日期、status 由 marker 推导（x→done，否则 todo）、priority = 设置里的默认优先级（P2）、created=now。
  - 接管前先 `getBlockAttrs(blockId)` 读取即时属性；若 `custom-todo === "1"`（已受管），**不写任何属性，直接跳过**（显式命令可提示"已是任务"）。这同时防止属性索引延迟期间自动接管重复处理刚接管的块。
  - 对已有 `custom-todo="0"`（已解除管理）的块，显式执行本命令会重新设为 `"1"`（用户明确意图），并重新写入 start/status/priority/created；自动接管查询排除任何 `custom-todo` 属性，因此不会自动重新接管。
  - 多个选中块时可批量处理（v1 可只处理第一个）。
- 设置 `autoAdoptDailyNoteTasks`（默认 false）：打开日记时，把该文档里 **不存在 `custom-todo` 属性**、但带 task marker 的列表项自动接管（start = 日记日期）。便于"直接写日记"的用户，但可能误伤清单，默认关闭；已有属性（包括 `"0"`）一律不覆盖。
- **解除管理**（保留块）：详情抽屉提供"解除任务管理（保留块）"，二次确认后设置 `custom-todo="0"`，其余属性保留。解除后看板不再加载该任务；文档里的块仍是普通任务列表项，可继续勾选。需要恢复时重新执行"转为任务"。
- 普通列表项（无复选框）不接管；用户需要先将其变成任务列表项。

## 13. 设置与国际化

### 13.1 设置项（保存为插件 `saveData("settings.json")`）

| key | 类型 | 默认 | 说明 |
|---|---|---|---|
| `dailyNoteNotebook` | string | "" | 日记所在笔记本 ID（v1 只支持一个）；空时自动探测唯一配置了日记路径的笔记本 |
| `showCrossDayStrip` | boolean | true | 是否在日记里显示跨日任务条 |
| `includeDoneInStrip` | boolean | false | 跨日条是否显示已完成/已取消任务 |
| `autoAdoptDailyNoteTasks` | boolean | false | 是否自动接管打开日记里的任务列表项 |
| `defaultPriority` | "0" \| "1" \| "2" | "2" | 新建/接管任务的默认优先级 |

- 使用官方 `Setting` API 构建设置面板；笔记本选择用下拉框（列出所有笔记本及是否已配置日记路径）。
- 设置页显示当前笔记本的日记路径模板；未配置时给出提示与操作指引。
- 首次运行无可用笔记本时，看板显示引导横幅，按钮跳转设置。

### 13.2 国际化

- `i18n/zh_CN.json`、`i18n/en_US.json`；所有 UI 文案走 `this.i18n` 或组件 i18n 上下文。
- `plugin.json` 的 `displayName`、`description`、`readme` 提供 `default`/`zh-CN`。
- 工作名与最终展示名："日记任务看板" / "Daily Todo Kanban"（可改）。

## 14. 技术架构与代码结构

- 基于 `siyuan-note/plugin-sample-vite-svelte`（Svelte 5 + Vite）改造；删除不需要的示例（kernel 端 demo、外部捕获服务等）。
- 依赖：`siyuan`（类型声明）、Svelte、Vite、dayjs（日期格式化/本地日期）、Vitest（单测）。
- `plugin.json` 的 `minAppVersion` 设为 `"3.8.3"`（本机版本）；若样板里的热重载/新 API 在 3.8.3 不可用，退回"构建 + 手动禁用/启用"的开发方式。
- 打包产出 `dist/` 与 `package.zip`，内容满足集市要求。

```
src/
  index.ts                # Plugin 子类：生命周期、入口、事件注册
  api.ts                  # kernel API 封装（fetchSyncPost），类型与错误处理
  model/
    tasks.ts              # 任务加载、属性映射、状态对账、筛选、CRUD
    dailyNote.ts          # 日记定位/创建、路径模板渲染、任务移动
    dates.ts              # YYYY-MM-DD 工具、Go layout 渲染
    settings.ts           # 设置默认值、加载/保存
    logs.ts               # 进展块的读取/追加
  stores/
    taskStore.ts          # 共享任务状态与刷新信号
  ui/
    KanbanTab.svelte      # 看板
    TaskCard.svelte
    TaskDetail.svelte
    CreateTaskDialog.svelte
    Strip.svelte          # 跨日任务条
  strip.ts                # protyle 事件 → 注入/清理 Strip
  index.scss
i18n/
  zh_CN.json
  en_US.json
plugin.json
icon.png                  # 160x160
preview.png               # 1024x768
README.md
README.zh-CN.md
```

- Svelte 组件用 Svelte 5 `mount()` 挂到 tab 的元素和 strip 容器；卸载时 `unmount()`。
- 共享状态用 `svelte/store` 或模块级事件；避免跨组件直接互调。
- 所有 kernel API 调用集中在 `api.ts`，统一处理 `code !== 0` 的错误并 toast。
- 不对任务标题/进展文本使用 `{@html}`；Svelte 默认转义，避免 XSS。

## 15. 打包与开发

- 开发：`pnpm i`、`pnpm run make-link` 把 `dev/` 链接到 `~/SiYuan/data/plugins/`（或测试工作空间），`pnpm run dev` 热重载。
- 构建：`pnpm run build` 产出 `dist/` + `package.zip`。
- 本地思源 3.8.3 已安装，工作空间 `~/SiYuan` 目前没有笔记本；验证前需要创建一个测试笔记本并配置日记路径（或用独立测试工作空间，避免污染真实空间）。
- Node 26 满足样板要求；pnpm 由 9 升级到 11（corepack 或 `npm i -g pnpm@11`）。
- 版控：设计评审通过后初始化 git 仓库（当前目录不是 git 仓库）。

## 16. 测试与验收

### 16.1 先验证的 spike（只验证、不保留代码）

在写产品代码前，用一个临时脚本/样例插件验证以下事实，并把结论写回本设计（如与假设不符则调整方案）：

1. **日记创建**：验证今天的日记走 `createDailyNote` 会应用模板、返回正确 doc 且不会重复建；验证非今天按 8.3 渲染路径 + `createDocWithMd` + `custom-dailynote-*` 属性创建后能被 SQL/属性识别，且当天到来时 `createDailyNote` 不会重复建一份。顺便确认 3.8.3 的 `createDailyNote` 是否接受 `date` 参数（源码 tag 上没有，本机 kernel 可能更新）。
2. **任务块增删改**：`appendBlock("- [ ] x")` 返回的 ID 是列表块还是列表项；列表项 ID 如何稳定取得；`setBlockAttrs` 是否可写 `custom-dailynote-*`；`updateTaskListItemMarker` 参数与实际效果；`blocks.markdown` 的复选框格式。
3. **跨文档移动**：验证 8.4 的两条路径——移动单项目列表容器到目标文档；在目标文档建临时列表、把共享列表里的任务列表项移入再删临时项；确认块 ID、子块与引用保持不变；`deleteBlock` 是否级联删除子块。
4. **跨日条注入**：`loaded-protyle-static` / `switch-protyle` 的触发时机、`.protyle-wysiwyg` 前插入 DOM 是否稳定、切换/销毁时是否正确清理。
5. **样板兼容**：vite+svelte 样板在 3.8.3 上可加载；热重载是否可用；不可用则手动重载。

### 16.2 单元测试

- `dates.ts`：Go layout 渲染（默认路径、年/月/日、无表达式、非法表达式）。
- `tasks.ts`：属性映射、marker/status 对账、进度归一化、描述聚合、筛选（今天/本周/逾期）、排序。
- SQL 构造与批次拆分（含描述查询的显式 LIMIT）。
- 进展块文本时间戳格式。
- 状态动作：done/todo 的进度联动、提前 doing/done 的开始/结束日期修正与移动、任务 ID 变化。
- 描述动作：新建/更新/清空、`updateBlock` 后重写 `custom-todo-desc`、重建时迁移描述。

### 16.3 手工验收清单

1. 看板新建任务（今天开始、无结束）→ 今天日记里出现原生 `- [ ]` 任务；看板"未开始"有卡片。
2. 在日记里勾选 → 刷新看板后任务在"已完成"；取消勾选 → 回到"未开始"。
3. 看板拖到"进行中" → 文档 marker 仍未勾选；详情可添加进展 → 文档任务下出现带时间戳的段落子块。
4. 设置结束日期 +2 天 → 打开这 3 天的日记：开始当天是原生任务，后两天顶部出现跨日任务条；非日记文档不出现。
5. 修改开始日期 → 任务块移动到新日期日记，旧日期文档不再有该块，块 ID 不变，已有引用仍可跳转。
6. 拖到"已完成" → 复选框变为勾选；详情"添加进展"禁用；拖回"进行中" → 恢复。
7. 拖到"已取消" → 未勾选、列正确、跨日条默认不显示（除非开启 includeDone）。
8. 优先级改为 P0 → 卡片色条/排序变化。
9. 未来日期任务 → 自动按配置路径创建日记（含 `custom-dailynote-*` 属性），不报错；无配置时给出明确提示。
10. 禁用/卸载插件 → 文档里的任务与进展保持可读，看板/任务条消失，无残留 DOM。
11. 切换/关闭日记文档不产生重复任务条；插件重载后任务条正常。
12. 多窗口同时打开看板与日记，修改后另一窗口在 focus/WS 刷新后一致。
13. 开启自动接管 → 在日记里写一个任务列表项 → 成为受管任务；解除管理后重新打开日记不会被再次自动接管；执行"转为任务"可恢复。
14. 手动把任务块拖到另一天的日记 → 刷新看板后开始日期变为新日记日期；拖到普通文档/其他笔记本后看板不再显示该任务。
15. 修改任务标题 → 任务下的进展子块和 `custom-todo-*` 属性保留，任务仍在看板（不得直接 `updateBlock` 列表项）。
16. 在日记里勾选任务 → `blocks.markdown` 为 `[X]`，刷新看板后状态正确对账。
17. 创建/拖拽/改日期后看板立即更新（乐观），约 3.5s 后 SQL 对账结果一致；跨日任务条同步。
18. 新建任务填写描述 → 日记任务下出现可读的描述段落；看板卡片显示摘要；详情可改多行、清空；刷新后仍保留。
19. 详情拖动进度到 45% → 卡片进度条/百分比更新；拖到"已完成" → 进度变 100 且滑块禁用；文档勾选/取消勾选 → 100/0 对账。
20. 创建开始日期为未来的任务 → 直接拖到"进行中"：任务移动到今天的日记，开始日期为今天，结束日期保留；再拖到"已完成"：结束日期为今天、进度 100；两块 ID 变化时详情不重复、不丢失。

## 17. 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 日记路径模板超出 v1 支持子集 | 无法为未来日期创建日记 | 明确报错；后续按需扩展 `WeekdayCN`/`ISOWeek`/`date_modify` |
| 未来日记不应用日记模板 | 自动创建的日记缺少模板结构 | 文档提示；v1.1 支持渲染简单模板或改用内核 API |
| 列表项不能直接挂到文档下（Lute 结构限制） | 改期失败 | 已确认限制；移动列表容器，共享列表用目标临时列表中转；最后降级重建 + `transferBlockRef` |
| DOM 注入位置随思源版本变化 | 跨日条错位/失效 | 只插在可编辑区外；集中封装注入逻辑；失败时降级不显示；可退回 dock 面板 |
| `appendBlock` 返回容器 ID 而非任务 ID | 属性写到错误块 | spike 确认；统一通过子块查询解析列表项 ID |
| WS 刷新过于频繁 | 性能/闪烁 | 3.5s 防抖；只在看板/任务条可见时刷新；手动刷新兜底 |
| 用户误以为所有复选框都是任务 | 期望落差 | 默认不接管；命令 + 可选开关；README 说明 |
| 自动创建日记与内核"今天"行为重复 | 同一天两篇日记 | 严格按属性查找；路径模板与内核一致；spike 验证当天不会重复创建 |
| 多窗口设置不同步 | 行为不一致 | 设置变更后各窗口重新 loadData；任务数据不依赖本地缓存 |
| 任务块被移出日记/笔记本或复选框被移除 | 看板不再管理该块或跳过同步 | 加载器只处理"配置笔记本 + 日记文档 + 任务列表项"；非法块不改写；提供解除/重新接管；README 说明 |
| 用 `updateBlock` 重写整个列表项 | 进展子块被删、`custom-todo-*` 属性被清空、任务从看板消失 | 标题编辑只更新列表项的内层内容段落（`getChildBlocks` → 第一个 `p`），不重写列表项 |
| SQL 索引延迟 1.5–3s | 写后立即刷新读到旧数据 | 写后用返回值乐观更新；约 3.5s 后 SQL 对账；立即读取用 `getChildBlocks`/`getBlockAttrs` |
| `/api/query/sql` 对无 LIMIT 的 SELECT 默认截断为搜索条数上限（64） | 十几个任务后属性/日志查询被截断，状态/优先级被"修复"重置，任务消失，重建可能级联删日志 | 所有无界 SELECT 显式 `LIMIT 1000000`（或分页）；测试断言 LIMIT；重建日志用即时 API |
| 回车保存标题遇到输入法组合态 | 保存半截中文标题，blur 不再保存 | `isComposing`/keyCode 229 时忽略 Enter |
| 接管已受管块 | doing/cancelled 被重置为 todo、P0/P1 被重置 | 接管前 `getBlockAttrs`；`custom-todo === "1"` 则跳过不覆盖；自动接管查询排除任何 `custom-todo` |
| 勾选 marker 落库为大写 `[X]` | 状态对账误判 | 解析大小写不敏感（任何非空格 marker 视为已勾选） |
| `createDocWithMd` 非幂等 | 同一天两篇日记 | 非今天先 `getIDsByHPath` 查重；按 hpath SQL 查文档加 `type='d'`；`createDailyNote` 后补写属性 |
| `updateBlock` 清空描述段落的块属性 | 保存后描述从加载器/看板消失 | 更新后立即重写 `custom-todo-desc=1`；失败时向用户报错；加载器只读带标记段落 |
| 提前完成覆盖计划结束日期 | 原计划日期丢失 | 这是已确认的"以实际发生为准"语义；README/帮助说明，用户仍可在详情手动改回 |
| 状态变更触发移动/重建导致任务 ID 变化 | 详情/看板出现重复或悬空选中项 | 状态动作返回新 Task；容器移除旧 ID、重指详情、乐观更新后 3.5s 对账 |
| 重建时只迁移日志、漏掉描述 | 描述子块随旧任务级联删除 | 用即时 API 枚举 `custom-todo-log` 与 `custom-todo-desc` 子块；任一移动失败或残留则不删除旧任务 |

## 18. 关键 API 清单

Kernel（均通过 `siyuan` 包的 `fetchSyncPost` 调用，自动带 token）：

| API | 用途 |
|---|---|
| `POST /api/query/sql` | 查询任务/属性/日记 |
| `POST /api/notebook/lsNotebooks` | 笔记本列表 |
| `POST /api/notebook/getNotebookConf` | 读取 `dailyNoteSavePath` / `dailyNoteTemplatePath` |
| `POST /api/filetree/createDocWithMd` | 创建指定路径的文档（未来日记） |
| `POST /api/filetree/createDailyNote` | 今天的日记（优先，应用日记模板） |
| `POST /api/block/appendBlock` | 追加任务/进展块 |
| `POST /api/block/moveBlock` | 改期移动任务块 |
| `POST /api/block/deleteBlock` | 删除任务 |
| `POST /api/block/updateBlock` | 修改任务标题 |
| `POST /api/block/updateTaskListItemMarker` | 勾选/取消任务 |
| `POST /api/block/batchUpdateTaskListItemMarker` | 批量勾选状态 |
| `POST /api/block/getChildBlocks` | 解析列表块下的列表项 |
| `POST /api/attr/setBlockAttrs` | 写任务/日记属性 |
| `POST /api/attr/batchSetBlockAttrs` | 批量写属性 |
| `POST /api/attr/getBlockAttrs` | 读取日记属性兜底 |
| `POST /api/block/transferBlockRef` | 降级重建时转移引用 |

前端 Plugin API：

| API | 用途 |
|---|---|
| `addTab` / `openTab` | 看板标签页 |
| `addTopBar` / `addCommand` / `addIcons` | 入口与图标 |
| `loadData` / `saveData` | 设置持久化 |
| `eventBus.on("loaded-protyle-static"/"switch-protyle"/"destroy-protyle"/"ws-main")` | 注入与刷新 |
| `Setting` | 设置面板 |

## 19. 留给构建者的决定

- 最终插件名、图标、预览图、作者信息与 README 文案。
- 是否在 v1 额外支持 `WeekdayCN`/`ISOWeek` 等模板函数（按用户实际模板决定）。
- 日记模板（`dailyNoteTemplatePath`）是否在 v1.1 做简单渲染。
- SQL 查询的具体组织（分步 vs join）与批量大小。
- 跨日条折叠状态是否需要持久化。
- 单元测试框架/模拟 kernel API 的细节。
- 刷新防抖参数与是否接入 WS 的具体实现。
- UI 视觉细节（主题色、间距、暗色模式适配）。

## 20. 验收定义

当第 16.3 的 17 条手工验收全部通过、单元测试覆盖日期/属性/筛选核心逻辑、且插件在思源 3.8.3 上可正常加载/卸载时，v1 视为完成。
