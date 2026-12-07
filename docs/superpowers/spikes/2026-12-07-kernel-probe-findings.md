# 思源 3.8.3 内核行为验证 findings（Task 1 spike）

- 日期：2026-12-07
- 内核：SiYuan-Kernel 3.8.3（`/Applications/SiYuan.app/Contents/Resources/kernel/SiYuan-Kernel`）
- 工作空间：`/Users/apple/SiYuan`；测试笔记本：`Todo Plugin Test`（由脚本新建）
- 探测脚本：`/tmp/todo-plugin-kernel-probe.mjs`（临时文件，未提交，探测后删除）
- 运行方式：`SiYuan-Kernel serve --port 6807 -w /Users/apple/SiYuan`
  - 说明：探测时桌面版 SiYuan 已运行，但附着在另一个工作空间（`/Users/apple/Desktop/1工作空间/workspace`，监听 127.0.0.1:6806）。为避免向真实工作空间写入测试数据，改用**同一个 3.8.3 kernel 二进制**对 `~/SiYuan` 单独起服务，再通过 HTTP API 探测。除端口/工作空间外，内核行为与桌面版一致。
  - 所有 SQL 断言都做了轮询等待（见「SQL 索引延迟」一节），否则刚写入的数据在 `blocks`/`attributes` 表中暂时查不到。

## 结论总览

| 探测项 | 结果 |
|---|---|
| `createDailyNote` 两次调用 | 幂等，两次返回同一个 doc ID |
| `createDailyNote` 的 `date` 参数 | 3.8.3 **不接受**；传了也被忽略，仍返回"今天"的日记 |
| 模板渲染路径 vs 内核 hpath | 一致（`/daily note/2026/12/2026-12-07`） |
| `createDocWithMd` 返回 | `data` 是**字符串 doc ID**；同路径重复调用**不幂等**（会建第二个同 hpath 文档） |
| `appendBlock {data:"- [ ] x"}` 返回 | 返回**列表块 `l`** 的 ID，不是列表项 `i` |
| 列表项 ID 的稳定获取 | `getChildBlocks {id: listID}` 取第一个 `type==="i"`；返回值 HTML 里也带列表项 ID |
| `blocks.markdown` 复选框格式 | 未勾选 `- [ ] text`；勾选 `- [X] text`（**大写 X**） |
| `updateTaskListItemMarker` | `marker:"x"` / `marker:" "` 均可用；落库为 `[X]` / `[ ]` |
| `updateBlock` 改列表项标题 | 标题更新成功，但**子块（进展段落）被删除、自定义属性（IAL）丢失** |
| `updateBlock` 改列表项内第一个段落 | 标题更新成功，**子块与自定义属性都保留**（可作为替代方案） |
| `moveBlock` 移动单项目列表容器到目标文档 | 成功；列表块、列表项 ID 与自定义属性不变，`root_id` 改变 |
| 共享列表拆分 | 成功；1 个列表块 2 个列表项；移出 A 后 A 的 ID 不变、B 留在原列表 |
| `deleteBlock` 删除列表项 | **级联删除子块**（进展段落） |
| SQL 索引延迟 | 写入后 `blocks` 行约 1.4–1.9s、`attributes` 行约 3.0s 才在 SQL 中可见；`getChildBlocks` 立即生效 |

## 1. 日记创建与路径

### 1.1 笔记本与配置

- `lsNotebooks` 初始为空；`createNotebook {name:"Todo Plugin Test"}` 返回：

```json
{"code":0,"msg":"","data":{"notebook":{"id":"20261207103144-k6v4uac","name":"Todo Plugin Test","icon":"","sort":0,"closed":false,...}}}
```

- 新建笔记本的 `getNotebookConf` 里 `dailyNoteSavePath` 默认**已经**是：

```
/daily note/{{now | date "2006/01"}}/{{now | date "2006-01-02"}}
```

（脚本按 brief：为空才 `setNotebookConf` 发送完整 conf；本次未触发设置，但已读到该默认值。`dailyNoteTemplatePath` 为空。）

### 1.2 `createDailyNote` 幂等性

连续调用两次 `/api/filetree/createDailyNote {notebook}`：

```json
// call1
{"code":0,"msg":"","data":{"id":"20261207103144-4thf3bt"}}
// call2
{"code":0,"msg":"","data":{"id":"20261207103144-4thf3bt"}}
```

两次 ID 相同，幂等。

### 1.3 内核 hpath 与模板渲染

- SQL（轮询到索引可见后）：

```json
{"id":"20261207103144-4thf3bt","type":"d","content":"2026-12-07",
 "hpath":"/daily note/2026/12/2026-12-07",
 "path":"/20261207103144-514v0un/20261207103144-n3om1o4/20261207103144-ej1kymp/20261207103144-4thf3bt.sy",
 "box":"20261207103144-k6v4uac"}
```

- 脚本内最小 Go layout 渲染（`2006`→年、`01`→月、`02`→日）得到 `/daily note/2026/12/2026-12-07`，**与 hpath 完全一致**。
- `createDailyNote` 自动设置属性：`custom-dailynote-20261207 = "20261207"`（`getBlockAttrs` 立即读回）。
- 附带观察：内核会把路径中的目录层级建成真实文档：`/daily note`、`/daily note/2026`、`/daily note/2026/12` 都是 `type='d'` 的文档。新建文档（`createDailyNote` 或 `createDocWithMd {markdown:""}`）下会自带一个空段落块。

### 1.4 `createDocWithMd`（明天的日记）

`/api/filetree/createDocWithMd {notebook, path:"/daily note/2026/12/2026-12-08", markdown:""}`：

```json
{"code":0,"msg":"","data":"20261207103146-x214nx6"}
```

- `data` 是**字符串 ID**（不是对象）。
- 落到 hpath `/daily note/2026/12/2026-12-08`，与渲染路径一致。
- `setBlockAttrs {id, attrs:{"custom-dailynote-20261208":"20261208"}}` 返回 `{"code":0,"msg":"","data":null}`；随后 `getBlockAttrs` 立即读回该属性；SQL 轮询约 2.75s 后可按属性名查回：

```json
{"id":"20261207103146-x214nx6","hpath":"/daily note/2026/12/2026-12-08",
 "name":"custom-dailynote-20261208","value":"20261208"}
```

- **注意**：`createDocWithMd` **不幂等**。额外探测中对同一 hpath 连续调用两次，返回两个不同 doc ID，SQL 中确实存在两个同 hpath 的 `d` 块。重复保护必须由调用方显式完成（属性 + hpath 双重检查；hpath 查询要加 `type='d'`，原因见 5.5）。
- 额外探测：先 `createDocWithMd` 建出今天的 hpath（未设 `custom-dailynote-*`），再调 `createDailyNote`，内核**复用了已有文档**（返回第一个文档的 ID，未新建第三份）；但**没有**给被复用的文档补写 `custom-dailynote-YYYYMMDD` 属性。属性只在 `createDailyNote` 真正新建文档时写入。

### 1.5 `createDailyNote` 的 `date` 参数

`/api/filetree/createDailyNote {notebook, date:"2026-12-09"}`：

```json
{"code":0,"msg":"","data":{"id":"20261207103144-4thf3bt"}}
```

- 返回的是**今天**的日记 doc ID；调用后没有任何 `custom-dailynote-20261209` 属性，也没有生成 12-09 的文档。
- 结论：3.8.3 **不接受 `date` 参数**，静默忽略。非今天日记必须走 `createDocWithMd` + 手动属性。

## 2. 任务块与 marker

### 2.1 `appendBlock("- [ ] spike task")`

请求 `{parentID: todayDocID, dataType:"markdown", data:"- [ ] spike task"}`，响应：

```json
{"code":0,"msg":"","data":[{"timestamp":0,"doOperations":[{
  "action":"insert",
  "id":"20261207103150-e2fuhm9",
  "rootID":"",
  "parentID":"20261207103144-4thf3bt",
  "previousID":"...",
  "nextID":"",
  "retData":null,
  "blockIDs":null,
  ...
}],"undoOperations":null}]}
```

- SQL 查返回 ID：`type = "l"`（NodeList），`markdown = "- [ ] spike task"`，直接父块是日记文档。
- 返回 ID 是**列表容器**，不是任务列表项。
- 同一条 `doOperation.data`（HTML）里包含列表项 ID：

```html
<div data-subtype="t" data-node-id="<listID>" data-type="NodeList" ...>
  <div data-marker="*" data-subtype="t" data-task=" " data-node-id="<itemID>" data-type="NodeListItem" ...>
    <div data-node-id="<paragraphID>" data-type="NodeParagraph" ...>spike task</div>
  </div>
</div>
```

- 稳定的列表项 ID 获取：`/api/block/getChildBlocks {id: listID}`，取第一个 `type==="i"`；本次与 HTML 解析出的 ID 一致。这是刚写完就立即可用的路径（`getChildBlocks` 约 60ms 内返回），不依赖 SQL 索引。

### 2.2 属性读写

`setBlockAttrs` 给列表项写入 `custom-todo*` 后：

- `setBlockAttrs` 返回 `{"code":0,"msg":"","data":null}`。
- `getBlockAttrs` **立即**返回：

```json
{"custom-todo":"1","custom-todo-start":"2026-12-07","custom-todo-end":"2026-12-08",
 "custom-todo-status":"todo","custom-todo-priority":"2","custom-todo-created":"2026-12-07 10:30",
 "id":"20261207103150-fy6xo1y","updated":"20261207103150"}
```

- `blocks.markdown` 为 `- [ ] spike task`，**包含** brief 要求的字面量 `- [ ] spike task`。
- `blocks.content` 为 `" spike task"`（**带前导空格**；多个子块时还会把子块文本直接拼接，见 2.4）。

### 2.3 `updateTaskListItemMarker`

- `marker:"x"`：返回 `update` 操作；`blocks.markdown` 变为 **`- [X] spike task`**（大写 X），HTML `data-task="X"`、`class="li protyle-task--done"`。
- `marker:" "`：`blocks.markdown` 恢复为 `- [ ] spike task`，HTML `data-task=" "`。
- 响应形状：

```json
{"code":0,"msg":"","data":[{"timestamp":0,"doOperations":[{
  "action":"update","id":"<itemID>","data":"<div ... data-task=\"X\" ...>","parentID":"",...
}],"undoOperations":null}]}
```

- 注意：API 入参是小写 `"x"`，落库/markdown 是**大写 `X`**；读取 `blocks.markdown` 判断勾选状态时必须大小写不敏感（`[xX]`）。

### 2.4 `updateBlock` 改标题与子块保留（重要）

先给任务列表项追加一个进展段落（`appendBlock {parentID: itemID, data:"progress note child"}`，得到子块 `20261207103158-hdjh3ce`，并设 `custom-todo-log=1`），再：

`updateBlock {id: itemID, dataType:"markdown", data:"- [x] spike task edited"}`

- 返回 `action:"update"`；`blocks.markdown` 变为 `- [X] spike task edited`，标题更新成功，列表项 ID 不变。
- **进展子块被删除**：`getChildBlocks(itemID)` 只剩列表项自身的内容段落；SQL 中子块 ID 已不存在。
- 补充控制实验（单独验证）：对已设 `custom-todo="1"`、`custom-todo-start` 的列表项调用同样的 `updateBlock(item, markdown)` 后，`getBlockAttrs` 只剩 `id/updated`，**自定义属性全部丢失**；响应 HTML 里也没有 `custom-todo=*`。列表项 ID 本身不变。
- 结论：用 `updateBlock` 重写整个列表项（markdown 含 `- [ ]` 前缀）会**替换整棵子树**，`custom-todo-log` 进展块与 `custom-todo-*` 元数据都会丢失。

替代方案（额外探测 3.5b）：只对**列表项内部的内容段落**调用 `updateBlock`：

1. `getChildBlocks(itemID)` 取第一个 `type==="p"` 的内容段落 ID（本次 `20261207103150-u4ql5vf`）。
2. `updateBlock {id: contentParaID, dataType:"markdown", data:"spike task edited via paragraph"}`。
3. 结果：段落内容更新，列表项 ID 不变，进展子块**保留**，列表项的 `custom-todo-*` 自定义属性也**保留**（控制实验验证）；列表项 markdown 变为：

```
- [X] spike task edited via paragraph

  progress child kept?
```

- 同时 `blocks.content` 变成 `" spike task edited via paragraphprogress child kept?"`（子块文本无分隔符拼接），再次说明不能直接拿 `content` 当标题。

## 3. 跨文档移动与删除

### 3.1 单项目列表容器移动到目标文档

- 前置确认：任务所在列表块下 `COUNT(*)`（`type='i'`）= **1**，即单项目列表。
- `moveBlock {id: listID, parentID: dayAfterDocID}` 返回 `{"code":0,"msg":"","data":null}`。
- 移动后：

| 块 | 移动前 root_id | 移动后 root_id | 移动后 parent_id | ID 是否不变 |
|---|---|---|---|---|
| 列表块 `l` | 今天 doc | 后天 doc | 后天 doc | 是 |
| 列表项 `i` | 今天 doc | 后天 doc | 原列表块 | 是 |

- 列表项（含其子块）随列表容器一起移动；`box` 不变，`path`/`hpath` 指向新文档。
- 控制实验（单独验证）：移动前给列表项设 `custom-todo="1"`/`custom-todo-start`，移动后 `getBlockAttrs` 仍完整读回——**`moveBlock` 移动列表容器或列表项都保留自定义属性**。

### 3.2 共享列表拆分

- `appendBlock {parentID: todayDocID, data:"- [ ] A\n- [ ] B"}`：
  - 返回 **1 个列表块 `l`**（`markdown = "- [ ] A\n- [ ] B"`），其下 **2 个列表项 `i`**（`A`、`B`，`content` 分别为 `" A"`、`" B"`）。
- 在目标日记 `appendBlock "- [ ] placeholder"` 得到目标列表块 `20261207103213-qmzm829` 与占位列表项。
- `moveBlock {id: itemA_ID, parentID: targetListID}` 返回 `{"code":0,"msg":"","data":null}`；随后 `deleteBlock {id: placeholderItemID}` 成功。
- 结果：A 的 ID **不变**，`parent_id` 变为目标列表块、`root_id` 变为目标文档；B 的 ID 与父列表**不变**，仍在原文档；目标列表最终只剩 A。

### 3.3 `deleteBlock` 级联删除

- 给 A 追加段落子块 `log line for A` 并设 `custom-todo-log=1`。
- `deleteBlock {id: itemA_ID}` 返回：

```json
{"code":0,"msg":"","data":[{"timestamp":0,"doOperations":[{
  "action":"delete","id":"<itemID>","data":null,"rootID":"","parentID":"",...
}],"undoOperations":null}]}
```

- 删除后 SQL 中任务列表项与进展子块**都不存在**：`deleteBlock` **级联删除子块**，无需先删进展。
- 目标列表被清空（`getChildBlocks(targetListID)` 返回空数组）。

## 4. SQL 索引延迟（探测中发现的运行时特性）

对同一内核（启动完成后、稳定运行状态）反复测量「写操作完成 → `/api/query/sql` 可见」的延迟：

| 写操作 | SQL 可见延迟（3 次/2 次测量） |
|---|---|
| `appendBlock` 后按 ID 查 `blocks` | 1.37–1.85s |
| `setBlockAttrs` 后查 `attributes` | 2.99–3.00s |
| `updateTaskListItemMarker` 后 `blocks.markdown` 反映新 marker | 3.05s |
| `appendBlock` 后立即 `getChildBlocks` | ~60ms（立即） |

- `blocks`/`attributes` 是异步索引，刚写完立刻 SQL 查询会查不到或读到旧值；探测脚本因此对所有 SQL 断言加了轮询。
- 对插件的影响：写后立即用 SQL 刷新看板会短暂读到旧数据；`getChildBlocks`、`getBlockAttrs` 不受影响（立即返回）。

## 5. 与设计文档的差异 / 需要裁决的点

> 按 Task 1 约定：不修改设计与产品代码，仅记录，交由控制方裁决。

### 5.1 `updateBlock` 重写列表项会删除进展子块并丢失自定义属性（设计 9.3「标题编辑」需要改）

- 现状设计：详情抽屉标题通过 `updateBlock` 重写 `- [marker] 标题`。
- 实测（两组独立实验）：
  1. 该调用会把列表项的子块（`custom-todo-log` 进展段落）全部删除，违反「进展以子块保留」的目标（§7.4 / G4）。
  2. 该调用会把列表项上的 `custom-todo-*` 自定义属性（IAL）**全部清除**（`getBlockAttrs` 只剩 `id/updated`）。这意味着标题编辑后任务会从看板"消失"（`custom-todo` 不再存在），影响比子块丢失更严重。
- 已验证的替代路径：`getChildBlocks(itemID)` 取第一个 `p` 内容段落 → `updateBlock` 只更新该段落；列表项 ID、进展子块、`custom-todo-*` 属性、勾选 marker 均保留（控制实验验证）。建议设计改为该路径（或明确风险并改用其他 API/编辑后重写属性）。

### 5.2 勾选状态在 `blocks.markdown` 中是大写 `[X]`（设计 7.3 需澄清）

- 设计写的是 marker `"x"`；API 入参确实可用 `"x"`，但落库/markdown/DOM 为 `[X]` / `data-task="X"`。
- 影响：从 `blocks.markdown` 检测 marker 时必须大小写不敏感；对账逻辑不要按小写精确匹配。

### 5.3 任务标题不能直接取 `blocks.content`（设计 7.2 需澄清）

- 实测 `blocks.content`：任务项为 `" spike task"`（带前导空格）；有子块时是 `" 标题progress child..."`（无分隔符拼接）。
- 安全做法：取 `blocks.markdown` 第一行并去掉 `- [ ] ` / `- [X] ` 前缀；或取 `getChildBlocks` 的第一个段落块内容。

### 5.4 SQL 索引延迟（设计 7.5 / 8.4 / 11 需考虑）

- 写后立即 SQL 可能读不到新块/新属性（约 1.5–3s）。
- 影响：
  - 设计 8.4「appendBlock 后用 SQL 找列表项」在刚写完时可能失败——应优先用 `getChildBlocks`（已验证立即生效）。
  - 看板/任务条写后刷新若只依赖 SQL，可能短暂显示旧状态；建议写后使用返回的 transaction / `getBlockAttrs`，或对 SQL 刷新做短重试/延迟。
- 设计 §11 的 800ms 防抖可能仍早于索引可见时间（实测 ~3s），需要评估。

### 5.5 `createDocWithMd` 不幂等，hpath 查询需过滤 `type='d'`（设计 8.2 需强调）

- 同一 hpath 调用两次会得到两个文档（同 hpath），不会复用；重复保护必须显式做（设计已描述"属性 + hPath 双重检查"，此处确认必要）。
- SQL 中**子块会继承所属文档的 `hpath`**：`SELECT ... WHERE hpath='<doc hpath>'` 会命中该文档下所有块；按 hpath 找日记文档必须加 `type='d'`（或按 `path` 精确匹配）。
- `createDailyNote` 复用已有同 hpath 文档时**不会补写** `custom-dailynote-YYYYMMDD`；只有"新建"时才写。若依赖该属性识别日记，建议调用后再幂等 `setBlockAttrs` 一次。

## 6. 已确认符合设计的关键点

- 今天日记：`createDailyNote` 幂等、自动带 `custom-dailynote-YYYYMMDD`、hpath 与模板渲染一致。
- 非今天日记：`createDocWithMd` 返回字符串 ID、hpath 与渲染一致、`setBlockAttrs` 可写 `custom-dailynote-*` 并能按属性名 SQL 查回。
- `createDailyNote` 不支持 `date` 参数（与设计 8.2 的非今天路径一致）。
- `appendBlock("- [ ] x")` 返回列表块 `l`；用 `getChildBlocks` 稳定解析列表项 `i`（设计 7.1 / 8.4 的假设成立）。
- `blocks.markdown` 未勾选格式为 `- [ ] text`。
- 改期两条路径均可行：单项目列表容器直接移动；共享列表通过目标临时列表 + 移入列表项 + 删除占位项。块 ID 与 `custom-todo-*` 自定义属性均保持不变。
- `deleteBlock` 级联删除子块。

## 7. 未验证 / 限制

- 日记模板应用：测试笔记本 `dailyNoteTemplatePath` 为空，未验证 `createDailyNote` 应用模板的效果（Task 1 brief 未要求）。
- 前端行为（`loaded-protyle-static` / `switch-protyle` 注入、WS `transactions`、多窗口）不在 Task 1 范围。
- 插件样板/热重载兼容性不在 Task 1 范围。
- 探测使用独立 kernel 实例（端口 6807）而非桌面版 6806；内核二进制与版本相同，但桌面版特有的 `--attach-ui` 生命周期行为未覆盖。
