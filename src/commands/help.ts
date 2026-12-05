import type { CommandContext } from './index.js';

const HELP_TEXT = `*GSSlackRobot 可用指令:*

• \`help\` (\`h\`) — 显示此帮助信息
• \`commands\` (\`command\`) — 列出所有 Claude 自定义 Commands
• \`list-milestones\` (\`milestones\`) — 列出活跃 GitLab milestones
• \`list-issues <版本>\` (\`issues\`) — 查看版本 issue 状态
• \`daily-report [版本]\` (\`report\`) — 生成每日简报
• \`reset-daily-report\` (\`reset-report\`) — 重置并重新生成今日简报
• \`create-milestone <版本>\` (\`create\`) — 创建 milestone + 杂项 issue
• \`gemini <问题>\` (\`gem\`) — 与 Google Gemini AI 对话
• \`gemini-draw <描述>\` (\`draw\`) — 用 Gemini 生成图片
• \`头脑风暴 <任意问题>\` — 让 Claude 追问拷打你的方案（mattpocock grilling）
• \`bug修复 <问题描述>\` — 与 Claude 系统化调试（mattpocock-skills:diagnosing-bugs）
• \`归纳总结 <任意说明>\` — 让 Claude 归纳总结并更新 CLAUDE.md（claude-md-management:claude-md-improver）
• \`规划 <大型需求>\` — 把超出单次会话的大需求拆成 issue 决策地图逐个推进（mattpocock-skills:wayfinder）
• \`继续规划 <地图名>\` — 清空当前 thread 上下文，继续 GSCodeRestaurant/docs/wayfinder/<地图名> 的规划（不带地图名列出可用地图）
• \`收尾 [说明]\` — 清理当前任务的 plan/design 并沉淀规则（项目 skill finish-task）
• \`压缩 [说明]\` — 压缩当前 thread 的 Claude 会话上下文（/compact）
• \`ask-matt <你的情况>\` — 让 Claude 推荐该用哪个 skill/流程（mattpocock-skills:ask-matt，仅 Claude）
• \`to-tickets [说明]\` — 把当前 thread 的计划/spec 拆成带阻塞关系的 tracer-bullet tickets（mattpocock-skills:to-tickets，仅 Claude）
• \`直接 <任意问题>\` — 不使用 skill，直接与 Claude AI 对话
• \`codex <skill 或 直接> <任意问题>\` — 首次 @bot 时选择 Codex，后续消息无需前缀
• \`clear\` / \`清空\` — 清空当前 thread 的会话上下文，下条消息开启新会话（保留 Claude/Codex 平台）
• \`终止\` — 终止当前 thread 正在运行的 AI 任务
• \`model\` (\`models\` / \`模型\`) — 显示当前模型并列出 Claude 可用模型，下一条消息回复编号或名字切换当前 thread 模型；\`model <名字>\` 直接切换（仅 Claude）

新 thread 第一条 AI 消息必须以 skill 快捷词或 \`直接\` 开头，否则只回复提示不发送；之后的消息无需前缀。
平台由 thread 第一次 @bot 决定，之后不能切换（继续规划会强制切为 Claude 新会话）。内置命令保持不变。
Codex 线程也支持头脑风暴、bug修复、归纳总结、规划、收尾；压缩会生成上下文摘要。`;

export async function handleHelp({ say, threadTs }: CommandContext) {
  await say({ text: HELP_TEXT, thread_ts: threadTs });
}
