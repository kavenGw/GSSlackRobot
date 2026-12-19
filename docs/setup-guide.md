# 配置指南

[English README](../README.md)

## Slack App 配置

在 [api.slack.com/apps](https://api.slack.com/apps) 创建 App：

- **Bot Token Scopes**: `app_mentions:read`, `chat:write`, `channels:history`, `files:read`（下载用户上传的图片附件，多模态透传给 Claude 必需）, `files:write`（`scripts/send-images.mjs` 发图必需）
- **App-Level Token**: 勾选 `connections:write`
- **Event Subscriptions**: 订阅 `app_mention`
- 开启 **Socket Mode**

### Slack 行为参数

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `SLACK_MAX_BLOCK_TEXT` | 流式消息单段最大字符数（100..4000）。Slack `chat.update` 在含中文/emoji 时实测对 ~3000+ 字符段会返回 `msg_too_long`，下调到 2000 留余地。另有固定的单段 3500 UTF-8 字节上限（`chat.update` 按字节计长），中文为主时每段约 1100 字。 | `2000` |
| `AGENT_IDLE_TIMEOUT_MIN` | Claude/Codex 连续无任何 SDK 消息超过该分钟数即中断，按 ❌ 收尾；0 关闭。Claude 回复结束（`end_turn`）后若 30 秒内未收到 `result`（通常是有后台任务未结束），会自动关闭会话并按 ✅ 收尾 | `30` |
| `SLACK_RENDERING_CHANNEL` | `scripts/send-images.mjs` 发效果图的频道 ID | — |

### 发送效果图

供其他工作区的 agent 把本机图片发到 Slack，不依赖 bot 进程：

```bash
node scripts/send-images.mjs --text "<说明，Slack mrkdwn>" a.png b.gif
```

一次最多 10 张（png / jpg / gif / webp）。需要 `files:write` scope、`.env` 设置 `SLACK_RENDERING_CHANNEL`，并在该频道 `/invite` bot；修改 scope 后要重新安装 App。

## GitLab 配置

### API 访问

在 GitLab 中获取以下凭证：

1. **Personal access token**: 进入 User Settings > Access Tokens，创建 token 并勾选 `api` scope
2. **Project ID**: 项目首页右侧或 Settings > General 中查看
3. **GitLab URL**: 你的 GitLab 实例地址，如 `https://gitlab.example.com`

| 变量 | 说明 |
|------|------|
| `GITLAB_API_URL` | GitLab API 地址，如 `https://gitlab.example.com/api/v4` |
| `GITLAB_TOKEN` | Personal access token（`glpat-` 开头） |
| `GITLAB_PROJECT_ID` | 项目 ID |

三项都设置后启用 GitLab 命令（`list-milestones`、`list-issues`、`daily-report`、`reset-daily-report`、`create-milestone`）。

### Webhook 通知

在 GitLab 项目 Settings > Webhooks 中添加：

1. **URL**: `http://<你的IP>:3000/gitlab`
2. **Secret token**: 自定义密钥，与 `GITLAB_WEBHOOK_SECRET` 保持一致
3. **Trigger**: 勾选 Push events / Merge request events / Pipeline events / Issues events / Comments

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `GITLAB_NOTIFY_CHANNEL` | Slack 频道 ID（设置后启用 Webhook） | — |
| `GITLAB_WEBHOOK_PORT` | 监听端口 | `3000` |
| `GITLAB_WEBHOOK_SECRET` | Secret token | — |
| `GITLAB_EVENTS_PUSH` | Push events 开关 | `true` |
| `GITLAB_EVENTS_MR` | Merge request events 开关 | `true` |
| `GITLAB_EVENTS_PIPELINE` | Pipeline events 开关 | `true` |
| `GITLAB_EVENTS_ISSUE` | Issues events 开关 | `true` |
| `GITLAB_EVENTS_NOTE` | Comments 开关 | `true` |

## Gemini 配置

### API 访问

在 Google AI Studio 中获取以下凭证：

1. **API Key**: 进入 [ai.google.dev](https://ai.google.dev)，创建或获取 API Key
2. **Model**: 默认使用 `gemini-2.0-flash` 用于对话，可通过 `GEMINI_MODEL` 自定义
3. **Image Model**: 默认使用 `gemini-3-pro-image-preview` 用于画图，可通过 `GEMINI_IMAGE_MODEL` 自定义

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `GEMINI_API_KEY` | Google AI Studio API Key | — |
| `GEMINI_MODEL` | Gemini 对话模型名 | `gemini-2.0-flash` |
| `GEMINI_IMAGE_MODEL` | Gemini 画图模型名 | `gemini-3-pro-image-preview` |

API Key 设置后启用 `gemini` 和 `gemini-draw` 命令。

### 直接对话

- `直接 <任意问题>`：不使用任何 skill，直接与 Claude 对话（Codex 写作 `codex 直接 <任意问题>`）
- 新 thread 的第一条 AI 消息必须以 skill 快捷词（头脑风暴 / bug修复 / 规划 / 收尾 / 压缩 / ask-matt / to-tickets）或 `直接` 开头，否则 bot 只回复提示、不发送给 AI，也不占用该 thread，可在同一 thread 重新发送；thread 开始后的后续消息无需前缀。前缀与内容之间用空格或换行分隔均可

### 头脑风暴

- `头脑风暴 <任意问题>`：以 `/mattpocock-skills:grilling` 进入追问拷打流程（@bot 透传 Claude）

### Bug 修复

- `bug修复 <问题描述>`：以 `/mattpocock-skills:diagnosing-bugs` 进入系统化调试流程（@bot 透传 Claude）

### 规划

- `规划 <大型需求>`：以 `/mattpocock-skills:wayfinder` 把超出单次会话的大需求在 issue tracker 上拆成决策 ticket 地图并逐个推进（@bot 透传 Claude）
- `继续规划 <地图名>`：先清空当前 thread 的会话上下文（换新 Claude 会话，Codex thread 也会切为 Claude），再以 `/mattpocock-skills:wayfinder GSCodeRestaurant/docs/wayfinder/<地图名>/map.md` 继续该地图；地图名须与 `CLAUDE_PROJECT_DIR` 下 `GSCodeRestaurant/docs/wayfinder/` 的子目录名精确匹配，不匹配或不带地图名时回复可用地图列表，不清空上下文

### 收尾

- `收尾 [说明]`：以 `/finish-task` 触发 `CLAUDE_PROJECT_DIR` 项目内 `.claude/skills/finish-task`，清理当前任务的 plan/design、沉淀规则，然后**提交、rebase 后推送并处理工单**；可加参数限制范围：`收尾 只收尾`（不提交）、`收尾 只提交`（跳过清理）、`收尾 不推送`（项目未提供该 skill 时返回 `Unknown skill`）

### 压缩上下文

- `压缩 [说明]`：以 `/compact` 压缩当前 thread 的 Claude 会话上下文（可省略说明）

### ask-matt

- `ask-matt <你的情况>`：以 `/mattpocock-skills:ask-matt` 让 Claude 根据你的情况推荐该用哪个 skill/流程（@bot 透传 Claude；Codex 线程不支持）

### to-tickets

- `to-tickets [说明]`：以 `/mattpocock-skills:to-tickets` 把当前 thread 的计划/spec 拆成带阻塞关系的 tracer-bullet tickets（@bot 透传 Claude；Codex 线程不支持）

### 清空上下文

- `clear` / `清空`：清空当前 thread 的会话上下文，下条消息开启新会话（保留当前 Claude/Codex 平台）；任务运行中时拒绝，需先 `终止`

### 切换模型

- `model`（别名 `models` / `模型`）：先显示当前 thread 所用模型，再列出 Claude 可用模型（由 SDK 动态获取），下一条 @bot 消息回复编号或模型名即切换当前 thread 的模型，其他内容视为取消
- `model <编号|模型名>`：直接切换；选 `default` 恢复本机 Claude Code 默认模型
- 仅作用于当前 thread，`clear` / `继续规划` 后保留；Codex thread 不支持；任务运行中拒绝；新 thread 可先选模型，首条 AI 消息仍需 skill 前缀或 `直接`

### 终止任务

- `终止`：终止当前 thread 正在运行的 Claude 任务，已输出的内容保留；需在该任务所在 thread 内 @bot 发送

## Jenkins 配置

### 获取凭证

1. **Jenkins URL**: Jenkins 服务器地址，如 `https://jenkins.example.com`
2. **Username**: Jenkins 登录用户名
3. **API Token**: 进入 User icon > Security > API Token，点击 Add new Token 生成

| 变量 | 说明 |
|------|------|
| `JENKINS_URL` | Jenkins 基础 URL |
| `JENKINS_USERNAME` | 用户名 |
| `JENKINS_API_TOKEN` | API Token |

三项都设置后启用 Jenkins 集成。

### 定时任务

通过 `JENKINS_CRON_JOBS` 配置定时触发 Jenkins Job，格式为 `JobName HH:MM`，多个任务用逗号分隔：

| 变量 | 说明 |
|------|------|
| `JENKINS_CRON_JOBS` | 定时任务列表，如 `FetchAllStatistics 14:00,BuildReport 18:30` |

每天到点触发；启动时已过时间点且当天未执行的任务立即补跑。失败只记日志，次日或下次启动时再执行。支持多级 Pipeline（`folder/job` 格式）。

### Jenkins 通知 @ 提醒

Jenkins 自带 Slack App 推送构建结果时不会 @channel，容易被错过。设置 `JENKINS_NOTIFY_CHANNEL` 为 Jenkins 通知所在的 Slack 频道 ID 后，bot 会监听该频道并在每条新消息后自动补发一条 `<!channel>` 触发推送提醒。

| 变量 | 说明 |
|------|------|
| `JENKINS_NOTIFY_CHANNEL` | Jenkins 通知 Slack 频道 ID（如 `C0123456789`） |

启用要求：

- Slack App 后台 **Event Subscriptions** 订阅 `message.channels`（公开频道）或 `message.groups`（私有频道）
- **Bot Token Scopes** 增加 `channels:history`（公开）或 `groups:history`（私有）
- Bot 被 invite 进该频道
- 该频道**只用于 Jenkins 通知**（运维约定）：bot 不区分发送方，频道里出现的任何新顶层消息都会触发 @channel

未设置 `JENKINS_NOTIFY_CHANNEL` 时该功能关闭，bot 行为完全不变。

排查（如果 bot 在 Jenkins 推送后没补 @channel）：

- 启动日志缺少 `jenkins-mention: 已启用` → env 没生效或没重启
- `JENKINS_NOTIFY_CHANNEL` 填的是频道名而非 ID（`C/G` 开头那串）→ 启动会校验失败并退出
- 启动正常但 bot 没反应，自己在频道发任意文字也不补 → bot 没被 invite 进频道（Slack 不会把 bot 没加入的频道里的 message event 推给它，且无任何报错）；在频道里执行 `/invite @<bot>`，无需重启 bot

## 环境变量

```bash
cp .env.example .env
```

编辑 `.env` 填入 Slack 和 Claude 配置（GitLab / Jenkins 见上方各自章节）：

```bash
# Slack 配置 (必填)
SLACK_BOT_TOKEN=xoxb-...
SLACK_APP_TOKEN=xapp-...

# Claude 配置 (可选)
```

## 安装并运行

```bash
npm install
npm run dev      # 开发模式（热重载）
npm run build    # 编译
npm start        # 生产模式
```

## 部署

> 同一组 Slack token 只能有一个 bot 实例在线：Socket Mode 会把事件分发给任意一个连接，而单实例守护只在本机有效。换机器前先停掉旧机器上的 bot。

### macOS（launchd 常驻）

```bash
npm install
cp .env.example .env            # 填写配置
scripts/service.sh install      # 生成 LaunchAgent 并启动
```

| 命令 | 作用 |
|------|------|
| `scripts/service.sh install` | 安装并启动；登录后自启，崩溃自动拉起。移动仓库或更换 Node 安装方式后需重新执行 |
| `scripts/service.sh uninstall` | 停止并删除 LaunchAgent |
| `scripts/service.sh start` / `stop` | 启动 / 停止（停止后下次登录仍会自启） |
| `scripts/service.sh restart` | 重启；修改 `.env` 或代码后执行 |
| `scripts/service.sh status` / `logs` | 查看状态 / 持续查看日志 |
| `./dev.sh` | 前台开发模式（热重载）；自动停掉常驻服务，退出后恢复 |

LaunchAgent 为 `~/Library/LaunchAgents/com.user.gs-slack-robot.plist`，日志在 `~/Library/Logs/GSSlackRobot/bot.log`。

- **外置盘授权**：仓库或 `CLAUDE_PROJECT_DIR` 在外置盘时，首次启动会弹窗请求允许 node 访问宗卷，需点“允许”。日志停在“读取仓库；若停在这里…”即为等待授权。Homebrew 升级 Node 后可能需要重新授权；误点拒绝时到 系统设置 → 隐私与安全性 → 文件与文件夹 中打开。
- **SDK 更新**：只在启动时检查，服务不会每日重启。遇到 `Unknown skill` 先执行 `scripts/service.sh restart`；仍然出现则检查本机 Claude Code 是否安装了对应插件。
- **Claude 认证**：`.env` 不设 `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` 时使用本机 Claude Code 登录态；不用时应删除或注释这两行，不要保留示例值。
- **休眠**：系统设置中关闭自动休眠，否则休眠期间 bot 离线。
- **GitLab Webhook**：GitLab 与 bot 同在一台 Mac（GitLab 在 Docker 中）时，URL 填 `http://host.docker.internal:<GITLAB_WEBHOOK_PORT>/gitlab`，不需要 socat。

#### 从 Windows 迁移

1. 停掉 Windows 上的 bot，并取消其自启
2. 拷贝 `.env`，把 `CLAUDE_PROJECT_DIR` 改为 Mac 上的路径，并确认 `CLAUDE_HTTP_PROXY` / `CLAUDE_HTTPS_PROXY` 在 Mac 上可用（不可用时 Claude 会一直无响应），不需要则注释掉
3. 运行 `scripts/service.sh install`。当天已过点且未执行的简报和 Jenkins 任务会立即补跑
4. 在 GitLab 项目 Settings > Webhooks 中把 URL 改为 `http://host.docker.internal:<GITLAB_WEBHOOK_PORT>/gitlab`
5. 如果配置过下文的 socat 转发，用 `launchctl bootout gui/$(id -u)/com.user.socat-forward` 停用，并移走其 plist

不要单独拷贝 `data/agent-sessions.json`：会话记录保存在原机器上，旧 thread 会因恢复不到会话而报错。

### Windows 本机（备用）

使用 `dev.bat`（开发模式）或 `start.bat`（生产模式）启动：

```bash
dev.bat      # npm run dev（tsx watch 热重载）
start.bat    # npm run build && npm start
```

`dev.bat`、`start.bat` 与 macOS 的 `dev.sh`、常驻服务启动前都会运行 `scripts/update-sdk.mjs`：距上次检查超过 `SDK_UPDATE_INTERVAL_DAYS` 天（默认 `7`，`0` 关闭）时，把 Claude Agent SDK 升到 npm 最新版并执行 `tsc` 校验，编译失败自动回退。升级用 `--no-save`，不改 `package.json` 和 lock；检查时间记录在 `data/sdk-update.json`。直接运行 `npm start` / `npm run dev` 不会触发更新。

建议配置：
- 设备管理器 → 网络适配器 → 属性 → 电源管理 → 取消"允许计算机关闭此设备以节约电源"
- Windows 防火墙放行入站 TCP 3000 端口（GitLab Webhook）

### GitLab Webhook 端口转发（Mac mini → Windows）

仅当 GitLab 部署在 Mac mini（Docker）而 GSSlackRobot 运行在 Windows 时，需要在 Mac mini 上转发 Webhook 请求：

```
GitLab (Docker) → Mac mini socat :3001 → Windows :3000 (GSSlackRobot)
```

#### 安装 socat

```bash
brew install socat
```

#### 配置 launchd 守护进程

创建 `~/Library/LaunchAgents/com.user.socat-forward.plist`：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.user.socat-forward</string>
    <key>ProgramArguments</key>
    <array>
        <string>/opt/homebrew/bin/socat</string>
        <string>TCP-LISTEN:3001,reuseaddr,fork</string>
        <string>TCP:192.168.50.43:3000</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/tmp/socat-forward.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/socat-forward.err</string>
</dict>
</plist>
```

> socat 路径可能是 `/opt/homebrew/bin/socat`（Apple Silicon）或 `/usr/local/bin/socat`（Intel），用 `which socat` 确认。

#### 管理命令

```bash
launchctl load ~/Library/LaunchAgents/com.user.socat-forward.plist      # 启动
launchctl unload ~/Library/LaunchAgents/com.user.socat-forward.plist    # 停止
launchctl list | grep socat                                             # 状态
tail -f /tmp/socat-forward.log /tmp/socat-forward.err                   # 日志
```

#### 断线恢复

socat `fork` 模式每个 Webhook 请求独立处理。Windows 不可达时单次请求失败，Windows 恢复后新请求自动成功，无需手动干预。
