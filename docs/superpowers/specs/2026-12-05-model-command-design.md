# model 命令：按 thread 切换 Claude 模型

**日期**: 2026-12-05
**状态**: 设计已确认

## 背景与目标

`@bot model` 列出当前可用的 Claude 模型，下一条消息给出模型编号或名字即切换当前 thread 的模型。

与 2026-05-29「移除模型/effort 切换」的关系：当时移除的是硬编码 `MODEL_MAP` + 全局 `settings.json` 的方案。本方案不硬编码任何模型 ID（列表由 SDK 动态返回），作用域仅限 thread，未选择时仍跟随本机 Claude Code 默认，不改变「默认单点跟随本地」的取舍。

## 非目标

- 不支持 Codex（Codex thread 内回复不支持）。
- 不切换 effort。
- 不新增环境变量。

## 交互

- 命令：`model`，别名 `模型`、`models`。
- `model`：先回复当前 thread 所用模型，再回复带编号的列表；thread 进入「等待选择」状态。
- 等待状态下，该 thread 下一条 @bot 消息（任何人）：
  - 编号（1-based）或 `value`（大小写不敏感）命中 → 切换，回复 `✅ 已切换为 <displayName>（<value>）`。
  - 否则（含 `help`、`终止` 等命令）→ 回复 `无效的模型，已取消`，退出等待，消息不透传。
- `model <名字或编号>`：一步切换，不进入等待。
- 列表含「默认」项：SDK 已返回 `value === 'default'` 则复用，否则在列表首位补一项；选中后删除 thread 的 `model` 字段，回到本机默认。
- Claude 任务运行中执行 `model` 或做选择 → 拒绝（`上一条消息还在处理中，请稍后再试。`），并退出等待。

## 模型列表

- `listClaudeModels()`：用与 `askClaude` 相同的 options（env/cwd/settingSources）起一个 streaming-input `query()`，prompt 为不产出消息的 AsyncIterable，调用 `supportedModels()`，10 秒超时，最后 `close()`。
- 成功结果缓存在进程内存（程序每日重启即刷新）；失败不缓存。
- 失败 → 回复 `❌ 获取模型列表失败：<原因>`，不进入等待；`model <名字>` 同样拒绝，不接受未校验的名字。

## 状态

`AgentSession` 新增字段（均可选，写入 `data/agent-sessions.json`）：

| 字段 | 含义 |
|---|---|
| `model` | 当前 thread 选定的模型 value；缺省 = 本机默认 |
| `unstarted` | 新 thread 只选了模型、尚未发过 AI 消息 |
| `showMeta` | 切换后下一条 Claude 回复需标注模型/effort |

- `askClaude` 新增 `model` 参数，有值时设置 `options.model`；resume 时同样生效。
- `onSession` 在 `!resume || session.showMeta` 时输出模型/effort 标注，之后删除 `showMeta`。
- 「等待选择」只存内存 `Set<channel:threadTs>`，无超时。
- `clear` / `继续规划`（`AgentSessions.clear` / `reset`）保留已选 `model`。

## 新 thread

新 thread 可先执行 `model`：选择成功后 `adopt` 一个 `{ provider: 'claude', model, unstarted: true }`。
`AgentSessions.select` 遇到 `unstarted` 会话时按新 thread 处理（`isNew: true`，重新识别 `codex` 前缀；仍为 Claude 则带上 `model`），因此首条 AI 消息仍需通过 `SKILL_PREFIXES` / `直接` 校验；放行后 `adopt` 覆盖，`unstarted` 消失。

## 路由顺序

`app_mention` 中「等待选择」检查优先于所有命令路由；`model` 分支位于 `clear` 之后。

## 验证

- `npm run build` 通过。
- Slack 端到端：列表 → 编号切换 → 下一条回复标注新模型；`model <value>` 一步切换；无效输入取消；选「默认」恢复；Codex thread 拒绝；新 thread 先选模型后首条消息仍校验前缀；`clear` 后模型保留。
