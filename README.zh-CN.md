# 日记任务看板

**V1.5.10** · 需要思源 3.8.3 或更高版本（桌面端 / 浏览器桌面 / 手机 App）

把散落在各天日记里的原生任务汇总成一个看板。任务仍是日记中的 `- [ ]` 列表项，
描述和进展是任务下的普通子段落；停用插件后文档依然可读。

> 安装：设置 → 集市 → 插件，搜索「日记任务看板」安装并启用；首次启用请在插件设置中选择日记笔记本。
>
> **打开入口**：安装并启用后，点击顶部栏右侧的「日记任务看板」图标即可打开看板；也可以在命令面板（Alt+Shift+P，macOS 为 Option+Shift+P）搜索「打开任务看板」。

## 微信赞赏

如果这个插件对你有帮助，欢迎扫码赞赏支持。

![微信赞赏码](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/wechat-reward.png)

## 功能

- **四列看板 + 会议列**：未开始 / 进行中 / 已完成 / 已取消，拖拽或勾选改状态；已取消列默认折叠为窄条；配置日历后左侧增加会议列。
- **会议日历（CalDAV，只读同步）**：会议只读同步到会议列与对应日期的日记，同步范围可配置（过去 N 天 + 未来 N 天）；钉钉填 `https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/`，其他服务填其 CalDAV 地址；账号密码只保存在本机。会议可写结论与行动项，行动项可转为任务。
- **历史会议**：会议列列头入口可打开任意过去已记录在日记里的会议（不受同步窗口限制）：按日期倒序分组、标题搜索、每次 20 场加载更多；点条目补写或修改结论。
- **任务详情 + Markdown 富文本**：标题、描述、起止日期、状态、优先级、提醒与 0–100 进度；描述与进展为 Markdown 编辑器（工具栏、图片上传 / 粘贴 / 拖入、编辑｜预览切换）。
- **进度联动**：拖到 100% 自动完成；低于 100% 回到进行中；已完成任务仍可拖回。
- **最近完成置顶区**：已完成列顶部默认展开近 7 天「最近完成」，按完成时间倒序；任何方式完成任务都会自动展开、置顶高亮并滚入视区，可撤销。
- **月分组与列展示**：已完成 / 已取消按开始月份分组，默认折叠；未开始 / 进行中列可切换「全部展示 / 按优先级 / 按开始日期 / 按到期日期」，每列独立记忆。
- **时间线视图**：任务与会议按开始日期排在蛇形时间线上，同一天的任务聚合展开；右侧年份索引；支持全部 / 今天 / 本周 / 逾期筛选和「今天」跳转。
- **原生存储**：任务存放在开始日期对应的日记里，可搜索、可导出，不依赖私有数据库。
- **快速新建**：新建任务弹窗打开即聚焦标题，可设置描述、起止日期、提醒与优先级。
- **到期提醒**：看板卡片、跨日任务条与时间线卡片显示到期提醒铃铛，打开任务即消失；桌面端支持系统通知。
- **一键导出**：全部任务或指定年月范围导出为自包含 zip（Markdown + 可直接双击的 HTML 分享页 + `assets/` 下的附件）；可设置进展顺序与是否包含自动记录。
- **跨日任务条与月份汇总**：日记正文上方列出覆盖当天的任务，勾选即写回源日记；命令「打开本月笔记」把当月日记嵌入上一层父文档。
- **筛选与搜索**：今天 / 本周 / 逾期、优先级、标题搜索；中英文界面。

## 手机端（Android / iOS）

在手机端集市安装并启用后，主菜单「插件」区会出现「日记任务看板」入口，点开为全屏看板。

- **三种版式**：纵向分组（默认）、横向分页、时间线；右上角按钮循环切换，版式按设备记忆。
- **触屏操作**：点卡片看详情；点左侧圆圈完成 / 恢复；长按卡片可移动到其他状态或编辑日期；右下角＋号新建任务。
- **会议与历史会议**：会议分组保留同步状态与「立即同步」；分组标题旁有「历史会议」入口。
- **平台限制**：提醒仅在应用打开时站内出现，系统通知不可用；应用挂起后没有后台同步——打开看板时会同步。

## 截图

看板与会议列：会议列展示今日与未来会议、今日待补 / 历史待补与「历史会议」入口；已完成列顶部是近 7 天「最近完成」置顶区。

![看板与会议列](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/kanban-board.png)

历史会议：按日期倒序浏览全部过去会议，标题搜索、状态徽标与加载更多。

![历史会议](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/meeting-history.png)

任务详情：Markdown 富文本描述与进展——工具栏、图片嵌入与编辑｜预览切换。

![任务详情](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/task-detail.png)

会议详情：会议结论采用同款 Markdown 富文本编辑器，行动项可转为任务。

![会议详情](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/meeting-conclusion.png)

时间线视图：任务与会议按日期排列，同一天多任务聚合，右侧年份索引。

![时间线视图](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/timeline-view.png)

一键导出：全部或指定年月范围，打包 Markdown、HTML 分享页与附件。

![导出弹窗](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/export-dialog.png)

新建任务：打开即聚焦标题，可设置描述、起止日期、提醒与优先级。

![新建任务](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/create-task.png)

日记中的原生任务、跨日任务条与会议记录。

![跨日任务条](https://gcore.jsdelivr.net/gh/walkongrass/daily-todo-kanban@1.5.10/images/daily-note-strip.png)

## 版本更新

各版本的更新说明见 [Releases](https://github.com/walkongrass/daily-todo-kanban/releases)。

## License

本项目以 **GPL-3.0-only** 协议开源，详见 [LICENSE](LICENSE)。可自由使用、修改与分发；衍生作品需同样以 GPL-3.0 开源。
