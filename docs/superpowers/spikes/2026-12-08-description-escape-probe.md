# 描述行首块级 Markdown 转义验证（2026-12-08）

- 问题：任务描述必须始终是一个 `p` 块；用户输入的行首块级标记（如 `1. `、`- `）会被内核解析成独立块。能否用反斜杠转义让整段仍留在同一个段落？
- 内核：SiYuan 3.8.12；工作空间 `~/SiYuan`（与桌面版当前工作空间隔离），测试笔记本 `Todo Plugin Test`；探测结束后已删除测试文档并停止探测内核。
- 方法：`SiYuan-Kernel serve --port 6807 -w /Users/apple/SiYuan`，通过 HTTP API 在列表项下 `appendBlock` / `updateBlock` 各种转义写法，比较 `getChildBlocks`、`getBlockKramdown` 与 SQL `blocks.markdown`。

## 结果

| 输入（`appendBlock` markdown） | 块类型 | 读回 markdown |
|---|---|---|
| `1. 项目中心`（未转义，对照） | `l`（有序列表） | `1. 项目中心` |
| `1\. 项目中心` | `p` | `1\. 项目中心` |
| `1\) 括号编号` | `p` | `1\) 括号编号` |
| `\- 项目` / `\# 标题` / `\> 引用` | `p` | 保留反斜杠 |
| `` \```js `` / `\~~~` | `p` | 保留反斜杠 |
| `\| a \| b \|` | `p` | 保留反斜杠 |
| `\<div>x</div>` / `\<!-- comment -->` | `p` | 保留反斜杠 |
| `\===` / `\- - -` | `p` | 保留反斜杠 |
| `\$\$` | `p` | 保留反斜杠 |

- 单换行保留在同一段落：`第一行\n1\. 第二行编号` 仍是一个 `p`，markdown 保留换行与反斜杠。
- `updateBlock` 对已标记 `custom-todo-desc=1` 的段落写入 `1\. 更新后的编号描述\n第二行`：块 ID 不变、类型保持 `p`、`blocks.markdown` 保留转义；块属性仍按已知行为被清空，需要重新写 `custom-todo-desc=1`。
- 对照：`updateBlock` 写入未转义的 `1. 未转义更新` 会把该段落变成 `l` 块（同一 ID、类型改变，并产生列表项子块），确认必须转义。

## 标题/列表项补充探测

同一内核、同一测试笔记本，测试文档已删除：

| 追加 / 更新内容 | 结果 |
|---|---|
| `- [ ] 1. ordered title` | 列表项子块是 `l`（嵌套有序列表），没有内容段落 |
| `- [ ] - bullet title` / `- [ ] # heading title` / `- [ ] > quote title` | 子块分别是 `l` / `h` / `b`，没有内容段落 |
| `- [ ] 1\. ordered escaped title` 等转义写法 | 子块是 `p`，任务项 markdown 保留 `1\.` |
| `updateBlock` 内容段落写 `1\. renamed escaped` | 内容段落保持 `p`，任务项 markdown 变为 `- [ ] 1\. renamed escaped` |
| `updateBlock` 内容段落写未转义 `1. renamed unescaped` | 内容段落变成 `l`，任务项 markdown 变为 `- [ ] 1. renamed unescaped` |

## 结论

- 保存描述前对每一行做行首转义：有序标记转义数字后的 `.`/`)`（`1.`→`1\.`，反斜杠在数字前不是 CommonMark 转义），其余块级标记在行首加 `\`。
- 标题写入同样转义：新建 `- [ ] <转义标题>`、改名写内容段落、重建追加行；否则任务项没有内容段落，后续改名会失败。
- 加载器读取 `blocks.markdown` 后按行还原转义（仅当存储行恰好是该转义函数的输出时剥离），描述用 `loadTasks`、标题用 `parseTaskTitle` 还原，UI 与看板只接触用户原文。
- 兼容性：`plugin.json` 的 `minAppVersion` 是 3.8.3，本次探测在 3.8.12 完成。转义/还原依赖 CommonMark 反斜杠转义；若旧内核序列化不同，还原是空操作、保存时会重新转义。尚未在 3.8.3 实机复测。
