# model 命令实现计划

设计见 `docs/superpowers/specs/2026-12-05-model-command-design.md`。

## 1. `src/services/claude.ts`
- 抽出 `buildOptions(abortController?)`（env/settingSources/cwd/permission）供 `askClaude` 与 `listClaudeModels` 共用。
- `askClaude` 末尾新增 `model?: string` 参数，有值设置 `options.model`。
- 新增 `listClaudeModels(): Promise<ModelInfo[]>`：streaming-input query + `supportedModels()`，10s 超时，`finally` 结束 prompt 并 `close()`；成功结果缓存。

## 2. `src/services/agent-sessions.ts`
- `AgentSession` 增加 `model?` / `unstarted?` / `showMeta?`，`load()` 校验同步放宽。
- `select`：存量 session 为 `unstarted` 时按新 thread 处理，Claude 时继承 `model`。
- `reset`：保留原 `model`。`clear`：Claude 保留 `model`。
- 新增 `setModel(channel, threadTs, session, model | undefined)`：写 `model`、`showMeta`；新 thread 时标 `unstarted` 并写入。

## 3. `src/commands/index.ts`
- `COMMAND_ALIASES` 加 `模型`/`models` → `model`。
- `awaitingModel: Set<string>`；`handleModel`（列表/一步切换）与 `handleModelChoice`（等待态处理）。
- 路由：等待态检查最先；`/^model(?:\s|$)/i` 分支放在 `clear` 后。
- `handleAgent`：`askClaude(..., session.model)`；`onSession` 在 `!resume || session.showMeta` 时标注并删除 `showMeta`。

## 4. 文档同步
- `src/commands/help.ts`、`CLAUDE.md`、`docs/setup-guide.md` 命令列表。

## 5. 验证
- `npm run build`；Slack 端到端按 spec 验证清单。
