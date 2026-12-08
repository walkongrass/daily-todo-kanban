# 任务标题支持行首块级 Markdown（2026-12-08）

## 背景与目标

任务标题此前拒绝行首块级 Markdown（`1. `、`- `、`# `、`> ` 等），与描述的行为不一致。目标是让标题可以包含这些前缀且文档结构保持正确，同时 UI 只展示用户原文。

## 内核探测结论（SiYuan 3.8.12）

隔离工作区探测，测试文档已删除：

| 写入 | 结果 |
|---|---|
| `- [ ] 1. foo` / `- [ ] - foo` / `- [ ] # foo` / `- [ ] > foo` | 标题被解析成嵌套列表/标题/引用子块，任务项没有内容段落 |
| `- [ ] 1\. foo` 等转义写法 | 标题保持普通段落，任务项 markdown 保留 `1\.` |
| `updateBlock` 内容段落写 `1\. foo` | 段落保持 `p`，任务项 markdown 变为 `- [ ] 1\. foo` |
| `updateBlock` 内容段落写未转义 `1. foo` | 内容段落变成列表块 |

## 方案

与任务描述一致：写入时对行首块级标记做反斜杠转义，读回时窄还原。

- 标题规范化：换行折叠为空格、重复空白折叠、trim；空标题仍抛 `TaskValidationError`；不再拒绝块级标记。
- 写入路径统一转义：
  - `createTask`：追加 `- [ ] 转义后的标题`；
  - `updateTaskTitle`：更新内容段落时写入转义后的标题；
  - `dailyNote.ts` 移动失败后的重建：追加 `- [${marker}] 转义后的标题`。
- `parseTaskTitle`：去掉 `- [ ]`/`- [X]` 前缀并 trim 后调用 `unescapeBlockMarkdownLine`，仅当反斜杠后的内容确实是块级标记时剥离。
- 返回给 UI/store 的 `task.title` 始终是原文；`resolveAppendedItemId` 的标题匹配因解析已还原而保持一致。

## 非目标

- 不修复外部手工创建、首子块已不是段落的任务；其改名仍按既有逻辑报错。
- 不改变标题输入框、展示或筛选行为。

## 影响文件

- `src/model/taskActions.ts`（`normalizeTitle`、`createTask`、`updateTaskTitle`）
- `src/model/tasks.ts`（`parseTaskTitle`）
- `src/model/dailyNote.ts`（重建追加行）
- 对应测试与既有设计规范 7.3/7.4 的标题说明。
