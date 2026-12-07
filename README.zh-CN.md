# 日记任务看板

用看板统一管理分散在各天日记里的任务的思源插件。

需要思源 3.8.3 或更高版本。

## 开发

```bash
pnpm install
pnpm dev           # 监听构建到 dev/
pnpm run make-link # 把 dev/ 软链到思源插件目录
pnpm check         # 类型检查
pnpm test          # 运行测试
pnpm build         # 生产构建到 dist/ 与 package.zip
```

在思源 设置 → 集市 → 插件 中启用插件。
