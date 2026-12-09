# 优先级名称自定义（2026-12-09）

## 背景与目标

优先级固定为 P0 高 / P1 中 / P2 低。用户希望在保留三档结构和现有排序、筛选、色条的前提下，把三个档位改成自己的叫法（例如 紧急 / 高 / 普通）。

## 方案

- `Settings` 增加 `priorityLabels: Record<"0" | "1" | "2", string>`，默认全部空串。
- 空串回退到 i18n 的 `priority0` / `priority1` / `priority2`；设置面板提供三个输入框，保存时 trim 并限制 20 字符。
- 数据模型不变：任务仍存 `custom-todo-priority = "0" | "1" | "2"`，排序、筛选、卡片色条、旧数据兼容都不受影响。
- 显示统一走 `formatPriorityLabel(priority, custom, fallback?)`：
  - 自定义名称优先；
  - 否则用本地化默认名称；
  - 时间线紧凑徽标传入 `P{priority}` 作为 fallback，未自定义时保持原样。
- 覆盖显示点：卡片、详情下拉、创建弹窗、看板优先级筛选、默认优先级设置下拉、跨日任务条、时间线日卡片与展开层。
- 设置保存时走 `normalizeSettings`，确保 trim、长度上限和非法值回退。

## 非目标

- 不增加或删除档位，不改变 P0/P1/P2 的排序、筛选和颜色。
- 不做每任务自由文本优先级。
- 不改变已有 `settings.json` 的读取；缺失 `priorityLabels` 时按空串处理。

## 影响文件

- `src/model/settings.ts`：`PriorityLabels`、默认值、归一化。
- `src/i18n.ts`：`formatPriorityLabel`。
- `src/index.ts`：设置面板的三个名称输入框、默认优先级下拉、保存归一化。
- `src/ui/TaskCard.svelte`、`TaskDetail.svelte`、`CreateTaskDialog.svelte`、`KanbanBoard.svelte`、`Strip.svelte`、`TimelineView.svelte`、`TimelineDayPopover.svelte`：读取 `settingsStore` 展示名称。
- `i18n/zh_CN.json`、`i18n/en_US.json`：`settingsPriorityLabels`、`settingsPriorityLabelsDesc`。
- 对应测试：settings、i18n、六个显示组件。

## 验收

- 设置里改名并保存后，看板、详情、创建弹窗、筛选、跨日条、时间线立即显示新名称。
- 留空恢复本地化默认名称；超过 20 字符被截断；旧设置文件正常加载。
- 全量测试、`tsc`、`svelte-check` 通过；部署到 SiYuan 工作空间后真机验证。
