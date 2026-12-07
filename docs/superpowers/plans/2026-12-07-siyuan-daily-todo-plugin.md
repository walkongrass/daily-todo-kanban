# 思源日记任务看板插件实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建一个思源笔记插件：任务以原生任务列表项存放在各天 daily note 中，由一个全屏看板统一管理，跨天任务在覆盖到的每一天的日记里以虚拟任务条呈现。

**Architecture:** 任务块是 daily note 里的原生任务列表项，元数据写在 `custom-todo-*` 块属性上；插件通过内核 HTTP API 读写块与属性。看板是自定义标签页；跨日任务条由插件在编辑器标题与正文之间注入，不写入文档。开始日期以任务所在日记为准，改期通过移动块所在列表/列表项完成。

**Tech Stack:** TypeScript、Svelte 5、Vite、Vitest、jsdom、`siyuan` 类型包、dayjs。目标思源 3.8.3。

**Spec:** `docs/superpowers/specs/2026-12-07-siyuan-daily-todo-plugin-design.md`

## Global Constraints

- 目标应用版本：思源 3.8.3；`plugin.json` 的 `minAppVersion` 必须是 `"3.8.3"`。
- 插件名（也是开发目录软链名）：`siyuan-plugin-daily-todo`。
- v1 只管理**一个**日记笔记本（设置项 `dailyNoteNotebook`）；任务块必须位于该笔记本的日记文档中，否则不加载、不修改。
- 任务块必须是 `blocks.type === "i"` 且 markdown 带 task list marker；任务的权威 ID 是列表项块的 ID，不是外层列表块。
- 块属性名和值必须完全一致：`custom-todo`（`"1"` 受管 / `"0"` 已解除）、`custom-todo-start`、`custom-todo-end`、`custom-todo-status`（`todo`/`doing`/`done`/`cancelled`）、`custom-todo-priority`（`"0"`/`"1"`/`"2"`）、`custom-todo-progress`（`"0"`–`"100"` 整数）、`custom-todo-created`、`custom-todo-log`（`"1"`）、`custom-todo-desc`（描述段落上的 `"1"`）。
- 日期只用 `YYYY-MM-DD` 字符串（本地时区）；写入 marker 用 `" "` 与 `"x"`，但从 `blocks.markdown` 读取时必须大小写不敏感（内核落库为 `[X]`）。
- 任务标题取 `blocks.markdown` 第一行去前缀，**不得**用 `blocks.content`（带前导空格且拼接子块文本）。
- 标题编辑只更新列表项的内层内容段落（`getChildBlocks` → 第一个 `p` → `updateBlock(段落ID, 标题)`）；**绝不**对列表项本身调用 `updateBlock`（会删进展子块并清空 `custom-todo-*`）。描述编辑更新带 `custom-todo-desc=1` 的独立段落，且**必须在 `updateBlock` 后重写 `custom-todo-desc=1`**（内核实测会清空块属性）。
- 描述是任务下可选的单个段落子块，允许多行（同一 `p` 块内 `\n`）；空描述删除该段落。描述按纯文本规范化（删空行、去行尾空白），并拒绝行首块级 Markdown（列表/标题/引用/代码/表格/有序列表），否则内核会拆块。
- 进度是 0–100 整数：`done` 固定 100；切到 `todo` 重置 0；`doing`/`cancelled` 保留手动值；文档勾选/取消勾选对账时分别置 100/0。
- 拖拽/详情改状态时：改到 `done` 把结束日期改为今天；改到 `done`/`doing` 时若开始日期晚于今天，先把开始日期改为今天并移动到今天日记，再写状态/marker/进度。移动可能改变任务 ID，调用方必须移除旧 ID 并重指详情。文档里直接勾选只对账状态/进度，不改日期。
- SQL 索引有 1.5–3s 延迟：写后立即读取用 `getChildBlocks`/`getBlockAttrs`；看板写后用返回值乐观更新，约 3.5s 后再用 SQL 对账。描述读取是 SQL（带显式 LIMIT），保存后乐观更新；描述的即时枚举用 `getChildBlocks` + `getBlockAttrs`。
- 所有无界 SQL SELECT 必须显式 `LIMIT 1000000`（或分页合并）：内核 `/api/query/sql` 会给无 LIMIT 的 SELECT 自动追加搜索条数上限（默认 64），十几个任务后就会静默截断属性/日志，导致状态/优先级被重置或任务消失。
- 任务所在日记的日期是开始日期的真源；`custom-todo-start` 是同步投影。
- 今天的日记用 `/api/filetree/createDailyNote`，调用后始终补写 `custom-dailynote-YYYYMMDD`（复用旧文档时内核不补）；非今天用路径模板 + `getIDsByHPath` 查重 + `/api/filetree/createDocWithMd` + 属性。`createDocWithMd` 非幂等。
- 跨日任务只做虚拟任务条，绝不向文档写嵌入块或影子块。
- 默认不自动接管日记里的复选框；自动接管只处理不存在 `custom-todo` 属性的任务列表项。
- 所有 UI 文案来自 `i18n/zh_CN.json` 与 `i18n/en_US.json`；组件不得使用 `{@html}` 渲染任务标题或进展文本。
- 每个 commit 消息末尾加：`Co-Authored-By: Claude Code <noreply@anthropic.com>`。

## Review Focus

以下五类输入/失败模式最容易被实现者忽略，且会直接破坏用户数据或交互；每个都在对应任务的测试里固定：

1. **不支持的日记路径模板表达式**（如 `{{now | WeekdayCN}}`、`date_modify`）：必须抛错并给出模板原文，不能生成错误路径或静默创建文档。→ Task 3 测试。
2. **文档复选框与状态属性不一致**（用户在文档里勾选/取消）：加载时必须对账出正确状态并只回写必要属性。→ Task 5 测试。
3. **共享列表里的任务改期**：只能移动目标任务项，不能带走同列表的兄弟任务；临时占位项必须清理。→ Task 8 测试。
4. **同一天重复创建日记**：已有日记必须被属性或 hPath 找到，不能创建第二份。→ Task 7 测试。
5. **畸形受管块**（不是任务列表项、属性缺失/非法、不在日记里）：加载器要跳过或按规则修复，不能调用 marker API 反复报错。→ Task 6 测试。

---

## File Structure

```
siyuan-plugin-daily-todo/
  plugin.json                     # 插件清单；name/minAppVersion/展示名
  icon.png preview.png            # 占位资源，最终品牌后换
  README.md README.zh-CN.md       # 使用说明
  i18n/zh_CN.json en_US.json      # 全部 UI 文案
  package.json tsconfig.json svelte.config.js
  vite.config.ts vitest.config.ts
  scripts/make_dev_link.js        # dev/ 软链到思源插件目录
  src/
    index.ts                      # Plugin 生命周期、设置面板、入口、事件
    api.ts                        # kernel HTTP 传输层 + 类型化端点
    i18n.ts                       # setMessages/t，供 Svelte 组件使用
    strip.ts                      # protyle 事件 → 跨日任务条注入/清理
    index.scss                    # 看板与任务条样式
    model/
      errors.ts                   # TaskValidationError 等共享错误
      dates.ts                    # 日期工具、Go layout、路径模板、日记属性
      tasks.ts                    # Task 类型、解析/对账/筛选/排序、加载器
      dailyNote.ts                # 日记查找/创建、块移动、box 查询
      taskActions.ts              # 任务 CRUD 与状态/日期变更
      logs.ts                     # 进展块读取/追加
      settings.ts                 # 设置默认值/归一化/探测/持久化/store
    stores/
      taskStore.ts                # 任务共享状态、刷新与防抖
    ui/
      KanbanTab.svelte            # 容器：store + 动作 + 弹窗/抽屉状态
      KanbanBoard.svelte          # 纯展示看板：四列、筛选条、拖拽
      TaskCard.svelte             # 卡片
      CreateTaskDialog.svelte     # 新建任务表单
      TaskDetail.svelte           # 详情抽屉：字段、进展、解除/删除
      Strip.svelte                # 跨日任务条（纯展示）
      StripHost.svelte            # 订阅 taskState 的跨日任务条容器
  tests/
    setup.ts
    api.test.ts
    model/dates.test.ts
    model/tasks.test.ts
    model/taskLoader.test.ts
    model/dailyNote.test.ts
    model/taskMove.test.ts
    model/taskActions.test.ts
    model/logs.test.ts
    model/settings.test.ts
    stores/taskStore.test.ts
    ui/KanbanBoard.test.ts
    ui/CreateTaskDialog.test.ts
    ui/TaskDetail.test.ts
    ui/Strip.test.ts
    strip.test.ts
```

职责边界：`model/` 只做数据和内核调用，不碰 DOM/Svelte；`ui/` 是纯展示组件，通过 props 回调与外部通信；`KanbanTab.svelte` 是唯一把 store、动作、弹窗串起来的容器；`index.ts` 负责插件生命周期和思源事件。

---

### Task 1: 内核行为验证 spike（不保留产品代码）

**Files:**
- Create: `docs/superpowers/spikes/2026-12-07-kernel-probe-findings.md`
- Temporary (not committed): `/tmp/todo-plugin-kernel-probe.mjs`

**Interfaces:**
- Consumes: 无。
- Produces: 一份 findings 文档，确认/修正后续任务依赖的内核行为。

- [ ] **Step 1: 初始化仓库并启动思源**

在项目根目录 `git init`（后续任务共用这个仓库）。运行 `open -a SiYuan`，等待 `curl -s -o /dev/null -w "%{http_code}" -X POST http://127.0.0.1:6806/api/system/version -H "Content-Type: application/json" -d '{}'` 返回 200。从 `~/SiYuan/conf/conf.json` 读取 `api.token`。

写 `/tmp/todo-plugin-kernel-probe.mjs`，用 Node 全局 `fetch` 调内核 API，按下面顺序探测；脚本可通过 `SIYUAN_TOKEN` 环境变量或直接读 conf 文件拿 token。测试笔记本名固定为 `Todo Plugin Test`。

- [ ] **Step 2: 探测日记创建与路径**

在脚本里依次执行并打印结果：

1. `lsNotebooks` 找 `Todo Plugin Test`；没有则 `createNotebook`。
2. `getNotebookConf`；若 `conf.dailyNoteSavePath` 为空，用 `setNotebookConf` 设为 `/daily note/{{now | date "2006/01"}}/{{now | date "2006-01-02"}}`（发送完整 conf）。
3. 调两次 `createDailyNote {notebook}`，记录两次返回的 `data.id` 是否相同。
4. 用 SQL `SELECT id,hpath,path FROM blocks WHERE id='<今日日记id>'` 取实际 hpath；在脚本里用最小实现渲染今天的模板，和 hpath 比较是否一致。
5. 对明天日期：按渲染路径调 `createDocWithMd {notebook,path,markdown:""}`，记录返回的 `data` 是字符串 ID 还是对象；再 `setBlockAttrs` 设 `custom-dailynote-YYYYMMDD`，用 SQL 按属性名查回来。
6. 额外测试：给 `createDailyNote` 传 `date:"<后天>"`，记录 3.8.3 是否接受该参数（接受则记录返回，忽略则记录无效果）。

- [ ] **Step 3: 探测任务块与 marker**

1. 对今天的日记调 `appendBlock {parentID: docID, dataType:"markdown", data:"- [ ] spike task"}`；打印 `data[0].doOperations[0]`，记录返回 ID 对应 `blocks.type` 是 `l` 还是 `i`。
2. 若是 `l`，调 `getChildBlocks {id:listID}`，取第一个 `type==="i"` 的 ID。
3. `setBlockAttrs` 给列表项设 `custom-todo=1` 等属性；`getBlockAttrs` 读回；SQL 查 `blocks.markdown`，记录它是否包含 `- [ ] spike task`。
4. 调 `updateTaskListItemMarker {id, marker:"x"}`；再查 `blocks.markdown`，记录格式；再设回 `" "`。
5. `updateBlock {id, dataType:"markdown", data:"- [x] spike task edited"}`；确认标题更新、子块（如果先加了一个进展段）是否保留。

- [ ] **Step 4: 探测跨文档移动与删除**

1. 建后天的日记；取任务列表项所在列表块，确认列表内只有这一个列表项（SQL 查 `COUNT(*)`）。
2. `moveBlock {id: listID, parentID: 后天docID}`；SQL 确认任务列表项的 `root_id` 改变、列表项 ID 不变。
3. 造共享列表：`appendBlock` 一条 markdown `- [ ] A\n- [ ] B`，记录它变成几个列表块、几个列表项；在目标日记 append `- [ ] placeholder` 得到目标列表块；`moveBlock {id: A的列表项ID, parentID: 目标列表块ID}`；删除 placeholder 列表项；确认 A 移动、B 留在原列表、A 的 ID 不变。
4. 给 A 追加一个段落子块并设 `custom-todo-log=1`；`deleteBlock {id:A}`；SQL 查 A 与子块是否都消失。
5. 记录每种调用的返回结构和副作用。

- [ ] **Step 5: 写 findings 并提交**

把观察写入 `docs/superpowers/spikes/2026-12-07-kernel-probe-findings.md`，至少包含：

- `createDailyNote` 两次是否幂等；是否接受 `date` 参数；
- 模板渲染路径与内核 hpath 是否一致；
- `createDocWithMd` 返回形态；
- `appendBlock("- [ ] x")` 返回列表块还是列表项；如何稳定拿到列表项 ID；
- `blocks.markdown` 中复选框的格式；
- `moveBlock` 列表容器/列表项的结果；共享列表拆分是否可行；ID 是否保持；
- `deleteBlock` 是否级联删除子块。

若某项与设计不符，停止后续任务，更新设计文档并告知用户后再继续。删除 `/tmp/todo-plugin-kernel-probe.mjs`（不提交）。

```bash
git add docs/superpowers/specs/2026-12-07-siyuan-daily-todo-plugin-design.md \
        docs/superpowers/plans/2026-12-07-siyuan-daily-todo-plugin.md \
        docs/superpowers/spikes/2026-12-07-kernel-probe-findings.md
git commit -m "docs: add design, implementation plan and kernel probe findings" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: 项目脚手架与可加载插件

**Files:**
- Create: `.gitignore`、`package.json`、`tsconfig.json`、`svelte.config.js`、`vite.config.ts`、`vitest.config.ts`、`plugin.json`、`i18n/zh_CN.json`、`i18n/en_US.json`、`scripts/make_dev_link.js`、`icon.png`、`preview.png`、`README.md`、`README.zh-CN.md`、`src/index.ts`、`src/index.scss`、`src/i18n.ts`、`tests/setup.ts`

**Interfaces:**
- Consumes: Task 1 的 findings。
- Produces: `pnpm build` 产出 `dist/` 与 `package.zip`；`pnpm test` 可运行；插件能在 3.8.3 加载。

- [ ] **Step 1: 初始化依赖**

（仓库已在 Task 1 初始化。）

```bash
cd /Users/apple/workspace/claude/siyuan/todo-plugin
npm install -g pnpm@11
```

写 `.gitignore`：

```
node_modules/
dist/
dev/
package.zip
.DS_Store
*.log
*.swp
```

写 `package.json`（版本按样板；`pnpm add -D` 补齐测试依赖时可更新版本）：

```json
{
  "name": "siyuan-plugin-daily-todo",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "cross-env NODE_ENV=development vite build --watch",
    "build": "vite build",
    "make-link": "node --no-warnings ./scripts/make_dev_link.js",
    "test": "vitest run",
    "test:watch": "vitest",
    "check": "tsc --noEmit && svelte-check --tsconfig ./tsconfig.json"
  },
  "dependencies": {
    "dayjs": "^1.11.13"
  },
  "devDependencies": {
    "@sveltejs/vite-plugin-svelte": "^7.3.0",
    "@tsconfig/svelte": "^5.0.8",
    "@types/node": "^26.4.0",
    "cross-env": "^10.1.0",
    "siyuan": "1.2.9",
    "sass": "^1.103.1",
    "svelte": "^5.57.0",
    "svelte-check": "^4.7.6",
    "typescript": "^6.0.3",
    "vite": "^8.2.4",
    "vite-plugin-static-copy": "^4.1.1",
    "vite-plugin-zip-pack": "^1.2.4"
  }
}
```

```bash
pnpm install
pnpm add -D vitest jsdom @testing-library/svelte
```

- [ ] **Step 2: 写构建、类型与测试配置**

`tsconfig.json`：

```json
{
  "extends": "@tsconfig/svelte/tsconfig.json",
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "types": ["svelte", "node"],
    "baseUrl": ".",
    "paths": { "@/*": ["src/*"] },
    "verbatimModuleSyntax": true
  },
  "include": ["src/**/*.ts", "src/**/*.svelte", "tests/**/*.ts", "vite.config.ts", "vitest.config.ts"]
}
```

`svelte.config.js`：

```js
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
export default { preprocess: vitePreprocess() };
```

`vite.config.ts`：

```ts
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { viteStaticCopy } from "vite-plugin-static-copy";
import zipPack from "vite-plugin-zip-pack";

const isDev = process.env.NODE_ENV === "development";
const outDir = isDev ? "dev" : "dist";

export default defineConfig({
    resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
    plugins: [
        svelte(),
        viteStaticCopy({
            targets: [
                { src: "plugin.json", dest: "./" },
                { src: "icon.png", dest: "./" },
                { src: "preview.png", dest: "./" },
                { src: "README*.md", dest: "./" },
                { src: "i18n/*.json", dest: "./i18n" }
            ]
        })
    ],
    define: { "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "production") },
    build: {
        outDir,
        emptyOutDir: true,
        minify: !isDev,
        sourcemap: isDev ? "inline" : false,
        lib: {
            entry: resolve(import.meta.dirname, "src/index.ts"),
            formats: ["cjs"],
            fileName: () => "index.js",
            cssFileName: "index"
        },
        rollupOptions: {
            external: ["siyuan"],
            plugins: isDev ? [] : [zipPack({ inDir: "./dist", outDir: "./", outFileName: "package.zip" })]
        }
    }
});
```

`vitest.config.ts`：

```ts
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
    plugins: [svelte()],
    resolve: {
        alias: { "@": resolve(import.meta.dirname, "src") },
        conditions: ["browser"]
    },
    test: {
        environment: "jsdom",
        setupFiles: ["./tests/setup.ts"],
        include: ["tests/**/*.test.ts"]
    }
});
```

`tests/setup.ts`：

```ts
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/svelte";

afterEach(() => cleanup());
```

- [ ] **Step 3: 插件清单、文案、开发脚本与占位资源**

`plugin.json`：

```json
{
  "name": "siyuan-plugin-daily-todo",
  "author": "TODO",
  "url": "https://github.com/TODO/siyuan-plugin-daily-todo",
  "version": "0.1.0",
  "minAppVersion": "3.8.3",
  "kernels": ["windows", "linux", "darwin", "docker"],
  "backends": ["windows", "linux", "darwin", "docker"],
  "frontends": ["desktop", "browser-desktop", "desktop-window"],
  "disabledInPublish": true,
  "displayName": { "default": "Daily Todo Kanban", "zh-CN": "日记任务看板" },
  "description": {
    "default": "Manage tasks stored in daily notes with a kanban board.",
    "zh-CN": "用看板统一管理分散在各天日记里的任务。"
  },
  "readme": { "default": "README.md", "zh-CN": "README.zh-CN.md" },
  "icon": "icon.png",
  "preview": "preview.png",
  "keywords": ["todo", "task", "daily note", "kanban"]
}
```

`i18n/zh_CN.json` 至少包含（英文文件同 key，自行翻译）：

```json
{
  "openKanban": "打开任务看板",
  "adoptTask": "将当前块转为任务",
  "kanbanTitle": "日记任务看板",
  "topBarTitle": "日记任务看板",
  "newTask": "新建任务",
  "refresh": "刷新",
  "filterAll": "全部",
  "filterToday": "今天",
  "filterWeek": "本周",
  "filterOverdue": "逾期",
  "priorityAll": "全部优先级",
  "priority0": "P0 高",
  "priority1": "P1 中",
  "priority2": "P2 低",
  "searchPlaceholder": "搜索任务…",
  "columnTodo": "未开始",
  "columnDoing": "进行中",
  "columnDone": "已完成",
  "columnCancelled": "已取消",
  "noTasks": "暂无任务",
  "notebookNotConfigured": "请先选择并配置日记笔记本",
  "openSettings": "打开设置",
  "create": "创建",
  "cancel": "取消",
  "title": "标题",
  "startDate": "开始日期",
  "endDate": "结束日期（可选）",
  "priority": "优先级",
  "logs": "进展",
  "addLog": "添加进展",
  "logPlaceholder": "写点什么…",
  "logDisabled": "任务已完成或已取消，不能添加进展",
  "openSource": "打开源日记",
  "detach": "解除任务管理",
  "delete": "删除任务",
  "confirmDelete": "确定删除这个任务？",
  "confirmDetach": "解除后看板不再管理该任务，但块会保留。继续？",
  "crossDayTasks": "跨日任务",
  "loading": "加载中…",
  "loadFailed": "加载失败",
  "retry": "重试",
  "settingsNotebook": "日记笔记本",
  "settingsNotebookDesc": "v1 只管理这个笔记本里的任务",
  "settingsShowStrip": "在日记里显示跨日任务条",
  "settingsIncludeDone": "跨日任务条显示已完成/已取消任务",
  "settingsAutoAdopt": "自动接管日记里未托管的任务列表项",
  "settingsDefaultPriority": "默认优先级",
  "settingsDailyNotePath": "日记路径模板"
}
```

`scripts/make_dev_link.js`：

```js
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const pluginName = JSON.parse(fs.readFileSync("plugin.json", "utf8")).name;
const targetDir = process.env.SIYUAN_PLUGIN_DIR ||
    path.join(os.homedir(), "SiYuan", "data", "plugins");
const devDir = path.resolve("dev");
const linkPath = path.join(targetDir, pluginName);

if (!fs.existsSync(targetDir)) throw new Error(`Plugin dir not found: ${targetDir}`);
if (!fs.existsSync(devDir)) fs.mkdirSync(devDir, { recursive: true });
if (fs.existsSync(linkPath)) {
    if (!fs.lstatSync(linkPath).isSymbolicLink()) {
        throw new Error(`Refusing to replace non-symlink: ${linkPath}`);
    }
    fs.unlinkSync(linkPath);
}
fs.symlinkSync(devDir, linkPath, "dir");
console.log(`Linked ${linkPath} -> ${devDir}`);
```

占位图标和预览图直接复制样板资源：

```bash
curl -L -o icon.png https://raw.githubusercontent.com/siyuan-note/plugin-sample-vite-svelte/main/icon.png
curl -L -o preview.png https://raw.githubusercontent.com/siyuan-note/plugin-sample-vite-svelte/main/preview.png
```

写最小 `README.md` 和 `README.zh-CN.md`（一段话说明用途与开发命令即可）。

- [ ] **Step 4: 最小插件入口与 i18n 工具**

`src/i18n.ts`：

```ts
let messages: Record<string, string> = {};

export function setMessages(next: Record<string, string>): void {
    messages = next ?? {};
}

export function t(key: string, fallback?: string): string {
    return messages[key] ?? fallback ?? key;
}
```

`src/index.ts`：

```ts
import { Plugin } from "siyuan";
import "./index.scss";

export default class DailyTodoPlugin extends Plugin {
    async onload(): Promise<void> {
        console.log("daily-todo loaded");
    }
}
```

`src/index.scss` 先留空或写 `/* daily todo */`。

- [ ] **Step 5: 验证构建与加载**

```bash
pnpm check
pnpm build
unzip -l package.zip
```

期望：`pnpm check` 通过；`dist/` 出现；`package.zip` 至少包含 `plugin.json`、`index.js`、`index.css`、`icon.png`、`preview.png`、`README.md`、`README.zh-CN.md`、`i18n/zh_CN.json`、`i18n/en_US.json`。

```bash
pnpm run make-link
```

在思源里打开 设置 → 集市/插件，启用 `日记任务看板`；打开开发者工具确认控制台输出 `daily-todo loaded`。若 3.8.3 不识别，记录错误并修正 `plugin.json` 字段。开发循环：`pnpm dev`，改代码后在思源里禁用再启用插件。

- [ ] **Step 6: 提交**

```bash
git add .gitignore package.json pnpm-lock.yaml tsconfig.json svelte.config.js vite.config.ts vitest.config.ts plugin.json i18n icon.png preview.png README.md README.zh-CN.md scripts src tests/setup.ts
git commit -m "chore: scaffold SiYuan daily todo plugin" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: 日期工具、Go layout 与日记路径模板

**Files:**
- Create: `src/model/dates.ts`
- Test: `tests/model/dates.test.ts`

**Interfaces:**
- Consumes: 无（只用 dayjs）。
- Produces:
  - `type DateStr = string`
  - `class UnsupportedTemplateError extends Error`
  - `todayStr(now?: Date): DateStr`
  - `isDateStr(value: unknown): value is DateStr`
  - `parseDateStr(d: DateStr): Date`
  - `compareDates(a: DateStr, b: DateStr): number`
  - `addDays(d: DateStr, days: number): DateStr`
  - `formatGoLayout(date: Date, layout: string): string`
  - `renderDailyNotePath(template: string, date: DateStr): string`
  - `weekRange(date: DateStr): { start: DateStr; end: DateStr }`
  - `coversDate(start: DateStr, end: DateStr | "", date: DateStr): boolean`
  - `isOverdueRange(start: DateStr, end: DateStr | "", today: DateStr): boolean`
  - `formatMmDd(date: DateStr): string`
  - `dailyNoteAttrToDate(name: string, value: string): DateStr | null`
  - `dateToDailyNoteAttr(date: DateStr): { name: string; value: string }`
  - `nowStamp(now?: Date): string`

- [ ] **Step 1: 写失败测试**

`tests/model/dates.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import {
    addDays, compareDates, coversDate, dailyNoteAttrToDate, dateToDailyNoteAttr,
    formatGoLayout, formatMmDd, isDateStr, isOverdueRange, nowStamp,
    parseDateStr, renderDailyNotePath, todayStr, UnsupportedTemplateError, weekRange
} from "@/model/dates";

describe("formatGoLayout", () => {
    it("formats common Go layout tokens", () => {
        const d = new Date(2026, 11, 7, 9, 5, 3); // 2026-12-07 Monday
        expect(formatGoLayout(d, "2006/01/02")).toBe("2026/12/07");
        expect(formatGoLayout(d, "2006-01-02")).toBe("2026-12-07");
        expect(formatGoLayout(d, "1/2")).toBe("12/7");
        expect(formatGoLayout(d, "Mon Jan 2006")).toBe("Mon Dec 2026");
        expect(formatGoLayout(d, "15:04:05")).toBe("09:05:03");
    });
});

describe("renderDailyNotePath", () => {
    it("renders the default template", () => {
        expect(renderDailyNotePath('/daily note/{{now | date "2006/01"}}/{{now | date "2006-01-02"}}', "2026-12-07"))
            .toBe("/daily note/2026/12/2026-12-07");
    });
    it("handles literal text and multiple expressions", () => {
        expect(renderDailyNotePath('/日记/{{now | date "2006"}}/{{now | date "01"}}/{{now | date "02"}}', "2026-12-07"))
            .toBe("/日记/2026/12/07");
    });
    it("normalizes missing leading slash and trailing slash", () => {
        expect(renderDailyNotePath('daily/{{now | date "2006-01-02"}}/', "2026-12-07"))
            .toBe("/daily/2026-12-07");
    });
    it("throws on unsupported expressions", () => {
        expect(() => renderDailyNotePath('/daily/{{now | WeekdayCN}}', "2026-12-07"))
            .toThrow(UnsupportedTemplateError);
        expect(() => renderDailyNotePath('/daily/{{now | date_modify "24h"}}', "2026-12-07"))
            .toThrow(UnsupportedTemplateError);
    });
});

describe("date helpers", () => {
    it("identifies valid date strings", () => {
        expect(isDateStr("2026-12-07")).toBe(true);
        expect(isDateStr("2026-13-07")).toBe(false);
        expect(isDateStr("2026-2-7")).toBe(false);
    });
    it("adds and compares dates", () => {
        expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
        expect(compareDates("2026-12-07", "2026-12-08")).toBeLessThan(0);
    });
    it("computes Monday-Sunday week range", () => {
        expect(weekRange("2026-12-07")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
        expect(weekRange("2026-12-13")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
    });
    it("checks range coverage and overdue", () => {
        expect(coversDate("2026-12-05", "2026-12-08", "2026-12-07")).toBe(true);
        expect(coversDate("2026-12-05", "", "2026-12-05")).toBe(true);
        expect(coversDate("2026-12-05", "", "2026-12-06")).toBe(false);
        expect(isOverdueRange("2026-12-05", "2026-12-06", "2026-12-07")).toBe(true);
        expect(isOverdueRange("2026-12-05", "", "2026-12-07")).toBe(true);
        expect(isOverdueRange("2026-12-07", "2026-12-08", "2026-12-07")).toBe(false);
    });
    it("formats display and daily-note attrs", () => {
        expect(formatMmDd("2026-12-07")).toBe("12-07");
        expect(dailyNoteAttrToDate("custom-dailynote-20261207", "20261207")).toBe("2026-12-07");
        expect(dailyNoteAttrToDate("custom-dailynote-20261207", "")).toBeNull();
        expect(dateToDailyNoteAttr("2026-12-07")).toEqual({
            name: "custom-dailynote-20261207", value: "20261207"
        });
        expect(nowStamp(new Date(2026, 11, 7, 9, 5))).toBe("2026-12-07 09:05");
        expect(parseDateStr("2026-12-07").getDate()).toBe(7);
    });
});
```

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/model/dates.test.ts`
Expected: FAIL，`src/model/dates.ts` 不存在。

- [ ] **Step 3: 实现 `src/model/dates.ts`**

要点：

- `formatGoLayout` 用一张按 token 长度降序的表，把 Go layout 替换为 dayjs 格式：`2006→YYYY`、`January→MMMM`、`Monday→dddd`、`Jan→MMM`、`Mon→ddd`、`01→MM`、`02→DD`、`15→HH`、`04→mm`、`05→ss`、`06→YY`、`1→M`、`2→D`。用单个正则（token 转义后按长度降序用 `|` 连接）替换，避免 `1` 误伤 `15`。
- `renderDailyNotePath` 用 `/\{\{([^}]*)\}\}/g` 找表达式；对每个表达式按 `|` 分段并 trim，只接受 `["now", 'date "<layout>"']`（layout 用 `/^date\s+"([^"]*)"$/` 提取），否则抛 `UnsupportedTemplateError`，错误消息包含完整模板和出错表达式。渲染后确保以 `/` 开头、去掉尾部 `/`。
- `parseDateStr` 用 `new Date(y, m - 1, d)`（本地时区），并校验回读的年/月/日一致；`isDateStr` 用 `/^\d{4}-\d{2}-\d{2}$/` + `parseDateStr` 校验。
- `weekRange` 以周一为一周开始；`dayjs(date).day()` 的 0 表示周日，转为 7。
- `coversDate`：`end === ""` 时只有 `date === start` 覆盖；否则 `start <= date <= end`。
- `isOverdueRange`：`end === ""` 时 `start < today`；否则 `end < today`。
- `dailyNoteAttrToDate` 校验 name 以 `custom-dailynote-` 开头且后缀 8 位数字，value 也必须是 8 位数字，输出 `YYYY-MM-DD`；不合法返回 null。
- `dateToDailyNoteAttr` 返回 `{ name: "custom-dailynote-YYYYMMDD", value: "YYYYMMDD" }`。
- `nowStamp` 输出 `YYYY-MM-DD HH:mm`。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/model/dates.test.ts`
Expected: PASS（全部用例）。

- [ ] **Step 5: 提交**

```bash
git add src/model/dates.ts tests/model/dates.test.ts
git commit -m "feat: add date and daily-note path utilities" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: Kernel API 传输层

**Files:**
- Create: `src/api.ts`
- Test: `tests/api.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `type KernelTransport = (url: string, body?: Record<string, unknown>) => Promise<any>`
  - `class ApiError extends Error { code: number }`
  - `configureApi(transport: KernelTransport): void`
  - `post<T>(url: string, body?: Record<string, unknown>): Promise<T>`
  - `sql<T = any>(stmt: string): Promise<T[]>`
  - `lsNotebooks(): Promise<Notebook[]>`
  - `getNotebookConf(notebook: string): Promise<{ box: string; name: string; conf: NotebookConf }>`
  - `createDailyNote(notebook: string): Promise<string>`（返回 doc ID）
  - `createDocWithMd(notebook: string, path: string, markdown: string): Promise<string>`（返回 doc ID）
  - `getIDsByHPath(notebook: string, path: string): Promise<string[]>`
  - `appendBlock(parentID: string, markdown: string): Promise<string>`（返回新块 ID）
  - `moveBlock(id: string, parentID: string): Promise<void>`
  - `deleteBlock(id: string): Promise<void>`
  - `updateBlockMarkdown(id: string, markdown: string): Promise<void>`
  - `setTaskMarker(id: string, marker: " " | "x"): Promise<void>`
  - `batchSetTaskMarker(items: { id: string; marker: " " | "x" }[]): Promise<void>`
  - `getChildBlocks(id: string): Promise<ChildBlock[]>`
  - `setBlockAttrs(id: string, attrs: Record<string, string | null>): Promise<void>`
  - `batchSetBlockAttrs(items: { id: string; attrs: Record<string, string | null> }[]): Promise<void>`
  - `getBlockAttrs(id: string): Promise<Record<string, string>>`
  - `transferBlockRef(fromID: string, toID: string): Promise<void>`
  - 类型 `Notebook { id: string; name: string; closed?: boolean }`、`NotebookConf`、`BlockRow`、`ChildBlock { id: string; type: string; content?: string; markdown?: string; created?: string }`。

- [ ] **Step 1: 写失败测试**

`tests/api.test.ts` 覆盖：

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    ApiError, configureApi, appendBlock, createDocWithMd, createDailyNote,
    getNotebookConf, lsNotebooks, setTaskMarker, batchSetTaskMarker, sql
} from "@/api";

let calls: { url: string; body: any }[] = [];
let responder: (url: string, body: any) => any;

beforeEach(() => {
    calls = [];
    configureApi(async (url, body) => {
        calls.push({ url, body });
        return responder(url, body);
    });
});

it("throws ApiError when the kernel returns a non-zero code", async () => {
    responder = () => ({ code: -1, msg: "boom", data: null });
    await expect(sql("SELECT 1")).rejects.toBeInstanceOf(ApiError);
});

it("returns data for sql and reads transaction id for appendBlock", async () => {
    responder = (url) => {
        if (url === "/api/query/sql") return { code: 0, msg: "", data: [{ id: "x" }] };
        if (url === "/api/block/appendBlock") return {
            code: 0, msg: "", data: [{ doOperations: [{ id: "l1" }] }]
        };
        return { code: 0, msg: "", data: null };
    };
    expect(await sql("SELECT 1")).toEqual([{ id: "x" }]);
    expect(await appendBlock("d1", "- [ ] x")).toBe("l1");
});

it("maps response shapes", async () => {
    responder = (url) => {
        if (url === "/api/filetree/createDailyNote") return { code: 0, data: { id: "d1" } };
        if (url === "/api/filetree/createDocWithMd") return { code: 0, data: "d2" };
        if (url === "/api/notebook/getNotebookConf") return { code: 0, data: { box: "nb", name: "N", conf: { dailyNoteSavePath: "/x" } } };
        if (url === "/api/notebook/lsNotebooks") return { code: 0, data: { notebooks: [{ id: "nb", name: "N" }] } };
        return { code: 0, data: null };
    };
    expect(await createDailyNote("nb")).toBe("d1");
    expect(await createDocWithMd("nb", "/x", "")).toBe("d2");
    expect((await getNotebookConf("nb")).conf.dailyNoteSavePath).toBe("/x");
    expect(await lsNotebooks()).toEqual([{ id: "nb", name: "N" }]);
});

it("sends marker payloads to the right endpoints", async () => {
    responder = () => ({ code: 0, msg: "", data: null });
    await setTaskMarker("t1", "x");
    await batchSetTaskMarker([{ id: "t1", marker: " " }]);
    expect(calls).toEqual([
        { url: "/api/block/updateTaskListItemMarker", body: { id: "t1", marker: "x" } },
        { url: "/api/block/batchUpdateTaskListItemMarker", body: { items: [{ id: "t1", marker: " " }] } }
    ]);
});
```

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/api.test.ts`
Expected: FAIL，`src/api.ts` 不存在。

- [ ] **Step 3: 实现 `src/api.ts`**

要点：

- `configureApi` 设置模块级 `transport`；未配置时 `post` 抛错。
- `post` 调用 transport；若 `code !== 0` 抛 `ApiError(msg, code)`；返回 `data`。
- `appendBlock`：`post("/api/block/appendBlock", { parentID, dataType: "markdown", data })`，从 `res?.[0]?.doOperations?.[0]?.id` 取 ID；缺失则抛 `ApiError("appendBlock did not return a block id", -1)`。
- `createDailyNote`：`post("/api/filetree/createDailyNote", { notebook })` 取 `data.id`。
- `createDocWithMd`：`post("/api/filetree/createDocWithMd", { notebook, path, markdown })` 直接返回 `data` 字符串。
- `getIDsByHPath`：`post("/api/filetree/getIDsByHPath", { notebook, path })` 返回数组。
- `getChildBlocks`：`post("/api/block/getChildBlocks", { id })`。
- `setBlockAttrs`：`post("/api/attr/setBlockAttrs", { id, attrs })`；`null` 值原样发送（内核会移除属性）。
- `batchSetBlockAttrs`：`post("/api/attr/batchSetBlockAttrs", { blockAttrs: items })`。
- `setTaskMarker` / `batchSetTaskMarker` 按测试中的 body。
- `transferBlockRef`：`post("/api/block/transferBlockRef", { fromID, toID, reloadUI: false })`。
- 其余端点按名称直接封装。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/api.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/api.ts tests/api.test.ts
git commit -m "feat: add typed kernel API transport" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: 任务纯模型（解析、对账、筛选、排序）

**Files:**
- Create: `src/model/tasks.ts`
- Test: `tests/model/tasks.test.ts`

**Interfaces:**
- Consumes: `DateStr` 等来自 `@/model/dates`。
- Produces:
  - `type TaskStatus`、`type Priority`
  - `interface Task { id; title; start; end; status; priority; created; docId; docDate; logCount; marker }`
  - `interface TaskFilter { scope; priority; search; today }`
  - `parseTaskTitle(markdown: string): { title: string; marker: " " | "x" } | null`
  - `statusToMarker(status: TaskStatus): " " | "x"`
  - `normalizeTask(input: { block: BlockRow; attrs: Record<string, string>; docDate: DateStr; logCount?: number }): { task: Task; attrWrites: Record<string, string | null> } | null`
  - `filterTasks(tasks: Task[], filter: TaskFilter): Task[]`
  - `sortTasks(tasks: Task[]): Task[]`
  - `filterStripTasks(tasks: Task[], docId: string, docDate: DateStr, includeDone: boolean): Task[]`

- [ ] **Step 1: 写失败测试**

`tests/model/tasks.test.ts` 至少包含：

```ts
import { describe, expect, it } from "vitest";
import { filterStripTasks, filterTasks, normalizeTask, parseTaskTitle, sortTasks, statusToMarker } from "@/model/tasks";

const block = {
    id: "t1", parent_id: "l1", root_id: "d1", box: "nb", path: "/d1.sy",
    type: "i", content: "Write", markdown: "- [ ] Write", created: "20261207100000"
};
const attrs = {
    "custom-todo": "1", "custom-todo-start": "2026-12-05",
    "custom-todo-status": "doing", "custom-todo-priority": "1"
};

describe("parseTaskTitle", () => {
    it("parses checked and unchecked task list items", () => {
        expect(parseTaskTitle("- [ ] Write")).toEqual({ title: "Write", marker: " " });
        expect(parseTaskTitle("- [x] Done")).toEqual({ title: "Done", marker: "x" });
        expect(parseTaskTitle("- [X] Done")).toEqual({ title: "Done", marker: "x" });
    });
    it("returns null for non-task list items", () => {
        expect(parseTaskTitle("- plain item")).toBeNull();
        expect(parseTaskTitle("[ ] not a list")).toBeNull();
    });
});

describe("normalizeTask", () => {
    it("projects start from the containing daily note", () => {
        const r = normalizeTask({ block, attrs, docDate: "2026-12-07" })!;
        expect(r.task.start).toBe("2026-12-07");
        expect(r.attrWrites["custom-todo-start"]).toBe("2026-12-07");
    });
    it("marks done when the document checkbox is checked", () => {
        const r = normalizeTask({ block: { ...block, markdown: "- [x] Write" }, attrs, docDate: "2026-12-07" })!;
        expect(r.task.status).toBe("done");
        expect(r.attrWrites["custom-todo-status"]).toBe("done");
    });
    it("treats the kernel's uppercase [X] marker as checked", () => {
        const r = normalizeTask({ block: { ...block, markdown: "- [X] Write" }, attrs, docDate: "2026-12-07" })!;
        expect(r.task.status).toBe("done");
        expect(r.task.marker).toBe("x");
    });
    it("derives the title from markdown, not content", () => {
        const r = normalizeTask({
            block: { ...block, content: " Writechild text", markdown: "- [ ] Write" },
            attrs, docDate: "2026-12-07"
        })!;
        expect(r.task.title).toBe("Write");
    });
    it("reverts done to todo when the checkbox is unchecked", () => {
        const r = normalizeTask({ block, attrs: { ...attrs, "custom-todo-status": "done" }, docDate: "2026-12-07" })!;
        expect(r.task.status).toBe("todo");
        expect(r.attrWrites["custom-todo-status"]).toBe("todo");
    });
    it("repairs missing and invalid attrs", () => {
        const r = normalizeTask({ block, attrs: { "custom-todo": "1" }, docDate: "2026-12-07" })!;
        expect(r.task.status).toBe("todo");
        expect(r.task.priority).toBe("2");
        expect(r.attrWrites["custom-todo-priority"]).toBe("2");
        expect(r.attrWrites["custom-todo-status"]).toBe("todo");
    });
    it("clears an end date before start", () => {
        const r = normalizeTask({
            block, attrs: { ...attrs, "custom-todo-end": "2026-12-01" }, docDate: "2026-12-07"
        })!;
        expect(r.task.end).toBe("");
        expect(r.attrWrites["custom-todo-end"]).toBeNull();
    });
    it("returns null for a block without a task marker", () => {
        expect(normalizeTask({ block: { ...block, markdown: "- plain" }, attrs, docDate: "2026-12-07" })).toBeNull();
    });
});

describe("filters and sorting", () => {
    const tasks = [
        { id: "a", title: "Alpha", start: "2026-12-05", end: "2026-12-08", status: "doing", priority: "1", created: "3", docId: "d1", docDate: "2026-12-05", logCount: 0, marker: " " },
        { id: "b", title: "Beta", start: "2026-12-07", end: "", status: "todo", priority: "0", created: "2", docId: "d2", docDate: "2026-12-07", logCount: 2, marker: " " },
        { id: "c", title: "Gamma", start: "2026-12-01", end: "", status: "doing", priority: "2", created: "1", docId: "d3", docDate: "2026-12-01", logCount: 0, marker: " " },
        { id: "d", title: "Delta", start: "2026-12-10", end: "2026-12-11", status: "todo", priority: "2", created: "4", docId: "d4", docDate: "2026-12-10", logCount: 0, marker: " " }
    ] as any;

    it("filters by today, week, overdue, priority and search", () => {
        expect(filterTasks(tasks, { scope: "today", priority: "all", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["a", "b"]);
        expect(filterTasks(tasks, { scope: "week", priority: "all", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["a", "b", "d"]);
        expect(filterTasks(tasks, { scope: "overdue", priority: "all", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["c"]);
        expect(filterTasks(tasks, { scope: "all", priority: "0", search: "", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["b"]);
        expect(filterTasks(tasks, { scope: "all", priority: "all", search: "alp", today: "2026-12-07" }).map(t => t.id))
            .toEqual(["a"]);
    });
    it("sorts by priority then start then created", () => {
        expect(sortTasks(tasks).map(t => t.id)).toEqual(["b", "a", "c", "d"]);
    });
    it("filters cross-day tasks for the strip", () => {
        expect(filterStripTasks(tasks, "d9", "2026-12-07", false).map(t => t.id)).toEqual(["a"]);
        expect(filterStripTasks(tasks, "d1", "2026-12-07", false)).toEqual([]);
    });
});

it("maps status to marker", () => {
    expect(statusToMarker("done")).toBe("x");
    expect(statusToMarker("todo")).toBe(" ");
    expect(statusToMarker("doing")).toBe(" ");
    expect(statusToMarker("cancelled")).toBe(" ");
});
```

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/model/tasks.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `src/model/tasks.ts`**

要点：

- `parseTaskTitle`：`/^\s*[-+*]\s+\[(.)\]\s*/`；marker 为 `" "` 视为未勾选，其余字符（包括 `x`/`X`）视为已勾选；标题取匹配后的剩余文本并 trim；匹配不到返回 null。标题只从 markdown 取，忽略 `block.content`（它有前导空格且拼接子块文本）。
- `statusToMarker`：`done` → `"x"`，其余 → `" "`。
- `normalizeTask`：
  - 先 `parseTaskTitle`；null 返回 null。
  - `start = docDate`；若 `attrs["custom-todo-start"] !== docDate`，`attrWrites["custom-todo-start"] = docDate`。
  - `end`：若合法且 `end >= start` 保留，否则置空并在 `attrWrites["custom-todo-end"] = null`。
  - `status`：合法四态之一；否则由 marker 推导（checked→done，否则 todo），并回写。再做对账：marker checked 且 status 非 done → done；marker unchecked 且 status === done → todo；变化时写入 `attrWrites`。
  - `priority`：合法 `"0"|"1"|"2"` 保留，否则 `"2"` 并回写。
  - `docId`/`docDate`/`logCount`（默认 0）/`marker`/`title`/`created` 填好。
- `filterTasks`：
  - scope `today`：`coversDate(start, end, today)`。
  - scope `week`：`start <= weekEnd && (end || start) >= weekStart`。
  - scope `overdue`：status ∈ {todo, doing} 且 `isOverdueRange(start, end, today)`。
  - priority：`"all"` 或相等；search：标题小写包含（trim 后为空表示不过滤）。
- `sortTasks`：priority 升序（字符串 "0"<"1"<"2"）、start 升序、created 升序。
- `filterStripTasks`：`task.docId !== docId`、`task.start < docDate`、`task.end !== ""`、`task.end >= docDate`，且 `includeDone || status ∈ {todo, doing}`；结果 `sortTasks`。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/model/tasks.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/tasks.ts tests/model/tasks.test.ts
git commit -m "feat: add task normalization, filters and sorting" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 6: 任务加载器（SQL、校验、修复）

**Files:**
- Modify: `src/model/tasks.ts`
- Test: `tests/model/taskLoader.test.ts`

**Interfaces:**
- Consumes: `@/api` 的 `sql`、`batchSetBlockAttrs`；Task 5 的 `normalizeTask`。
- Produces:
  - `loadTasks(notebook: string): Promise<Task[]>`

- [ ] **Step 1: 写失败测试**

`tests/model/taskLoader.test.ts` 用 `configureApi` 注入 fake transport，按 stmt 子串路由：

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { configureApi } from "@/api";
import { loadTasks } from "@/model/tasks";

let batchCalls: any[] = [];

beforeEach(() => {
    batchCalls = [];
});

function fakeKernel(overrides: { taskIds?: string[]; blocks?: any[]; attrs?: any[]; logs?: any[] }) {
    configureApi(async (url, body: any) => {
        if (url === "/api/attr/batchSetBlockAttrs") {
            batchCalls.push(body.blockAttrs);
            return { code: 0, msg: "", data: null };
        }
        if (url !== "/api/query/sql") throw new Error(`unexpected ${url}`);
        const stmt: string = body.stmt;
        if (stmt.includes("FROM attributes a") && stmt.includes("custom-todo")) {
            return { code: 0, msg: "", data: (overrides.taskIds ?? []).map(id => ({ id })) };
        }
        if (stmt.includes("FROM blocks WHERE id IN")) {
            return { code: 0, msg: "", data: overrides.blocks ?? [] };
        }
        if (stmt.includes("FROM attributes") && stmt.includes("name LIKE 'custom-todo%'")) {
            return { code: 0, msg: "", data: overrides.attrs ?? [] };
        }
        if (stmt.includes("custom-todo-log")) {
            return { code: 0, msg: "", data: overrides.logs ?? [] };
        }
        throw new Error(`unexpected sql: ${stmt}`);
    });
}

it("loads only task list items inside daily notes, repairs attrs, and counts logs", async () => {
    fakeKernel({
        taskIds: ["t1", "bad", "foreign"],
        blocks: [
            { id: "t1", parent_id: "l1", root_id: "d1", box: "nb", path: "/d.sy", type: "i", content: " Writechild text", markdown: "- [x] Write", created: "20261207100000" },
            { id: "bad", parent_id: "l2", root_id: "d1", box: "nb", path: "/d.sy", type: "p", content: "not task", markdown: "not task", created: "1" },
            { id: "foreign", parent_id: "l3", root_id: "d9", box: "nb", path: "/x.sy", type: "i", content: "Foreign", markdown: "- [ ] Foreign", created: "2" }
        ],
        attrs: [
            { block_id: "d1", name: "custom-dailynote-20261207", value: "20261207" },
            { block_id: "t1", name: "custom-todo-start", value: "2026-12-05" },
            { block_id: "t1", name: "custom-todo-status", value: "doing" },
            { block_id: "t1", name: "custom-todo-priority", value: "1" }
        ],
        logs: [{ task_id: "t1", count: 2 }]
    });
    const tasks = await loadTasks("nb");
    expect(tasks.map(t => t.id)).toEqual(["t1"]);
    expect(tasks[0].status).toBe("done");
    expect(tasks[0].title).toBe("Write");
    expect(tasks[0].start).toBe("2026-12-07");
    expect(tasks[0].logCount).toBe(2);
    expect(batchCalls[0]).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "t1", attrs: expect.objectContaining({
            "custom-todo-start": "2026-12-07", "custom-todo-status": "done"
        }) })
    ]));
});

it("returns [] when there are no task ids", async () => {
    fakeKernel({ taskIds: [] });
    expect(await loadTasks("nb")).toEqual([]);
});
```

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/model/taskLoader.test.ts`
Expected: FAIL，`loadTasks` 未导出。

- [ ] **Step 3: 实现加载器**

SQL（按顺序；ID 列表用单引号包裹，个人规模不分批）：

```sql
SELECT a.block_id AS id
FROM attributes a JOIN blocks b ON b.id = a.block_id
WHERE a.name = 'custom-todo' AND a.value = '1' AND b.box = '<notebook>'
LIMIT 1000000;

SELECT id, parent_id, root_id, box, path, type, content, markdown, created
FROM blocks WHERE id IN ('<id1>','<id2>')
LIMIT 1000000;

SELECT block_id, name, value FROM attributes
WHERE block_id IN ('<task ids and root doc ids>') 
  AND (name LIKE 'custom-todo%' OR name LIKE 'custom-dailynote-%')
LIMIT 1000000;

SELECT b.parent_id AS task_id, COUNT(*) AS count
FROM blocks b
WHERE b.parent_id IN ('<task ids>')
  AND b.id IN (SELECT block_id FROM attributes WHERE name = 'custom-todo-log' AND value = '1')
GROUP BY b.parent_id
LIMIT 1000000;
```

实现流程：

1. 查任务 ID；空则返回 `[]`。
2. 查 blocks；建立 `id -> BlockRow`。
3. 取所有 `root_id` 去重，连同任务 ID 查一次属性；拆成 `taskAttrs`、`docAttrs` 两个 map（doc 属性只认 `custom-dailynote-*`）。
4. 查日志计数 map。
5. 对每个 block：`type !== "i"` 跳过并 `console.warn`；没有对应 doc 的 `custom-dailynote-*` 属性跳过；`normalizeTask` 为 null 跳过；否则收集。
6. 收集所有非空 `attrWrites`，调用一次 `batchSetBlockAttrs`（写入时把 `null` 原样带上）。
7. 返回 tasks（按 `sortTasks` 排序）。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/model/taskLoader.test.ts tests/model/tasks.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/tasks.ts tests/model/taskLoader.test.ts
git commit -m "feat: load managed tasks with validation and repairs" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 7: 日记查找/创建与文档 box 查询

**Files:**
- Create: `src/model/dailyNote.ts`
- Test: `tests/model/dailyNote.test.ts`

**Interfaces:**
- Consumes: `@/api`（`sql`、`getNotebookConf`、`createDailyNote`、`createDocWithMd`、`getIDsByHPath`、`setBlockAttrs`、`lsNotebooks`、`getBlockAttrs`）、`@/model/dates`。
- Produces:
  - `interface NotebookInfo { id: string; name: string; dailyNoteSavePath: string }`
  - `class DailyNoteConfigError extends Error`
  - `findDailyNote(notebook: string, date: DateStr): Promise<string | null>`
  - `ensureDailyNote(notebook: string, date: DateStr, today?: DateStr): Promise<string>`
  - `getDailyNoteDate(docId: string): Promise<DateStr | null>`
  - `getDocBox(docId: string): Promise<string | null>`
  - `listNotebooksWithDailyNotes(): Promise<NotebookInfo[]>`

- [ ] **Step 1: 写失败测试**

`tests/model/dailyNote.test.ts` 用 fake transport 覆盖：

1. `findDailyNote` 命中 → 返回 `d1`；SQL 里包含 `custom-dailynote-20261209` 与 notebook。
2. `ensureDailyNote` 已存在 → 不调用 `createDailyNote`/`createDocWithMd`。
3. 今天的日记缺失 → 调用 `createDailyNote {notebook}`，返回 `data.id`；不调用 `getNotebookConf`；**仍然调用 `setBlockAttrs` 补写 `custom-dailynote-*`**（内核复用旧文档时不补）。
4. 非今天缺失：`getNotebookConf` 返回默认模板；`getIDsByHPath` 返回 `[]`；`createDocWithMd` 返回 `"d2"`；最后 `setBlockAttrs("d2", {"custom-dailynote-20261209":"20261209"})`。
5. 非今天但 hPath 已存在：`getIDsByHPath` 返回 `["d3"]`；不调用 `createDocWithMd`；仍然补属性。
6. 非今天的查重必须在 `createDocWithMd` 之前：第二次 `ensureDailyNote` 命中属性/`getIDsByHPath` 后不再调用 `createDocWithMd`（该 API 非幂等）。
7. `dailyNoteSavePath` 为空 → 抛 `DailyNoteConfigError`。
8. 模板含 `{{now | WeekdayCN}}` → 抛 `UnsupportedTemplateError`（从 dates 透传）。
9. `getDailyNoteDate("d1")` 从 `getBlockAttrs` 的 `custom-dailynote-*` 解析；`getDocBox` 用 SQL 返回 box；`listNotebooksWithDailyNotes` 过滤出有路径的笔记本。

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/model/dailyNote.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `src/model/dailyNote.ts`**

关键逻辑：

```ts
export async function findDailyNote(notebook: string, date: string): Promise<string | null> {
    const { name } = dateToDailyNoteAttr(date);
    const rows = await sql<{ id: string }>(
        `SELECT a.block_id AS id FROM attributes a JOIN blocks b ON b.id = a.block_id ` +
        `WHERE a.name = '${name}' AND b.box = '${notebook}' AND b.type = 'd' LIMIT 1`
    );
    return rows[0]?.id ?? null;
}

export async function ensureDailyNote(notebook: string, date: string, today = todayStr()): Promise<string> {
    const existing = await findDailyNote(notebook, date);
    if (existing) return existing;
    if (date === today) {
        const id = await createDailyNote(notebook);
        await setDailyNoteAttr(id, date); // 内核复用旧文档时不补属性
        return id;
    }
    const conf = await getNotebookConf(notebook);
    const template = conf.conf.dailyNoteSavePath ?? "";
    if (!template.trim()) throw new DailyNoteConfigError("daily note save path is empty");
    const path = renderDailyNotePath(template, date);
    const ids = await getIDsByHPath(notebook, path);
    if (ids.length > 0) {
        await setDailyNoteAttr(ids[0], date);
        return ids[0];
    }
    const id = await createDocWithMd(notebook, path, ""); // 非幂等：必须先查重
    await setDailyNoteAttr(id, date);
    return id;
}
```

`setDailyNoteAttr` 私有函数：`setBlockAttrs(docId, { [name]: value })`。
`getDailyNoteDate`：`getBlockAttrs(docId)`，找 `custom-dailynote-` 开头的 key，调 `dailyNoteAttrToDate`。
`getDocBox`：SQL `SELECT box FROM blocks WHERE id='<docId>' AND type='d' LIMIT 1`。
`findDailyNote` 的 SQL 必须带 `b.type = 'd'`；不要用裸 hpath SQL 查文档（子块会继承 hpath）。`getIDsByHPath` 是文档专用 API，用它做 hpath 查重。
`listNotebooksWithDailyNotes`：`lsNotebooks()` → 对每个调用 `getNotebookConf`，保留 `dailyNoteSavePath` 非空且未 closed 的。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/model/dailyNote.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/dailyNote.ts tests/model/dailyNote.test.ts
git commit -m "feat: find and create daily notes for any date" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 8: 跨日记移动任务块

**Files:**
- Modify: `src/model/dailyNote.ts`
- Test: `tests/model/taskMove.test.ts`

**Interfaces:**
- Consumes: `@/api`（`sql`、`moveBlock`、`appendBlock`、`getChildBlocks`、`deleteBlock`、`setBlockAttrs`、`transferBlockRef`）、`Task`。
- Produces:
  - `interface MoveResult { strategy: "list" | "shared-list" | "rebuild"; taskId: string }`
  - `moveTaskBlock(task: Task, targetDocId: string, newStart: DateStr): Promise<MoveResult>`

- [ ] **Step 1: 写失败测试**

`tests/model/taskMove.test.ts` 覆盖：

1. **单项目列表**：SQL 返回 `parent_id="l1"`、`count=1`；断言调用 `moveBlock("l1", "d2")`，返回 `{strategy:"list", taskId:"t1"}`。
2. **共享列表**：`count=2`；`appendBlock("d2","- [ ] __daily_todo_placeholder__")` 返回 `"l2"`；`getChildBlocks("l2")` 返回 `[{id:"ph1", type:"i", content:"__daily_todo_placeholder__"}]`；断言 `moveBlock("t1","l2")`、`deleteBlock("ph1")`，返回 `{strategy:"shared-list", taskId:"t1"}`。
3. **共享列表移动失败**：`moveBlock("t1","l2")` 抛错；断言尝试 `deleteBlock("ph1")`，错误继续抛出，且没有调用 `setBlockAttrs` 更新 start。
4. **两条路径都失败 → 重建**：断言创建新任务列表项、`setBlockAttrs` 新任务（含 `custom-todo-start=newStart`）、`loadLogs`/移动进展、`transferBlockRef("t1","newId")`、`deleteBlock("t1")`，返回 `{strategy:"rebuild", taskId:"newId"}`。

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/model/taskMove.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

实现顺序与失败处理：

1. SQL `SELECT parent_id FROM blocks WHERE id='<task.id>' AND type='i'` 取列表块；查不到 → 抛 `Error("task list parent not found")`。
2. SQL 数该列表下的 `type='i'` 子块。等于 1 → `moveBlock(listId, targetDocId)`；成功返回 `{strategy:"list", taskId: task.id}`；失败继续。
3. 在目标文档 append `- [ ] __daily_todo_placeholder__` 得到目标列表块；`getChildBlocks` 找到占位列表项 ID；`moveBlock(task.id, 目标列表块ID)`；`deleteBlock(占位列表项ID)`；返回 `{strategy:"shared-list", taskId: task.id}`。任何一步失败：尽力 `deleteBlock(占位列表项ID)`，继续。
4. 重建：在目标文档 append `- [${task.marker === "x" ? "x" : " "}] <task.title>`（**保留勾选状态**，避免 done 任务重建后被加载器当成"用户取消勾选"而回到 todo）得到新列表块；`getChildBlocks` 找新列表项 ID（找不到抛错；若内核把列表并入已有列表，按返回的事务/唯一占位内容解析新项，不能盲取第一个）；`setBlockAttrs(newTaskId, {"custom-todo":"1","custom-todo-start":newStart,"custom-todo-end":task.end||null,"custom-todo-status":task.status,"custom-todo-priority":task.priority})`；用 `getChildBlocks(task.id)` + 每个子块的 `getBlockAttrs` **即时**找出 `custom-todo-log="1"` 的子块（不要用有索引延迟的 SQL）并逐个 `moveBlock(logId,newTaskId)`；**收集失败 ID：若有任何失败，在删除旧任务前抛错（旧任务与未移动日志保留，不得静默吞掉）**；移动后再次 `getChildBlocks(task.id)` 检查是否仍有 log 子块，若有残留也抛错；全部成功后才 `transferBlockRef(task.id,newTaskId)`、`deleteBlock(task.id)`、返回 `{strategy:"rebuild", taskId:newTaskId}`。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/model/taskMove.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/dailyNote.ts tests/model/taskMove.test.ts
git commit -m "feat: move task blocks between daily notes preserving ids" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 9: 任务 CRUD 动作

**Files:**
- Create: `src/model/errors.ts`、`src/model/taskActions.ts`
- Test: `tests/model/taskActions.test.ts`

**Interfaces:**
- Consumes: `@/api`、`@/model/dailyNote`（`ensureDailyNote`、`moveTaskBlock`）、`@/model/dates`、类型 `Task`/`TaskStatus`/`Priority`。
- Produces:
  - `interface CreateTaskInput { title: string; start: DateStr; end: DateStr | ""; priority: Priority }`
  - `createTask(notebook: string, input: CreateTaskInput, now?: Date): Promise<Task>`
  - `updateTaskTitle(task: Task, title: string): Promise<Task>`（返回更新后的 Task，供乐观更新）
  - `setTaskStatus(task: Task, status: TaskStatus): Promise<Task>`
  - `setTaskDates(task: Task, start: DateStr, end: DateStr | "", notebook: string, now?: Date): Promise<Task>`
  - `setTaskPriority(task: Task, priority: Priority): Promise<Task>`
  - `deleteTask(taskId: string): Promise<void>`
  - `detachTask(taskId: string): Promise<void>`
  - `adoptTask(input: { blockId: string; docDate: DateStr; marker: " " | "x"; priority: Priority; now?: Date }): Promise<boolean>`（true = 新接管；false = 已是受管 `"1"`，未写任何属性）
  - `adoptUnmanagedInDoc(docId: string, docDate: DateStr, priority: Priority): Promise<number>`（自动接管用；返回接管数量）
  - `class TaskValidationError extends Error`（定义在 `src/model/errors.ts`，Task 10 复用）

- [ ] **Step 1: 写失败测试**

`tests/model/taskActions.test.ts` 用 fake transport 断言调用序列与 payload：

- `createTask`：`ensureDailyNote`（今天的日记，fake `createDailyNote`）→ `appendBlock` 返回 `l1` → `getChildBlocks` 返回列表项 `t1` → `setBlockAttrs("t1", {...})` 包含全部六个属性，start 正确、status `"todo"`、priority 传入值、created 为 `nowStamp`。
- 标题为空或折叠换行后为空 → 抛 `TaskValidationError`；内容含换行时折叠为空格（与 Step 3 一致）。
- `updateTaskTitle`：`getChildBlocks("t1")` 返回内容段落 `p1`（`type:"p"`）和进展段落；只对 `p1` 调 `updateBlock`，body `{id:"p1", dataType:"markdown", data:"New title"}`；**断言没有以 `t1` 为 id 的 `updateBlock` 调用**；返回的 Task.title 为 `New title`。
- `updateTaskTitle` 在没有内容段落时抛 `TaskValidationError`。
- `setTaskStatus(task,"done")`：先 `setBlockAttrs` status done，再 `setTaskMarker(t1,"x")`；`doing` 时 marker `" "`；返回 Task 的 status/marker 已更新。
- `setTaskDates` 同 start：只 `setBlockAttrs` end；end < start 抛错。
- `setTaskDates` 改 start：`ensureDailyNote(newStart)` → `moveTaskBlock` → `setBlockAttrs(newTaskId, start/end)`；返回新 task。
- `setTaskPriority`：`setBlockAttrs` priority，返回更新后的 Task。
- `deleteTask` → `deleteBlock`；`detachTask` → `setBlockAttrs(t1, {"custom-todo":"0"})`。
- `adoptTask` → `setBlockAttrs` 包含 start=docDate、status 由 marker 推导、priority，返回 `true`；`getBlockAttrs` 返回 `custom-todo="1"` 时不写任何属性、返回 `false`；返回 `custom-todo="0"` 时重新接管（显式命令语义）。
- `adoptUnmanagedInDoc`：fake SQL 返回两个列表项（一个带 task marker、一个普通列表项）；只对带 marker 的调用 `setBlockAttrs`，返回 `1`；已有 `custom-todo` 属性的块不会被查询到；SQL 行仍返回但即时 `getBlockAttrs` 显示 `"1"` 时跳过且不计入。
- status/marker 对账测试：`setTaskStatus` 幂等（相同状态不重复写 marker）可选。

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/model/taskActions.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

要点：

- `createTask` 的 markdown：`- [ ] ${sanitizeTitle(input.title)}`；标题去首尾空白、把换行压成空格、空则抛。
- `getChildBlocks(listId)` 取第一个 `type === "i"`；没有则抛。返回 `Task` 时 `created` 取该列表项的 `created`（缺失用空串）。
- `updateTaskTitle`：`getChildBlocks(task.id)` 找第一个 `type === "p"` 的内容段落；没有则抛 `TaskValidationError`。只对该段落 `updateBlockMarkdown(para.id, sanitizeTitle(title))`——**绝不**对列表项 `task.id` 调 `updateBlock`（会删进展子块、清空 `custom-todo-*`）。返回 `{...task, title}`。
- `setTaskStatus`：写 attrs + marker 后返回 `{...task, status, marker: statusToMarker(status)}`。
- `setTaskDates`：
  - `end !== "" && end < start` → 抛。
  - `start === task.start` → `setBlockAttrs(task.id, {"custom-todo-end": end || null})`，返回 `{...task, end}`。
  - 否则 `targetDocId = await ensureDailyNote(notebook, start)`；`result = await moveTaskBlock(task, targetDocId, start)`；`setBlockAttrs(result.taskId, {"custom-todo-start": start, "custom-todo-end": end || null})`；返回 `{...task, id: result.taskId, start, end, docId: targetDocId, docDate: start}`。
- `adoptTask`：先 `getBlockAttrs(blockId)`；若 `custom-todo === "1"`，**不写任何属性，返回 `false`**（防止显式命令或索引延迟期间的自动接管重置已有元数据）。否则（无属性或 `"0"`）写 `custom-todo:"1"`、start、status（marker x→done，否则 todo）、priority、created，返回 `true`。`"0"` 是用户解除管理后的块，显式命令重新接管是明确意图。
- `adoptUnmanagedInDoc`：
  - SQL 取该文档里所有列表项及其 markdown：
    ```sql
    SELECT b.id, b.markdown FROM blocks b
    WHERE b.root_id = '<docId>' AND b.type = 'i'
      AND b.id NOT IN (SELECT block_id FROM attributes WHERE name = 'custom-todo')
    LIMIT 1000000;
    ```
  - 用 `parseTaskTitle` 过滤掉非任务列表项；对每个命中的块调用 `adoptTask({ blockId, docDate, marker, priority })`；返回接管数量。
  - 注意：查询条件用 `NOT IN (SELECT ... name='custom-todo')` 排除 `"0"` 和 `"1"`，所以自动接管不会覆盖已解除管理的块。
- 所有值都用字符串；`null` 用于清除 end。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/model/taskActions.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/errors.ts src/model/taskActions.ts tests/model/taskActions.test.ts
git commit -m "feat: add task create/edit/status/date actions" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 10: 进展块

**Files:**
- Create: `src/model/logs.ts`
- Test: `tests/model/logs.test.ts`
- Consume: `src/model/errors.ts`（Task 9 创建）

**Interfaces:**
- Consumes: `@/api`（`sql`、`appendBlock`、`setBlockAttrs`）、`@/model/dates`（`nowStamp`）。
- Produces:
  - `interface LogEntry { id: string; content: string; created: string }`
  - `formatLogLine(now: Date, text: string): string`
  - `loadLogs(taskId: string): Promise<LogEntry[]>`
  - `addLog(taskId: string, text: string, now?: Date): Promise<LogEntry>`

- [ ] **Step 1: 写失败测试**

`tests/model/logs.test.ts`：

- `formatLogLine(new Date(2026,11,7,14,30), " 完成联调 ")` → `"2026-12-07 14:30 · 完成联调"`；换行压成空格。
- `addLog`：`appendBlock(taskId, line)` 返回 `p1`；`setBlockAttrs("p1", {"custom-todo-log":"1"})`；返回 `{id:"p1", content:line, created:...}`。空文本抛 `TaskValidationError`。
- `loadLogs`：SQL 包含 `parent_id='t1'` 与 `custom-todo-log`，返回按 created 升序的 entries。

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/model/logs.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

- `formatLogLine`：`nowStamp(now) + " · " + singleLine(text).trim()`；空文本抛 `TaskValidationError`。`TaskValidationError` 定义在 `src/model/errors.ts`（Task 9 创建），本任务从那里导入。
- `loadLogs` SQL：

```sql
SELECT b.id, b.content, b.created
FROM blocks b
WHERE b.parent_id = '<taskId>'
  AND b.id IN (SELECT block_id FROM attributes WHERE name = 'custom-todo-log' AND value = '1')
ORDER BY b.created ASC
LIMIT 1000000;
```

- `addLog` 用 `appendBlock(taskId, line)`（段落），再打 log 属性。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/model/logs.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/logs.ts tests/model/logs.test.ts
git commit -m "feat: add timestamped task progress logs" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 11: 设置服务与笔记本探测

**Files:**
- Create: `src/model/settings.ts`
- Test: `tests/model/settings.test.ts`

**Interfaces:**
- Consumes: `@/model/dailyNote`（`listNotebooksWithDailyNotes`）、`svelte/store`。
- Produces:
  - `interface Settings { dailyNoteNotebook; showCrossDayStrip; includeDoneInStrip; autoAdoptDailyNoteTasks; defaultPriority }`
  - `const DEFAULT_SETTINGS: Settings`
  - `const settingsStore`（`writable<Settings>`）
  - `normalizeSettings(raw: unknown): Settings`
  - `detectDailyNoteNotebook(): Promise<string>`
  - `loadSettings(plugin: PluginLike): Promise<Settings>`
  - `saveSettings(plugin: PluginLike, settings: Settings): Promise<void>`
  - `interface PluginLike { loadData(name: string): Promise<any>; saveData(name: string, data: any): Promise<any> }`

- [ ] **Step 1: 写失败测试**

- `normalizeSettings`：空/非法输入回默认；布尔/字符串类型错误回默认；`defaultPriority` 非法回 `"2"`。
- `detectDailyNoteNotebook`：mock `listNotebooksWithDailyNotes` 返回 1 个 → 返回 id；0 或多个 → `""`。
- `loadSettings`：fake plugin `loadData` 返回 `{dailyNoteNotebook:"nb", showCrossDayStrip:false}`；结果补齐默认；空 notebook 时调用探测并 `saveData`。
- `saveSettings`：调用 `saveData("settings.json", settings)`。

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/model/settings.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

默认值：

```ts
export const DEFAULT_SETTINGS: Settings = {
    dailyNoteNotebook: "",
    showCrossDayStrip: true,
    includeDoneInStrip: false,
    autoAdoptDailyNoteTasks: false,
    defaultPriority: "2"
};
```

- `loadSettings` 读取 `plugin.loadData("settings.json")`；`normalizeSettings`；若 notebook 为空，`detectDailyNoteNotebook()`，非空则写入并 `saveSettings`；`settingsStore.set`。
- `detectDailyNoteNotebook`：`const infos = await listNotebooksWithDailyNotes(); return infos.length === 1 ? infos[0].id : "";`。
- 测试中 mock `@/model/dailyNote` 的 `listNotebooksWithDailyNotes`（`vi.mock`）。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/model/settings.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/settings.ts tests/model/settings.test.ts
git commit -m "feat: add settings normalization and notebook detection" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 12: 看板展示组件与筛选

**Files:**
- Create: `src/ui/TaskCard.svelte`、`src/ui/KanbanBoard.svelte`
- Test: `tests/ui/KanbanBoard.test.ts`

**Interfaces:**
- Consumes: `Task`/`TaskFilter`/`TaskStatus`/`Priority`、`t`。
- Produces（组件 props）：
  - `TaskCard`: `{ task: Task }`
  - `KanbanBoard`: `{ tasks: Task[]; filter: TaskFilter; loading: boolean; error: string; notebookConfigured: boolean; onFilterChange(patch: Partial<TaskFilter>): void; onCreate(): void; onOpenDetail(taskId: string): void; onStatusChange(taskId: string, status: TaskStatus): void; onRefresh(): void; onOpenSettings(): void }`

- [ ] **Step 1: 写失败测试**

`tests/ui/KanbanBoard.test.ts`：

```ts
import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import KanbanBoard from "@/ui/KanbanBoard.svelte";
import { setMessages } from "@/i18n";

setMessages({ columnTodo: "未开始", columnDoing: "进行中", columnDone: "已完成", columnCancelled: "已取消", ... });

it("renders four columns with counts and cards", () => {
    const { getByTestId, getByText } = render(KanbanBoard, { props: baseProps([task("t1","todo","写周报"), task("t2","doing","评审")]) });
    expect(getByTestId("column-todo").textContent).toContain("1");
    expect(getByTestId("column-doing").textContent).toContain("1");
    expect(getByText("写周报")).toBeTruthy();
});
it("calls onOpenDetail when a card is clicked", async () => {
    const onOpenDetail = vi.fn();
    const { getByTestId } = render(KanbanBoard, { props: { ...baseProps([task("t1","todo","写周报")]), onOpenDetail } });
    await fireEvent.click(getByTestId("task-t1"));
    expect(onOpenDetail).toHaveBeenCalledWith("t1");
});
it("shows a setup banner when no notebook is configured", () => {
    const { getByTestId } = render(KanbanBoard, { props: { ...baseProps([]), notebookConfigured: false } });
    expect(getByTestId("notebook-banner")).toBeTruthy();
});
it("emits filter changes", async () => {
    const onFilterChange = vi.fn();
    const { getByTestId } = render(KanbanBoard, { props: { ...baseProps([]), onFilterChange } });
    await fireEvent.change(getByTestId("filter-scope"), { target: { value: "today" } });
    expect(onFilterChange).toHaveBeenCalledWith({ scope: "today" });
});
```

（测试辅助 `task()`/`baseProps()` 在文件内定义，字段齐全。）

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/ui/KanbanBoard.test.ts`
Expected: FAIL，组件不存在。

- [ ] **Step 3: 实现组件**

`TaskCard.svelte`：

- `$props()` 接收 `task`。
- 根元素 `data-testid="task-{task.id}"`，`draggable="true"`。
- 左侧 priority 色条（class `priority-0/1/2`）；标题；日期范围（单日只显示 `MM-DD`，否则 `MM-DD → MM-DD`；`isOverdueRange` 时加 `overdue` class）；`{logCount} 条进展`；来源日期。
- 不用 `{@html}`。

`KanbanBoard.svelte`：

- `$props()` 按 Interfaces。
- 顶部：标题、范围 select（`data-testid="filter-scope"`，选项 all/today/week/overdue）、优先级 select、搜索输入、刷新按钮、新建按钮。
- 主体四列：每列 `data-testid="column-{status}"`，列头 `t("columnTodo")` 等 + 数量；列内用 `filterTasks(tasks, filter)` 后再按 status 分桶并 `sortTasks`；空列显示 `t("noTasks")`。
- 加载中/错误/重试；`notebookConfigured === false` 时显示 `data-testid="notebook-banner"` 和打开设置按钮。
- 卡片点击调用 `onOpenDetail`；拖拽事件暂不实现（Task 14）。
- 所有文案用 `t()`。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/ui/KanbanBoard.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/ui/TaskCard.svelte src/ui/KanbanBoard.svelte tests/ui/KanbanBoard.test.ts
git commit -m "feat: add read-only kanban board" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 13: 新建任务弹窗与看板容器

**Files:**
- Create: `src/stores/taskStore.ts`、`src/ui/CreateTaskDialog.svelte`、`src/ui/KanbanTab.svelte`
- Test: `tests/stores/taskStore.test.ts`、`tests/ui/CreateTaskDialog.test.ts`

**Interfaces:**
- Consumes: Task 6 的 `loadTasks`、Task 9 的 `createTask`、Task 11 的 `settingsStore`、Task 12 的 `KanbanBoard`。
- Produces:
  - `taskState` writable `{ tasks: Task[]; loading: boolean; error: string }`
  - `refreshTasks(notebook: string): Promise<void>`
  - `scheduleRefresh(notebook: string, delay?: number): void`（默认 3500ms，覆盖 SQL 索引延迟）
  - `applyTask(task: Task): void`（按 id upsert，供写后乐观更新）
  - `removeTask(id: string): void`
  - `CreateTaskDialog` props: `{ open: boolean; today: string; defaultPriority: Priority; onSubmit(input: CreateTaskInput): void; onCancel(): void }`
  - `KanbanTab` 挂载 `KanbanBoard`，管理筛选、弹窗与创建动作；详情抽屉的接入留给 Task 17。

- [ ] **Step 1: 写失败测试（store + dialog）**

`tests/stores/taskStore.test.ts`：

- `vi.mock("@/model/tasks", () => ({ loadTasks: vi.fn() }))`；`refreshTasks("nb")` 后 `get(taskState).tasks` 为 mock 值，loading 从 true 回 false。
- 失败时 `error` 非空，tasks 保持旧值。
- `notebook` 为空 → tasks 空、error 为 `"NO_NOTEBOOK"`。
- `scheduleRefresh` 用 `vi.useFakeTimers()`：连续调用两次只触发一次 `loadTasks`（防抖）；默认延迟为 3500ms。
- `applyTask` 对已存在 id 替换、对新 id 追加并保持排序；`removeTask` 删除指定 id。
- 竞争用例：旧 `refreshTasks` 的慢响应不得覆盖新请求/新笔记本；在途加载被 `applyTask` 作废；切换笔记本后旧的 `scheduleRefresh` 定时器不执行。

`tests/ui/CreateTaskDialog.test.ts`：

- 渲染 `open=true`；`data-testid="title-input"`、`start-input`（默认今天是传入值）、`end-input`、`priority-select`（默认 P2）、`submit-button`。
- 标题为空时提交 → 显示 `data-testid="form-error"`，`onSubmit` 不调用。
- 有效提交 → `onSubmit({title:"写周报", start:"2026-12-07", end:"", priority:"1"})`。
- 结束日期早于开始 → 错误，不提交。
- 点击取消 → `onCancel`。

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/stores/taskStore.test.ts tests/ui/CreateTaskDialog.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 store、对话框与看板容器**

`src/stores/taskStore.ts`：

```ts
import { get, writable } from "svelte/store";
import { loadTasks, sortTasks } from "@/model/tasks";
import type { Task } from "@/model/tasks";

export const taskState = writable<{ tasks: Task[]; loading: boolean; error: string }>({
    tasks: [], loading: false, error: ""
});

let timer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let activeNotebook = "";

export async function refreshTasks(notebook: string): Promise<void> {
    const gen = ++generation;
    activeNotebook = notebook;
    if (!notebook) {
        taskState.set({ tasks: [], loading: false, error: "NO_NOTEBOOK" });
        return;
    }
    taskState.update(s => ({ ...s, loading: true, error: "" }));
    try {
        const tasks = await loadTasks(notebook);
        if (gen !== generation || notebook !== activeNotebook) return; // 旧请求作废
        taskState.set({ tasks, loading: false, error: "" });
    } catch (err) {
        if (gen !== generation || notebook !== activeNotebook) return;
        taskState.set({ tasks: get(taskState).tasks, loading: false, error: String(err) });
    }
}

export function scheduleRefresh(notebook: string, delay = 3500): void {
    if (timer) clearTimeout(timer);
    if (!notebook) { generation++; activeNotebook = ""; timer = null; return; }
    const gen = generation;
    timer = setTimeout(() => {
        timer = null;
        if (gen !== generation) return; // 被更新的刷新/操作取代
        void refreshTasks(notebook);
    }, delay);
}

export function applyTask(task: Task): void {
    generation++; // 使在途加载失效
    taskState.update(s => {
        const rest = s.tasks.filter(t => t.id !== task.id);
        return { ...s, tasks: sortTasks([...rest, task]) };
    });
}

export function removeTask(id: string): void {
    generation++;
    taskState.update(s => ({ ...s, tasks: s.tasks.filter(t => t.id !== id) }));
}
```

store 的竞争规则：只发布**最新**一次请求的结果；`applyTask`/`removeTask` 使在途加载失效；`scheduleRefresh` 的定时器在代次过期后不执行；切换笔记本（包括清空）后旧刷新/定时器自动作废。

`CreateTaskDialog.svelte`：

- Svelte 5 `$props()`；本地 `$state` 保存字段。
- 表单校验（标题非空、date 合法、end 为空或 ≥ start）；错误文案用 `t()` 或直接显示具体原因（可加 i18n key）。
- 不直接调用 API；通过 `onSubmit` 交给容器。

`KanbanTab.svelte`：

- 订阅 `settingsStore` 和 `taskState`；`onMount` 时若有 `dailyNoteNotebook` 则 `refreshTasks`；settings 里的 notebook 变化时再次 `refreshTasks`。
- 本地筛选状态 `TaskFilter`（默认 all/all/""/todayStr）。
- 渲染 `KanbanBoard`；`notebookConfigured = !!settings.dailyNoteNotebook`。
- 动作：调用 Task 9/10 的动作后，用返回的 Task 调 `applyTask`（创建/改状态/改日期/改标题/改优先级）或 `removeTask`（删除/解除）立即更新；再 `scheduleRefresh(notebook, 3500)` 做 SQL 对账（SQL 索引延迟约 1.5–3s）；失败 `showMessage` 并回滚/刷新。
- 打开设置：通过 prop `onOpenSettings`（由 index.ts 传入）。
- 新建弹窗状态；提交调用 `createTask`。
- 本任务先留一个 `onOpenDetail` 占位（记录选中任务）；Task 17 再把 `TaskDetail` 接进来。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/stores/taskStore.test.ts tests/ui/CreateTaskDialog.test.ts tests/ui/KanbanBoard.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/stores/taskStore.ts src/ui/CreateTaskDialog.svelte src/ui/KanbanTab.svelte tests/stores/taskStore.test.ts tests/ui/CreateTaskDialog.test.ts
git commit -m "feat: add task store, create dialog and kanban container" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 14: 看板拖拽改状态

**Files:**
- Modify: `src/ui/KanbanBoard.svelte`、`src/ui/TaskCard.svelte`
- Test: `tests/ui/KanbanBoard.test.ts`

**Interfaces:**
- Consumes: Task 12 的 props。
- Produces: 拖拽行为调用 `onStatusChange(taskId, status)`；拖到原列不调用。

- [ ] **Step 1: 写失败测试**

在 `tests/ui/KanbanBoard.test.ts` 增加：

```ts
it("moves a card to another column on drop", async () => {
    const onStatusChange = vi.fn();
    const { getByTestId } = render(KanbanBoard, { props: { ...baseProps([task("t1","todo","写周报")]), onStatusChange } });
    await fireEvent.dragStart(getByTestId("task-t1"));
    await fireEvent.drop(getByTestId("column-doing"));
    expect(onStatusChange).toHaveBeenCalledWith("t1", "doing");
});
it("ignores a drop on the same column", async () => { ... dragStart t1; drop column-todo; expect not called; });
```

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/ui/KanbanBoard.test.ts`
Expected: 拖拽用例 FAIL。

- [ ] **Step 3: 实现**

- `TaskCard` 根元素 `draggable="true"`，`ondragstart` 里 `event.dataTransfer?.setData("text/plain", task.id)`，并设置模块级/组件级 `draggingId = task.id`（导出给 board 读取？更简单：在 `KanbanBoard` 里用 `onsdragstart` 事件委托）。
  - 推荐在 `KanbanBoard` 的列容器上监听 `dragstart`（冒泡），从 `event.target.closest("[data-testid^='task-']")` 取 ID；保存到本地 `draggingId`。
- 列容器 `ondragover={(e) => e.preventDefault()}`，`ondrop` 读取 `draggingId`（dataTransfer 兜底），若与列 status 对应的任务当前状态不同则调用 `onStatusChange`。
- 拖到原列不调用（组件在 drop 时检查任务当前状态，或由容器 `onStatusChange` 幂等处理；测试要求不调用时组件要先比对）。
- 视觉反馈：列 `dragover` 加 `drag-over` class。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/ui/KanbanBoard.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/ui/KanbanBoard.svelte src/ui/TaskCard.svelte tests/ui/KanbanBoard.test.ts
git commit -m "feat: support drag-and-drop status changes on the kanban" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 15: 任务详情抽屉

**Files:**
- Create: `src/ui/TaskDetail.svelte`
- Test: `tests/ui/TaskDetail.test.ts`

**Interfaces:**
- Consumes: `Task`、`LogEntry`、`t`。
- Produces（props）：
  `{ task: Task; logs: LogEntry[]; logsLoading: boolean; onClose(): void; onSaveTitle(title: string): void; onChangeStatus(status: TaskStatus): void; onChangeDates(start: string, end: string): void; onChangePriority(priority: Priority): void; onAddLog(text: string): void; onOpenSource(): void; onDetach(): void; onDelete(): void }`

- [ ] **Step 1: 写失败测试**

`tests/ui/TaskDetail.test.ts`：

- 渲染任务（doing）→ 标题、日期、状态、优先级、两条进展文本都在。
- 修改标题输入并失焦/回车 → `onSaveTitle("新标题")`。
- `log-input` 存在；提交 → `onAddLog("新的进展")`。
- 任务 done/cancelled → `log-input` 或 `add-log-button` 禁用，并显示 `t("logDisabled")`。
- 点击 `detach-button`/`delete-button`/`open-source-button` → 对应回调。
- 状态/优先级/日期变更 → 对应回调。

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/ui/TaskDetail.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

组件：

- 顶部标题可编辑输入（`data-testid="detail-title-input"`），回车或失焦提交（非空）；回车提交前若 `event.isComposing` 或 `keyCode === 229`（输入法组合态）必须直接返回，避免保存半截中文标题。
- 日期输入 `type="date"`（`detail-start`/`detail-end`），end 可清空；变更时调用 `onChangeDates`（由容器校验/移动）。
- 状态下拉 `detail-status`；优先级 `detail-priority`。
- 进展时间线：每条 `data-testid="log-entry"`，显示 `content`。
- 添加进展 textarea/input（`log-input`）+ 按钮（`add-log-button`）；空文本不提交；done/cancelled 时禁用。
- 按钮：打开源日记、解除管理、删除。
- 不弹确认框（容器负责 `confirm`）。
- 全部文案 `t()`，不用 `{@html}`。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/ui/TaskDetail.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/ui/TaskDetail.svelte tests/ui/TaskDetail.test.ts
git commit -m "feat: add task detail drawer with progress timeline" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 16: 跨日任务条（注入 + 组件）

**Files:**
- Create: `src/strip.ts`、`src/ui/Strip.svelte`、`src/ui/StripHost.svelte`
- Test: `tests/strip.test.ts`、`tests/ui/Strip.test.ts`、`tests/ui/StripHost.test.ts`

**Interfaces:**
- Consumes: `Task`、`filterStripTasks`、`t`、`taskState`（store）、Svelte `mount/unmount`。
- Produces:
  - `interface DailyNoteInfo { docId: string; date: DateStr }`
  - `getDailyNoteInfo(protyle: IProtyle): DailyNoteInfo | null`（从 `protyle.background?.ial` 找 `custom-dailynote-*`；docId 取 `protyle.block?.rootID` 或 ial 的 `id`）
  - `injectStrip(options: { protyle: IProtyle; info: DailyNoteInfo; includeDone: boolean; collapsed: boolean; onToggleCollapse(): void; onToggleDone(taskId: string, done: boolean): void; onOpenTask(taskId: string): void }): { destroy(): void } | null`
  - `removeStrip(docId: string): void`、`removeAllStrips(): void`
- `Strip.svelte` 是纯展示组件（接收 `tasks` prop）；`StripHost.svelte` 订阅 `taskState`，用 `filterStripTasks` 派生当前文档的跨日任务并渲染 `Strip`。这样 WS/看板写入后任务条自动更新，不需要重新注入。
- `injectStrip` 负责 DOM 容器、防重复、清理。

- [ ] **Step 1: 写失败测试**

`tests/strip.test.ts`：

- 构造 `protyle` 假对象：`background.ial = {"custom-dailynote-20261207":"20261207", id:"d1"}`、`block.rootID="d1"`、`wysiwyg.element`（已挂到 `document.body` 的父容器）。
- `getDailyNoteInfo` 返回 `{docId:"d1", date:"2026-12-07"}`；无属性返回 null。
- `injectStrip` 在 `.protyle-wysiwyg` 前插入 `.todo-strip` 容器；同一 doc 第二次调用不重复插入；`destroy()` 移除；`removeAllStrips` 清理。
- `Strip.svelte` 测试：渲染两个任务，显示标题/日期/优先级；点击标题调用 `onOpenTask`；点击复选框调用 `onToggleDone(id, true)`；折叠按钮调用 `onToggleCollapse`。
- `StripHost` 测试：设置 `taskState` 含一个跨日任务和一个非跨日任务，渲染 `StripHost`（docId/docDate 对应），只显示跨日任务；更新 store 增加任务后，任务条自动出现新任务。

- [ ] **Step 2: 运行并确认失败**

Run: `pnpm test tests/strip.test.ts tests/ui/Strip.test.ts tests/ui/StripHost.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

`strip.ts`：

- 模块级 `Map<string, { container: HTMLElement; app: any }>`。
- `injectStrip`：
  - 若已有 docId 的容器，返回 null（或先移除旧的；测试要求不重复）。
  - `const container = document.createElement("div"); container.className = "todo-strip"; container.dataset.todoStripFor = info.docId;`
  - `protyle.wysiwyg.element.parentElement?.insertBefore(container, protyle.wysiwyg.element)`；若没有 parent，返回 null。
  - `mount(StripHost, { target: container, props: { docId: info.docId, docDate: info.date, includeDone, collapsed, onToggleCollapse, onToggleDone, onOpenTask } })`；保存；返回 `{destroy}`。
- `removeStrip`/`removeAllStrips` 卸载并移除容器。
- `getDailyNoteInfo` 只读 `background.ial`，不调用 API。
- 组件不导入 `siyuan`；所有交互走回调。

`Strip.svelte`：

- props：`{ tasks: Task[]; collapsed: boolean; date: string; onToggleCollapse; onToggleDone; onOpenTask }`。
- 渲染标题 `t("crossDayTasks") · N`、折叠箭头；每行：复选框、标题、日期范围、priority 徽章、进展数、打开按钮。
- 不用 `{@html}`。

`StripHost.svelte`：

- props：`{ docId; docDate; includeDone; collapsed; onToggleCollapse; onToggleDone; onOpenTask }`。
- `$derived(filterStripTasks($taskState.tasks, docId, docDate, includeDone))`；没有任务时渲染空（或什么也不渲染）。
- 渲染 `Strip`。

- [ ] **Step 4: 运行并确认通过**

Run: `pnpm test tests/strip.test.ts tests/ui/Strip.test.ts tests/ui/StripHost.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/strip.ts src/ui/Strip.svelte src/ui/StripHost.svelte tests/strip.test.ts tests/ui/Strip.test.ts tests/ui/StripHost.test.ts
git commit -m "feat: add virtual cross-day task strip" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 17: 插件接线（入口、设置面板、跨日条与刷新）

**Files:**
- Modify: `src/index.ts`、`src/ui/KanbanTab.svelte`
- Test: 手工验证（store 测试已在 Task 13）。

**Interfaces:**
- Consumes: Task 13 的 `taskState`/`refreshTasks`/`scheduleRefresh`、Task 9/10 的动作、Task 11 的 `settingsStore`、Task 16 的 `strip.ts`、`openTab/confirm/showMessage/openSetting` 等前端 API。
- Produces: 完整插件入口：顶栏、命令、标签页、设置面板、protyle/WS/focus 监听、卸载清理。

- [ ] **Step 1: 实现插件入口与设置面板**

`src/index.ts` 必须：

1. `onload`：
   - `configureApi(fetchSyncPost)`（从 `siyuan` 导入）。
   - `setMessages(this.i18n)`。
   - `const settings = await loadSettings(this); settingsStore.set(settings);`
   - `this.addIcons(ICON_SVG)`（一个简单的 checkbox/kanban SVG；`icon` 名用 `iconTodo`）。
   - `this.addTopBar({ icon: "iconTodo", title: t("topBarTitle"), callback: () => this.openKanban() })`。
   - `this.addCommand({ langKey: "openKanban", callback: () => this.openKanban() })`。
   - `this.addCommand({ langKey: "adoptTask", editorCallback: (protyle) => void this.adoptCurrentBlock(protyle) })`。
   - `this.addTab({ type: TAB_TYPE, init(custom) { ... mount(KanbanTab, { target, props: { app: plugin.app, onOpenSettings: () => plugin.openSetting() } }); }, destroy() { unmount... } })`。
   - `this.setupSettingsPanel()`（见下）。
   - 事件监听：`loaded-protyle-static`/`switch-protyle` → `handleProtyle`；`destroy-protyle` → `removeStrip(docId)`；`ws-main` → 若 `event.detail?.cmd === "transactions"`，`scheduleRefresh(settings.dailyNoteNotebook)`；`window.addEventListener("focus", ...)`。
2. `handleProtyle(protyle)`（async）：
   - 读 `settingsStore`；非 wysiwyg、无 `getDailyNoteInfo` → `removeStrip(docId)` 并返回。
   - `getDocBox(docId)`（或 `protyle.options.notebookId`）必须等于 `dailyNoteNotebook`，否则不注入。
   - 若 `settings.autoAdoptDailyNoteTasks`：调用 `adoptUnmanagedInDoc(docId, info.date, settings.defaultPriority)`；接管数 > 0 时 `refreshTasks(notebook)`。
   - 若 `settings.showCrossDayStrip` 为 false → `removeStrip(docId)` 并返回。
   - 先 `removeStrip(docId)`，再调用 `injectStrip({ protyle, info, includeDone: settings.includeDoneInStrip, collapsed: collapseMap.get(docId) ?? false, onToggleCollapse, onToggleDone, onOpenTask })`；折叠状态用插件实例上的 `Map<docId, boolean>` 保存：`onToggleCollapse` 翻转 Map 中的值（Strip 组件本地切换显示）。
     - `onToggleDone` → 从 `get(taskState).tasks` 找 task，`setTaskStatus(task, done ? "done" : "todo")` → `applyTask(updated)` → `scheduleRefresh(notebook, 3500)`；不要立即 `refreshTasks`（SQL 索引延迟会用旧状态覆盖乐观更新）。
     - `onOpenTask` → `openTab({app, doc:{id: taskId, action:["cb-get-focus"]}})`。
   - 同时触发 `scheduleRefresh(notebook)`：StripHost 订阅 store，数据回来后自动更新任务条（事件连发时由防抖吸收）。
3. `openKanban()`：`openTab({ app: this.app, custom: { id: this.name + TAB_TYPE, icon: "iconTodo", title: t("kanbanTitle") } })`。
4. `adoptCurrentBlock(protyle)`：
   - 用 `window.getSelection()` 找最近的 `[data-node-id]`；取 blockId、docId、docDate（`getDailyNoteInfo`）。
   - 用 SQL 查 block 的 `markdown`，`parseTaskTitle` 校验是任务列表项；不是则 `showMessage(t("adoptTask") + "…")` 并返回。
   - 校验 `getDocBox(docId) === dailyNoteNotebook`。
   - `adoptTask({ blockId, docDate, marker, priority: settings.defaultPriority })`；`refreshTasks`；`showMessage`。
5. `setupSettingsPanel()`：
   - `const notebooks = await lsNotebooks()`；`const withPath = await listNotebooksWithDailyNotes()`。
   - `new Setting({ confirmCallback: async () => { ... } })`；笔记本 select 的选项显示 `${name}${hasPath ? "" : " (" + t("settingsDailyNotePath") + ": -)"}`。
   - 开关三项 + 默认优先级 select；保存到 `saveSettings`、`settingsStore.set`、`refreshTasks`。
   - 在设置项描述里显示当前笔记本的 `dailyNoteSavePath`（从 `withPath` 取）或提示未配置。
6. `onunload`：`removeAllStrips()`；`eventBus.off` 四个事件；移除 window focus；设置面板无需清理。

`KanbanTab.svelte` 补齐：
- 详情：`onOpenDetail` → 选中任务、`loadLogs`、打开 `TaskDetail`；标题/日期/状态/优先级回调分别调用 Task 9 的函数，用返回的 Task `applyTask` 并更新选中；随后 `scheduleRefresh(notebook, 3500)`。
- 新建：`CreateTaskDialog` 提交 → `createTask` → `applyTask(created)` → `scheduleRefresh`。
- 拖拽：`onStatusChange` → `setTaskStatus` → `applyTask(updated)` → `scheduleRefresh`。
- 添加进展：`addLog` → 重新 `loadLogs`；`applyTask({...task, logCount: task.logCount + 1})`；`scheduleRefresh`。
- 解除/删除：先 `confirm`，再 `detachTask`/`deleteTask`，`removeTask(task.id)`，关闭详情，`scheduleRefresh`。
- 打开源日记：`openTab({app, doc:{id: task.id, action:["cb-get-focus"]}})`。
- 未配置笔记本时 `KanbanBoard` 显示横幅，按钮调用 `onOpenSettings`。

- [ ] **Step 2: 验证**

```bash
pnpm check
pnpm test
pnpm build
```

在思源里禁用/启用插件，验证：
- 顶栏图标打开看板；
- 设置面板能选笔记本并保存，重载后保持；
- 看板新建任务出现在日记里（需先有测试笔记本）；
- 打开日记时跨日条按设置出现/隐藏；
- 命令能接管一个任务列表项。

- [ ] **Step 3: 提交**

```bash
git add src/index.ts src/ui/KanbanTab.svelte
git commit -m "feat: wire plugin entries, settings and cross-day strip" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 18: 打包与手工验收

**Files:**
- Modify: 按验收发现的问题修改任意文件；补 README。
- No new test files.

**Interfaces:**
- Consumes: 全部前置任务。
- Produces: 可发布的 `package.zip` 与通过验收的插件。

- [ ] **Step 1: 构建并检查包内容**

```bash
pnpm check
pnpm test
pnpm build
unzip -l package.zip
```

期望：`package.zip` 含 `plugin.json`、`index.js`、`index.css`、`icon.png`、`preview.png`、`README.md`、`README.zh-CN.md`、`i18n/zh_CN.json`、`i18n/en_US.json`。

- [ ] **Step 2: 在思源 3.8.3 里跑手工验收清单**

使用 `Todo Plugin Test` 笔记本（日记路径已配置）。逐条执行设计文档 16.3 的 17 条：

1. 看板新建任务（今天开始、无结束）→ 今天日记出现原生 `- [ ]` 任务；看板"未开始"有卡片。
2. 在日记里勾选 → 刷新看板后任务在"已完成"；取消勾选 → 回到"未开始"。
3. 看板拖到"进行中" → 文档 marker 未勾选；详情可添加进展 → 文档任务下出现带时间戳的段落子块。
4. 设置结束日期 +2 天 → 这 3 天日记：开始当天是原生任务，后两天顶部出现跨日任务条；非日记文档不出现。
5. 修改开始日期 → 任务块移动到新日期日记，旧日期不再有该块，块 ID 不变，引用仍可跳转。
6. 拖到"已完成" → 复选框勾选；"添加进展"禁用；拖回"进行中"恢复。
7. 拖到"已取消" → 未勾选、列正确、跨日条默认不显示（除非开启 includeDone）。
8. 优先级改为 P0 → 卡片色条/排序变化。
9. 未来日期任务 → 按配置路径创建日记（含 `custom-dailynote-*` 属性）；无配置时明确提示。
10. 禁用/卸载插件 → 文档任务与进展保持可读，看板/任务条消失，无残留 DOM。
11. 切换/关闭日记文档不产生重复任务条；插件重载后任务条正常。
12. 多窗口打开看板与日记，修改后另一窗口在 focus/WS 刷新后一致。
13. 开启自动接管 → 日记里写任务列表项 → 成为受管任务；解除管理后重新打开不会被再次自动接管；"转为任务"可恢复。
14. 手动把任务块拖到另一天日记 → 刷新看板后开始日期变为新日记日期；拖到普通文档/其他笔记本后看板不再显示该任务。
15. 修改任务标题 → 任务下的进展子块和 `custom-todo-*` 属性保留，任务仍在看板（标题编辑只更新内层段落）。
16. 在日记里勾选任务 → `blocks.markdown` 为 `[X]`，看板仍能正确对账。
17. 创建/拖拽/改日期后看板立即更新（乐观），约 3.5s 后 SQL 对账结果一致；跨日任务条同步。

- [ ] **Step 3: 修复验收问题并提交**

修复每条失败项；若发现设计层面的问题（例如 3.8.3 某 API 行为与预期不符），先记录到 findings/设计文档并告知用户，再调整实现。

```bash
git add -A
git commit -m "fix: address acceptance findings" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

（若无修改则跳过提交。）

---

## 追加需求（2026-12-07 确认）

设计补充：任务描述（任务下 `custom-todo-desc=1` 段落，可多行）、进度百分比与进度条、提前拖到 `doing`/`done` 时按实际发生修正开始/完成日期与进度。设计文档 §5、§7.2、§7.3、§7.4.1、§7.5、§8.4、§9.2、§9.3、§16、§17 已更新。

### Task 19: 任务模型扩展（描述与进度）

**Files:**
- Modify: `src/model/tasks.ts`
- Test: `tests/model/tasks.test.ts`, `tests/model/taskLoader.test.ts`

**Interfaces:**
- Consumes: `normalizeTask`, `loadTasks`（Task 5/6）。
- Produces:
  - `Task` 新增 `progress: number`（0–100）与 `description: string`。
  - `normalizeTask(input)` 的 input 新增可选 `description?: string`；返回值 `task.progress`/`task.description`，进度修复写入 `attrWrites["custom-todo-progress"]`。
  - `loadTasks` 新增描述 SQL；返回的任务带描述。

- [ ] **Step 1: 写失败测试**

`normalizeTask`（attrs 为 `custom-todo` 受管任务）：
- 无 `custom-todo-progress` → `progress === 0`，且 `attrWrites` 不含 progress。
- status `done` 且 progress `"45"` → `progress === 100`，`attrWrites["custom-todo-progress"] === "100"`。
- status `todo` 且 progress `"45"` → 保留 45（手动进度），不写 progress。
- status `todo`、progress `"abc"` → `progress === 0`，写入 `"0"`。
- marker `x`、status `todo` → status done 且 progress 100、写入 `"100"`。
- marker `" "`、status `done` → status todo 且 progress 0、写入 `"0"`。
- 传入 `description: "第一行\n第二行"` → 原样保留。

`loadTasks`：
- fake SQL 对描述查询返回 `{task_id:"t1", markdown:"line1\nline2"}` → `Task.description === "line1\nline2"`。
- 无描述行 → `description === ""`。
- 断言描述 SQL 含 `custom-todo-desc` 与 `LIMIT 1000000`；任务/属性/日志/描述四类 SELECT 都有显式 LIMIT。
- 多个描述段落的行按 SQL 返回顺序用 `\n` 拼接。

- [ ] **Step 2: 运行并确认失败**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/model/tasks.test.ts tests/model/taskLoader.test.ts`
Expected: FAIL（类型/字段/查询断言缺失）。

- [ ] **Step 3: 实现**

- `Task` 加 `progress: number`、`description: string`。
- 进度解析：仅接受 `/^\d+$/` 且 0–100；缺失 → 0 不写；存在但非法 → 0 并写入 `"0"`；合法前导零按数值规范化（如 `"050"` → 50，写入 `"50"`）。`status === "done"` 强制 100；由 marker 对账触发 `done→todo` 时强制 0。
- 加载器新增：
  ```sql
  SELECT b.parent_id AS task_id, b.markdown FROM blocks b
  WHERE b.parent_id IN (<taskIds>)
    AND b.id IN (SELECT block_id FROM attributes WHERE name = 'custom-todo-desc' AND value = '1')
  ORDER BY b.created LIMIT 1000000;
  ```
  按 `task_id` 聚合，多个描述段落按返回顺序以 `\n` 拼接；`normalizeTask` 接收 `description`。
- 更新所有受 `Task` 类型影响的测试 fixture（补 `progress: 0`、`description: ""`）。

- [ ] **Step 4: 运行并确认通过**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/model/tasks.test.ts tests/model/taskLoader.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/tasks.ts tests/model/tasks.test.ts tests/model/taskLoader.test.ts
git commit -m "feat: add task progress and description to model and loader" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 20: 进度动作与状态/日期联动

**Files:**
- Modify: `src/model/taskActions.ts`, `src/ui/KanbanTab.svelte`, `src/index.ts`
- Test: `tests/model/taskActions.test.ts`

**Interfaces:**
- Consumes: `setTaskDates`、`statusToMarker`、`todayStr`、`compareDates`。
- Produces:
  - `setTaskProgress(task: Task, progress: number): Promise<Task>`：四舍五入并夹在 0–100；`done` 强制 100；写 `custom-todo-progress`，返回更新后的 Task。
  - `setTaskStatus(task: Task, status: TaskStatus, notebook: string, now?: Date): Promise<Task>`：签名新增 `notebook`/`now`；返回的 Task 可能带新 `id`/`docId`/`docDate`/`start`/`end`/`progress`。
  - 既有调用方（KanbanTab、index 的跨日条 toggle）改为传 notebook，并在返回 ID 变化时 `removeTask(oldId)` 后 `applyTask(updated)`。

- [ ] **Step 1: 写失败测试**

用固定 `NOW = new Date(2026, 11, 7, 10, 0)`（today = `2026-12-07`）与 mock 的 `ensureDailyNote`/`moveTaskBlock`：
- `setTaskProgress(TASK, 45.6)` → 写 `"46"`，返回 progress 46；`-5` → `"0"`；`150` → `"100"`；done 任务传 40 → 写 `"100"`。
- `setTaskStatus(task, "done", "nb", NOW)`（start 12-07）→ 写 `custom-todo-end:"2026-12-07"`、status done、progress 100；marker 写 `x`。
- start 12-10 的 todo → done：先 `ensureDailyNote("nb","2026-12-07",...)` + `moveTaskBlock`（目标今天），再在新 ID 上写 start/end/status/progress，marker `x`；返回新 ID/docId/docDate/start/end。
- start 12-10 的 todo → doing：移动到今天，start 今天，end 原值（若 end 为空保持空；若 end 早于今天改为今天），status doing，progress 保留（0），marker 不写（已是 `" "`）。
- start 12-07 → doing：不移动、不改日期、progress 保留。
- `todo`：progress 0、日期不变、marker `" "`。
- `cancelled`：progress 保留、日期不变。
- done 任务（start 12-07，end 12-20）→ doing：不移动，end 不变，progress 保留 100。
- 若 `task.marker` 已是目标 marker，不调用 `setTaskMarker`。

`KanbanTab` 的状态回调在 mock 返回新 ID 时移除旧任务并应用新任务（如可在现有组件测试中覆盖，否则至少以类型检查保证调用签名）。

- [ ] **Step 2: 运行并确认失败**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/model/taskActions.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

- `setTaskProgress` 用 `Math.round` + `Math.min/max`；done 直接 100。
- `setTaskStatus`：
  1. `today = todayStr(now)`。
  2. `start = compareDates(task.start, today) > 0 ? today : task.start`。
  3. `end = status === "done" ? today : task.end`；doing 且 `start !== task.start` 且 end 早于 today 时 `end = today`。
  4. 若 `start !== task.start`：`setTaskDates(task, start, end, notebook, now)`（内部创建今天日记并移动）；否则若 end 变化：`setBlockAttrs(task.id, {"custom-todo-end": end})`。
  5. 在结果任务 ID 上写 `{ "custom-todo-status": status }`；`done` 加 `custom-todo-progress:"100"`，`todo` 加 `"0"`。
  6. 目标 marker 与当前不同才写 marker；返回合并后的 Task。
- KanbanTab `handleStatusChange`：传 notebook；`updated.id !== task.id` 时 `removeTask(task.id)`，若详情正选中旧 ID 则 `selectedTaskId = updated.id`；再 `applyTask(updated)` + `scheduleRefresh(notebook, 3500)`。
- index `toggleStripTask`：传配置的 notebook；同样处理 ID 变化（`removeTask`）。

- [ ] **Step 4: 运行并确认通过**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/model/taskActions.test.ts && PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm check`
Expected: PASS，0 错误。

- [ ] **Step 5: 提交**

```bash
git add src/model/taskActions.ts src/ui/KanbanTab.svelte src/index.ts tests/model/taskActions.test.ts
git commit -m "feat: link status transitions to actual dates and progress" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 21: 描述动作与移动/重建迁移

**Files:**
- Modify: `src/model/taskActions.ts`, `src/model/dailyNote.ts`
- Test: `tests/model/taskActions.test.ts`, `tests/model/taskMove.test.ts`

**Interfaces:**
- Consumes: `appendBlock`（返回新块 ID）、`getChildBlocks`、`getBlockAttrs`、`updateBlockMarkdown`、`deleteBlock`、`moveBlock`。
- Produces:
  - `CreateTaskInput` 新增可选 `description?: string`；`createTask` 创建描述段落并返回 `Task.description`。
  - `saveTaskDescription(task: Task, text: string): Promise<Task>`：空/纯空白删除描述段落；已有则更新并重写 `custom-todo-desc=1`；没有则追加并打标记。
  - `adoptTask` 写 `custom-todo-progress`（marker x → 100，否则 0）。
  - `moveTaskBlock` 重建路径迁移 `custom-todo-desc` 子块，复制 `custom-todo-progress`，并从旧任务即时 `getBlockAttrs` 复制 `custom-todo-created`（缺失则省略，不写 `task.created` 的紧凑块时间戳）。

- [ ] **Step 1: 写失败测试**

`createTask`：
- 带 `description:"第一行\n第二行"` → 任务创建后 `appendBlock(taskId, ...)`，返回段落 ID，`setBlockAttrs(descId,{"custom-todo-desc":"1"})`；返回 Task.description 为该文本。
- 描述空/仅空白 → 不调用描述 append。

`saveTaskDescription`：
- 无描述、文本非空 → `appendBlock(task.id, text)` + 写 `custom-todo-desc=1`；返回 Task.description。
- 已有描述 → `updateBlock(descId, 新文本)` **之后** `setBlockAttrs(descId, {"custom-todo-desc":"1"})`；断言调用顺序。
- 文本为空 → 删除描述段落，返回 `description:""`；没有描述时为空操作。
- 多行文本保留单换行；连续空行折叠为一个换行，行尾空白删除；行首 `- ` / `# ` / `> ` 等块级 Markdown 抛 `TaskValidationError`，不写入。

`adoptTask`：写 `custom-todo-progress` `"100"`（marker x）或 `"0"`。

`moveTaskBlock` 重建：
- `getChildBlocks` 返回日志 + 描述子块；两者都被 `moveBlock` 到新任务；描述子块移动失败 → 抛错、不 transfer/delete。
- 移动后仍有 `custom-todo-desc` 子块残留 → 抛错、不 transfer/delete。
- 新任务 `setBlockAttrs` 含 `custom-todo-progress`；`custom-todo-created` 取旧任务的即时 `getBlockAttrs` 值（如 `"2026-12-01 09:00"`），旧任务缺该属性时省略。不得写入 `task.created` 的紧凑块时间戳。

- [ ] **Step 2: 运行并确认失败**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/model/taskActions.test.ts tests/model/taskMove.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

- `createTask`：在任务属性写入后，若描述 trim 非空则 `appendBlock(item.id, description)` → `setBlockAttrs(descId, {"custom-todo-desc":"1"})`；无描述不写。属性写入加 `"custom-todo-progress":"0"`。
- `saveTaskDescription`：规范化 `\r\n`→`\n`、逐行去行尾空白、删除空行后用 `\n` 连接；若任一行以块级 Markdown 开头（`-+*>`、`#`、围栏代码、表格、`1.`/`1)`）抛 `TaskValidationError`。`getChildBlocks(task.id)` + 每个子块 `getBlockAttrs` 找 `custom-todo-desc==="1"`；空文本删除全部描述子块；有描述则更新第一个并**重写属性**，再删除多余描述子块；无描述则 append + 属性。返回 `{...task, description}`。`createTask` 的描述使用同一规范化函数。
- `adoptTask` 属性写入加 progress。
- `dailyNote.ts`：把 `findLogChildIds` 泛化为 `findMarkedChildIds(taskId, attrName)`；重建时分别枚举/移动 `custom-todo-log` 与 `custom-todo-desc`，错误信息带类别；移动后分别重查两类，任一残留则抛错。重建开始前（或写新任务属性前）用 `getBlockAttrs(task.id)` 读旧属性，新任务属性加 `custom-todo-progress: String(task.progress)` 与 `custom-todo-created: oldAttrs["custom-todo-created"]`（缺失则 `null`/省略）。

- [ ] **Step 4: 运行并确认通过**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/model/taskActions.test.ts tests/model/taskMove.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/model/taskActions.ts src/model/dailyNote.ts tests/model/taskActions.test.ts tests/model/taskMove.test.ts
git commit -m "feat: add description actions and migrate descriptions on rebuild" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 22: 看板/详情/新建弹窗的描述与进度 UI

**Files:**
- Modify: `src/ui/TaskCard.svelte`, `src/ui/TaskDetail.svelte`, `src/ui/CreateTaskDialog.svelte`, `src/ui/KanbanTab.svelte`, `src/index.scss`
- Modify: `i18n/zh_CN.json`, `i18n/en_US.json`
- Test: `tests/ui/KanbanBoard.test.ts`, `tests/ui/TaskDetail.test.ts`, `tests/ui/CreateTaskDialog.test.ts`

**Interfaces:**
- Consumes: `Task.progress`/`Task.description`（Task 19）、`setTaskProgress`/`saveTaskDescription`（Tasks 20/21）。
- Produces:
  - 卡片：描述摘要（非空时），进度条 + `{progress}%`；testid `task-progress-{id}`、`task-description-{id}`。
  - TaskDetail props 新增 `onSaveDescription(text: string)`、`onChangeProgress(progress: number)`；描述文本域 + 保存按钮（testid `detail-description-input`、`save-description-button`）；进度滑块（testid `detail-progress`）+ 百分比（`detail-progress-value`）；done 时禁用滑块并显示 100。
  - 新建弹窗新增描述文本域（testid `description-input`），提交 input 带 `description`。
  - KanbanTab 实现两个新回调：保存后 `applyTask` + `scheduleRefresh(3500)`；失败提示。
  - 修正 Task 20 评审 Minor：状态/日期处理导致任务 ID 变化且详情正打开时，重指 `selectedTaskId` 后清空/重新加载该任务的进展（`logs`、`logsLoading`、`loadTaskLogs(updated.id)`），避免抽屉永久 loading。
  - i18n 新键（两种语言同键集）：`description`、`descriptionPlaceholder`、`saveDescription`、`progress`、`updateDescriptionFailed`、`updateProgressFailed`。

- [ ] **Step 1: 写失败测试**

- TaskCard/KanbanBoard：带 description 的任务渲染摘要；空描述不渲染；卡片显示 `45%` 且进度条宽度/属性正确。
- TaskDetail：修改描述并点击保存 → `onSaveDescription` 收到文本；进度滑块 `onchange` → `onChangeProgress(60)`；status done 时滑块 disabled 且值为 100；描述 prop 变化时输入框同步。
- CreateTaskDialog：填写描述提交 → `onSubmit` 的 input 含 `description`；重新打开表单清空。
- i18n 键集一致性（如现有测试）。

- [ ] **Step 2: 运行并确认失败**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/ui/KanbanBoard.test.ts tests/ui/TaskDetail.test.ts tests/ui/CreateTaskDialog.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

- TaskCard 在标题后渲染 `{#if task.description}` 摘要（CSS 两行截断）；进度行用 `style="width: {task.progress}%"`，始终显示百分比。
- TaskDetail：`description = $state(untrack(() => task.description))`、`savedDescription`、`progress = $state(untrack(() => task.progress))`；`$effect` 在任务切换/外部更新时同步；保存按钮在 trim 后与 savedDescription 不同时调用 `onSaveDescription`；进度滑块 `type="range" min="0" max="100" step="1"`，done 禁用，`onchange` 调 `onChangeProgress(Number(...))`。
- CreateTaskDialog：`description` state、重置、textarea、提交。
- KanbanTab：
  - `handleSaveDescription(text)`：`saveTaskDescription(task, text)` → `applyTask(updated)` + `scheduleRefresh(notebook,3500)`；错误 `updateDescriptionFailed`。
  - `handleChangeProgress(progress)`：`setTaskProgress(task, progress)` → `applyTask(updated)` + `scheduleRefresh`; 错误 `updateProgressFailed`。
  - 传给 TaskDetail。
  - 在 `handleStatusChange` 与 `handleChangeDates` 的 ID 变化分支中，若详情正选中该任务：重指 id 后 `logs = []`、`logsLoading = true`、`void loadTaskLogs(updated.id)`；旧请求的 stale guard 不应让新选中项卡在 loading。
- 样式：`.task-card-description`（两行截断）、`.task-card-progress*`、`.task-detail-progress*`、`.task-dialog-field textarea`。

- [ ] **Step 4: 运行并确认通过**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/ui/KanbanBoard.test.ts tests/ui/TaskDetail.test.ts tests/ui/CreateTaskDialog.test.ts && PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm check`
Expected: PASS，0 错误。

- [ ] **Step 5: 提交**

```bash
git add src/ui src/index.scss i18n tests/ui
git commit -m "feat: show and edit task description and progress in the UI" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 23: 跨日条进度、README 与最终验收

**Files:**
- Modify: `src/ui/Strip.svelte`, `src/ui/TaskDetail.svelte`, `i18n/en_US.json`, `README.md`, `README.zh-CN.md`
- Test: `tests/ui/Strip.test.ts`, `tests/i18n.test.ts`（若存在；否则在现有 i18n 测试中断言）

**Interfaces:**
- Consumes: 全部前置任务。
- Produces: 跨日条显示进度百分比；英文日志计数与进度标签不再同名；详情进度滑块有可访问名称；README 覆盖描述/进度/提前执行语义；最终构建与验收。

- [ ] **Step 1: 写失败测试**

`tests/ui/Strip.test.ts`：任务 progress 45 → 行内出现 `45%`（testid `strip-progress-{id}`）。i18n 测试：`en_US` 的 `logs` 与 `progress` 值不同（建议 `logs` 改为 `"Updates"`），且两语言键集一致。

- [ ] **Step 2: 运行并确认失败**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/ui/Strip.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现与文档**

- Strip 行内增加 `<span data-testid="strip-progress-{id}">{task.progress}%</span>`。
- `en_US.json` 的 `logs` 改为 `"Updates"`（避免与 `progress: "Progress"` 混淆；卡片显示 "3 Updates"）；给详情进度 range 加 `aria-label={t("progress")}`。
- README（中英）：功能列表加描述/进度；使用说明加新建/详情编辑描述、进度滑块、done=100/todo=0；数据存储加 `custom-todo-desc` 段落与 `custom-todo-progress`；"提前拖到进行中/已完成"的日期修正语义与"done 会覆盖计划结束日期"的说明；描述的单段落/纯文本限制；v1 限制更新。
- 设计 §16.3 的第 18–20 条加入验收清单（已加）。

- [ ] **Step 4: 全量验证并提交**

Run:
```bash
PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm check
PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test
PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm build
PATH=/Users/apple/workspace/node/global/bin:$PATH NODE_ENV=development pnpm exec vite build
```
Expected: check 0/0；全部测试通过；`dist/`、`package.zip`、`dev/` 重建。

```bash
git add -A
git commit -m "feat: show progress in the cross-day strip and document new features" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

手工验收（在 6807 测试工作区）：在原有 17 条之外执行设计 §16.3 的 18–20 条；重点检查描述保存后刷新仍可见、进度条/对账、未来任务提前拖动的日期与任务 ID 处理。

---

### Task 24: 描述框紧贴标题与失焦自动保存（验收反馈）

**Files:**
- Modify: `src/ui/TaskDetail.svelte`, `src/ui/KanbanTab.svelte`, `src/index.scss`
- Test: `tests/ui/TaskDetail.test.ts`, `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Consumes: `saveTaskDescription`（Task 21）、现有描述 props（Task 22）。
- Produces:
  - 标题与描述包在同一个 `.task-detail-title-group` 中，组内间距小于普通字段间距；描述文本域紧接标题输入框。
  - `onSaveDescription(text)` 可返回 `Promise<boolean> | boolean | void`；容器在成功时返回 `true`，失败（含校验错误）返回 `false`。
  - 描述文本域失焦调用保存；保存中防止并发重复保存；只有保存成功后才推进 `savedDescription`，失败保留草稿，允许再次失焦/点击保存重试。

- [ ] **Step 1: 写失败测试**

`tests/ui/TaskDetail.test.ts`：
- 标题输入框之后、日期字段之前存在描述文本域（同一标题组内 DOM 顺序断言）。
- 修改描述后触发 `blur` → `onSaveDescription` 收到 trim 后文本，且无需点击保存按钮。
- 描述未变化时 blur 不调用回调。
- 回调返回 `Promise.resolve(false)` 时再次 blur 会再次调用（失败不推进已保存值）；返回 `true` 后再次 blur 不重复调用。
- 保存按钮仍可用；保存进行中重复触发只调用一次。

`tests/ui/KanbanTab.test.ts`：`saveTaskDescription` reject 时容器回调返回 `false` 并显示错误（若现有 mock 结构便于断言）。

- [ ] **Step 2: 运行并确认失败**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/ui/TaskDetail.test.ts tests/ui/KanbanTab.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

- TaskDetail：header 之后包裹 `<div class="task-detail-title-group">`，内含标题 label 与描述 field；textarea 加 `onblur={saveDescription}`；`saveDescription` 改为 async，`savingDescription` 防重入，`const result = await onSaveDescription(next); if (result !== false) savedDescription = next;`；更新注释。
- KanbanTab：`handleSaveDescription` 返回 `Promise<boolean>`；成功 `return true`，catch 显示 `updateDescriptionFailed` 后 `return false`。
- index.scss：`.task-detail-title-group { display:flex; flex-direction:column; gap:4px; }`，描述 field 不再占用普通字段的 12px 间距。
- 不改变描述存储格式、校验规则或任务数据。

- [ ] **Step 4: 运行并确认通过**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/ui/TaskDetail.test.ts tests/ui/KanbanTab.test.ts && PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm check`
Expected: PASS，0 错误。

- [ ] **Step 5: 提交**

```bash
git add src/ui/TaskDetail.svelte src/ui/KanbanTab.svelte src/index.scss tests/ui/TaskDetail.test.ts tests/ui/KanbanTab.test.ts
git commit -m "fix: keep description next to title and autosave on blur" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 25: 卡片双击打开源日记、未开始列空白处双击新建（验收反馈）

**Files:**
- Modify: `src/ui/KanbanBoard.svelte`, `src/ui/KanbanTab.svelte`
- Test: `tests/ui/KanbanBoard.test.ts`, `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Consumes: `openTab`（KanbanTab）、现有 `onCreate`/`onOpenDetail`。
- Produces:
  - KanbanBoard 新增 prop `onOpenSource(taskId: string): void`。
  - 单击卡片延迟约 250ms 才打开详情；双击卡片取消该定时器并调用 `onOpenSource`。
  - 双击「未开始」列的 `.kanban-column-body` 空白处（事件目标不在 `.task-card` 内）调用 `onCreate`；其它列不响应。
  - KanbanTab 提供 `handleCardOpenSource(taskId)`（按 id 找任务并 `openTab({ app, doc: { id, action: ["cb-get-focus"] } })`），详情里的「打开源日记」复用同一逻辑。

- [ ] **Step 1: 写失败测试**

`tests/ui/KanbanBoard.test.ts`（fake timers）：
- 单击卡片 → 250ms 前不调用 `onOpenDetail`，推进后调用一次。
- 双击卡片 → 不调用 `onOpenDetail`，调用 `onOpenSource("t1")`。
- 双击「未开始」列空白 `kanban-column-body`（无卡片区域）→ 调用 `onCreate`。
- 双击「进行中」列空白处 / 「未开始」列头 → 不调用 `onCreate`。
- 双击卡片不会触发 `onCreate`。
- 拖拽/点击现有行为不回归。

`tests/ui/KanbanTab.test.ts`：双击卡片 → `openTab` 被调用（mock `siyuan`），doc id 为目标任务 id；若测试成本高，至少覆盖 KanbanBoard 回调接线并通过类型检查。

- [ ] **Step 2: 运行并确认失败**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/ui/KanbanBoard.test.ts tests/ui/KanbanTab.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

- KanbanBoard：`let clickTimer` + `handleColumnClick` 延迟 250ms 调用 `onOpenDetail`；`handleColumnDblClick(event,status)` 先清除 timer：卡片内 → `onOpenSource(id)`；否则当 `status === "todo"` 且事件目标在 `.kanban-column-body` 内 → `onCreate()`。在 `onDestroy` 清理 timer。事件绑在列 `<section>` 的 `ondblclick`。
- KanbanTab：拆出 `openSource(taskId)`；详情回调 `handleOpenSource()` 调用 `selectedTask.id`；把 `onOpenSource` 传给 KanbanBoard。失败提示沿用 `openSourceFailed`。
- 不改任务数据/状态逻辑。

- [ ] **Step 4: 运行并确认通过**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/ui/KanbanBoard.test.ts tests/ui/KanbanTab.test.ts && PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm check`
Expected: PASS，0 错误。

- [ ] **Step 5: 提交**

```bash
git add src/ui/KanbanBoard.svelte src/ui/KanbanTab.svelte tests/ui/KanbanBoard.test.ts tests/ui/KanbanTab.test.ts
git commit -m "feat: double-click card opens source and todo blank creates" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 26: 插件市场说明、截图与版本信息（用户反馈）

**Files:**
- Modify: `README.md`, `README.zh-CN.md`, `plugin.json`, `vite.config.ts`, `preview.png`
- Add: `images/kanban-board.png`, `images/task-detail.png`, `images/daily-note-strip.png`, `images/create-task.png`

**Interfaces:**
- Consumes: 最终插件 UI（`504aa5a` 及之前）。
- Produces: 集市 README 含完整界面截图与图注、使用说明、版本号（0.1.0）；不包含编译/开发命令；截图随 `package.zip` 一起分发。

- [x] **Step 1: 采集真实界面截图**

在隔离的测试工作区用 Playwright 打开插件，使用演示笔记本与示例任务（不触碰用户数据），截取：四列看板、任务详情、日记内原生任务 + 跨日条、新建任务弹窗。截图只保留插件 UI 内容；演示笔记本与设置随后恢复/移除。

- [x] **Step 2: 更新 README 与元数据**

- 中英文 README：顶部加版本号与最低思源版本；新增“界面预览 / Screenshots”四张图及逐图说明；使用说明加入双击卡片打开源日记、双击未开始列空白新建、描述失焦自动保存；删除开发/编译命令与 `pnpm dev` 提示；安装说明以集市为主。
- `plugin.json`：扩写中英文 description；版本保持 `0.1.0`。
- `preview.png`：替换为四列看板截图（1024 宽）。
- `vite.config.ts`：静态复制 `images/` 到包根，保证 README 相对图片在 `package.zip` 中可用。

- [x] **Step 3: 构建并验证包内容**

Run:
```bash
PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm check
PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test
PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm build
unzip -l package.zip
```
Expected: `package.zip` 含 `images/*.png`、`preview.png`、两份 README；README 中的 4 个图片引用均能在包内找到；无编译/开发字样；测试与检查保持通过。README 文案与插件实际行为一致。

- [x] **Step 4: 提交**

```bash
git add README.md README.zh-CN.md plugin.json vite.config.ts preview.png images
git commit -m "docs: complete marketplace screenshots, usage and version info" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 27: 单击看板空白处关闭详情（用户反馈）

**Files:**
- Modify: `src/ui/KanbanBoard.svelte`, `src/ui/KanbanTab.svelte`
- Test: `tests/ui/KanbanBoard.test.ts`, `tests/ui/KanbanTab.test.ts`

**Interfaces:**
- Consumes: 详情抽屉的 `closeDetail`（KanbanTab）、现有看板点击/双击委托。
- Produces: KanbanBoard 新增 prop `onCloseDetail(): void`；点击看板空白区域（不在 `.task-card`、`.kanban-topbar` 内）时清除待打开的详情定时器并调用 `onCloseDetail`；KanbanTab 传入 `closeDetail`。

- [ ] **Step 1: 写失败测试**

- KanbanBoard：卡片点击后点击列内容区空白 → `onCloseDetail` 调用一次，且推进 250ms 后 `onOpenDetail` 不调用（待打开定时器被取消）。
- KanbanBoard：点击卡片或顶栏搜索框 → `onCloseDetail` 不调用。
- KanbanTab：打开详情后点击列空白 → 详情输入框消失。

- [ ] **Step 2: 实现**

- `.kanban-board` 根节点加 `onclick`；若目标不在 `.task-card, .kanban-topbar` 内，`clearClickTimer()` 后调用 `onCloseDetail()`。
- KanbanTab 给 KanbanBoard 传 `onCloseDetail={closeDetail}`。
- 不改双击、拖拽、筛选或任务数据逻辑。

- [ ] **Step 3: 验证并提交**

```bash
PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/ui/KanbanBoard.test.ts tests/ui/KanbanTab.test.ts
PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm check
git add src/ui/KanbanBoard.svelte src/ui/KanbanTab.svelte tests/ui/KanbanBoard.test.ts tests/ui/KanbanTab.test.ts
git commit -m "feat: close task detail when clicking blank board space" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 28: 月份笔记聚合（整篇日记嵌入）

**Files:**
- Create: `src/model/monthNote.ts`
- Modify: `src/index.ts`, `i18n/zh_CN.json`, `i18n/en_US.json`
- Test: `tests/model/monthNote.test.ts`

**Interfaces:**
- Consumes: `renderDailyNotePath`/`dailyNoteAttrToDate`（dates）、`getNotebookConf`/`getIDsByHPath`/`getHPathByID`/`createDocWithMd`/`appendBlock`/`deleteBlock`/`moveBlock`/`getChildBlocks`/`getBlockAttrs`/`setBlockAttrs`/`sql`、`t`（i18n）。
- Produces:
  - `monthOfDate(date: DateStr): string`（`YYYY-MM`）
  - `monthNotePath(template: string, month: string): string`
  - `monthEmbedMarkdown(docId: string): string` = `{{SELECT * FROM blocks WHERE id='<docId>' LIMIT 1}}`
  - `listMonthDailyNotes(notebook: string, month: string): Promise<{ docId: string; date: DateStr; hpath: string }[]>`
  - `ensureMonthNote(notebook: string, month: string): Promise<string>`
  - `getMonthNoteInfo(protyle: IProtyle, notebook: string): Promise<{ docId: string; month: string } | null>`
  - `updateMonthNote(notebook: string, month: string, monthDocId?: string): Promise<string>`
  - 命令 `openMonthNote`；打开月份笔记时自动更新；打开日记时异步确保/更新其月份笔记。

- [ ] **Step 1: 写失败测试**

`tests/model/monthNote.test.ts`（fake transport）：
- `monthNotePath('/daily note/{{now | date "2006/01"}}/{{now | date "2006-01-02"}}', '2026-12')` → `/daily note/2026/12/2026-12`；非法月份/不支持模板抛错。
- `listMonthDailyNotes`：SQL 含 `custom-dailynote-202612%`、`type='d'`、显式 LIMIT；fake 返回 12-07、12-01、12-09、另一月行、重复行与同日多文档 → 按日期升序返回 3 条，按文档 ID/日期确定性去重并过滤另一月。
- `ensureMonthNote`：localStorage 标记命中且 `getHPathByID` 验证成功 → 直接返回；失效标记被清除；`getIDsByHPath` 命中 → 返回已有 ID 并回填缺失的 `custom-todo-month-note`，不创建；未命中 → `createDocWithMd`，写属性和标记；重复调用复用标记；Web Locks 可用时用命名锁，否则 in-flight 去重；创建后按 hpath 去重。
- `updateMonthNote` 无现有托管块：为每天 append `### YYYY-MM-DD` 与 `monthEmbedMarkdown(docId)`，标题写 `custom-todo-month-day`、嵌入块写 `custom-todo-month-day` + `custom-todo-month-doc`；区块头写 `custom-todo-month-section="2026-12"`；无日记时写空状态段落并打 section 属性。
- `updateMonthNote` 严格幂等：一个 section、每天一标题一嵌入且文档 ID 匹配、无多余块才跳过；缺嵌入、同日重建日记（新 doc ID）、多余 tagged 块、日期集合变化均删除所有托管块后重建；托管块下的未标记子块先移到文档根，移动失败则在删除前中止。
- `getMonthNoteInfo`：先 `custom-todo-month-note` 属性；否则 mock `getHPathByID` 返回 hpath（`protyle.path` 是存储路径，不参与判断），basename `YYYY-MM` 且等于推导路径 → 返回；路径不符/无 rootID/无 hpath → null。
- 断言嵌入 markdown 精确为 `{{SELECT * FROM blocks WHERE id='<docId>' LIMIT 1}}`。

- [ ] **Step 2: 运行并确认失败**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/model/monthNote.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现**

- 路径：`monthOfDate` 取前 7 位并校验；`monthNotePath` 用该月 01 日渲染日记路径，取父目录 + `/${month}`。
- 查询：`SELECT a.block_id AS id, a.name AS name, b.hpath AS hpath FROM attributes a JOIN blocks b ON b.id=a.block_id WHERE a.name LIKE 'custom-dailynote-YYYYMM%' AND b.box='<notebook>' AND b.type='d' LIMIT 1000000`；用 `dailyNoteAttrToDate` 过滤，按日期/文档 ID 排序后按 docId 与日期去重（同日多文档取 ID 最小者），按日期升序返回。
- ensure：先读 localStorage 标记 `daily-todo-month-doc:<notebook>:<month>` 并用 `getHPathByID` 验证（缺失文档返回 code -1；不能用 `getBlockAttrs`，3.8.3 对缺失块仍返回 code 0；失效则清除）；hpath 查找 → 复用并在缺少 `custom-todo-month-note` 时回填；否则 `createDocWithMd(notebook,path,"")`，写 `custom-todo-month-note` 和标记；返回 docId。Web Locks 可用时用 `daily-todo-month-ensure:<notebook>:<month>` 跨窗口串行化，否则用窗口内 in-flight 映射去重。
- 托管块：section 属性 `custom-todo-month-section=month`；每日标题写 `custom-todo-month-day=YYYY-MM-DD`，嵌入块写 `custom-todo-month-day` + `custom-todo-month-doc=<dailyDocId>`。用 `getChildBlocks` + `getBlockAttrs` 即时枚举；严格幂等——section 结构符合预期（非空月份恰好一个本月 type `h` 标题；空月份一个 type `h` 标题 + 一个 type `p` 空状态段落）、每天恰好一个 tagged 标题（type `h`）和一个 tagged `query_embed`（doc 属性匹配）、无多余 tagged 块才跳过；否则先保留托管块下的未标记子块（移到文档根，移动失败则在任何删除前中止），再删除托管块，append 区块标题（i18n `monthNoteTitle`，含“自动生成”文案）、每天标题与嵌入块；无日记时 append `monthNoteEmpty` 段落。更新用 `daily-todo-month-update:<notebook>:<month>` 锁/串行链。
- `getMonthNoteInfo`：先 `getBlockAttrs(docId)` 读 `custom-todo-month-note`，若有合法 `YYYY-MM` 直接返回；否则用 `getHPathByID(docId)` 取 hpath（`protyle.path` 是存储路径，不能用于识别），basename `^\d{4}-\d{2}$` 且读取笔记本 `dailyNoteSavePath` 后路径等于 `monthNotePath` 才返回；`protyle.block.rootID` 必须存在。
- `src/index.ts`：
  - 在 `handleProtyleInner` 的 wysiwyg 分支早期调用 `getMonthNoteInfo`；命中月份笔记则 `updateMonthNote` 后返回（不注入跨日条）。
  - 普通日记通过 notebook/box 校验后，`void updateMonthNote(notebook, monthOfDate(info.date))` 异步确保/更新，失败仅 console.error，不阻塞跨日条。
  - 新增命令 `openMonthNote`（`editorCallback`）：日期取当前日记，否则今天/当前月份笔记；`await updateMonthNote` 后 `openTab({ app, doc: { id: monthDocId, action: ["cb-get-focus"] } })`；失败 `showMessage`。
  - i18n 新键：`openMonthNote`、`monthNoteTitle`、`monthNoteEmpty`、`monthNoteFailed`（中英同键集）。
- 不向任何日记写入内容；月份笔记不是日记，任务加载器忽略。

- [ ] **Step 4: 运行并确认通过**

Run: `PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm test tests/model/monthNote.test.ts && PATH=/Users/apple/workspace/node/global/bin:$PATH pnpm check`
Expected: PASS，0 错误。

- [ ] **Step 5: 提交**

```bash
git add src/model/monthNote.ts src/index.ts i18n tests/model/monthNote.test.ts
git commit -m "feat: aggregate daily notes into monthly note embeds" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
