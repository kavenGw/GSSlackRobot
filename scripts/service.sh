#!/bin/bash
# macOS launchd 服务管理。用法见 usage()
set -euo pipefail

LABEL="com.user.gs-slack-robot"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/GSSlackRobot"
LOG_FILE="$LOG_DIR/bot.log"
DOMAIN="gui/$(id -u)"

usage() {
  cat <<EOF
用法: scripts/service.sh <命令>
  install    生成 LaunchAgent 并启动（登录后自启，崩溃自动拉起）
  uninstall  停止并删除 LaunchAgent
  start      启动已安装的服务
  stop       停止服务（下次登录仍会自启）
  restart    重启服务（同时触发 SDK 更新检查与重新编译）
  status     查看运行状态，运行中返回 0
  logs       持续查看日志
EOF
}

die() { echo "错误: $*" >&2; exit 1; }

is_loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }

xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

stop_service() {
  is_loaded || return 0
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  # bootout 异步生效，未完全卸载时立刻 bootstrap 会失败
  for _ in $(seq 1 30); do
    is_loaded || return 0
    sleep 1
  done
  die "服务 30 秒内未能停止"
}

start_service() {
  [ -f "$PLIST" ] || die "服务未安装，请先运行 scripts/service.sh install"
  is_loaded && return 0
  launchctl bootstrap "$DOMAIN" "$PLIST"
}

write_plist() {
  local node launcher
  node="$(command -v node)"
  # 入口必须是 node：仓库在外置盘时，launchd 直接启动的 /bin/bash 会被 macOS 拒绝访问且不弹窗，
  # node 则会弹出授权请求，子进程沿用其授权。入口内联在 plist 里，先等外置盘挂载
  launcher='const fs = require("node:fs");
const { spawn } = require("node:child_process");
const script = process.argv[1] + "/scripts/service.sh";
(async () => {
  while (!fs.existsSync(script)) {
    console.log("等待仓库目录可用: " + script);
    await new Promise(r => setTimeout(r, 5000));
  }
  console.log("读取仓库；若停在这里，请在系统弹窗中允许 node 访问该宗卷");
  fs.readFileSync(script);
  spawn("/bin/bash", [script, "run"], { stdio: "inherit" })
    .on("exit", code => process.exit(code ?? 1));
})();'
  mkdir -p "$(dirname "$PLIST")" "$LOG_DIR"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$(xml_escape "$node")</string>
        <string>-e</string>
        <string>$(xml_escape "$launcher")</string>
        <string>$(xml_escape "$REPO")</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>$(xml_escape "$(dirname "$node"):$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")</string>
        <key>LANG</key>
        <string>en_US.UTF-8</string>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>30</integer>
    <key>StandardOutPath</key>
    <string>$(xml_escape "$LOG_FILE")</string>
    <key>StandardErrorPath</key>
    <string>$(xml_escape "$LOG_FILE")</string>
</dict>
</plist>
EOF
  plutil -lint -s "$PLIST"
}

env_value() { (cd "$REPO" && node --env-file .env -p "process.env.$1 ?? ''"); }

check_webhook_port() {
  [ -n "$(env_value GITLAB_NOTIFY_CHANNEL)" ] || return 0
  local port
  port="$(env_value GITLAB_WEBHOOK_PORT)"
  port="${port:-3000}"
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN; then
    die "Webhook 端口 $port 已被上面的进程占用（若是 socat 转发，请先停用，见 docs/setup-guide.md）"
  fi
}

install_service() {
  command -v node >/dev/null || die "未找到 node"
  [ -f "$REPO/.env" ] || die "缺少 $REPO/.env"
  [ -d "$REPO/node_modules" ] || die "请先运行 npm install"
  stop_service
  check_webhook_port
  write_plist
  start_service
  echo "已安装并启动，日志: $LOG_FILE"
}

show_status() {
  if ! is_loaded; then
    echo "未运行"
    return 1
  fi
  launchctl print "$DOMAIN/$LABEL" | grep -E '^[[:space:]](state|pid|runs|last exit code) = '
}

# 由 launchd 调用
run_bot() {
  cd "$REPO"
  echo "=== $(date '+%F %T') 启动 ==="
  node --env-file .env scripts/update-sdk.mjs
  npm run build
  exec node --env-file .env dist/app.js
}

[ "$(uname)" = Darwin ] || die "仅支持 macOS"

case "${1:-}" in
  install) install_service ;;
  uninstall) stop_service; rm -f "$PLIST"; echo "已卸载" ;;
  start) start_service ;;
  stop) stop_service ;;
  restart) stop_service; start_service ;;
  status) show_status ;;
  logs) mkdir -p "$LOG_DIR"; exec tail -n 100 -F "$LOG_FILE" ;;
  run) run_bot ;;
  *) usage; exit 1 ;;
esac
