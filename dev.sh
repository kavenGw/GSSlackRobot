#!/bin/bash
# macOS 前台开发模式：常驻服务在跑时先停掉，退出后恢复
cd "$(dirname "$0")" || exit 1

if scripts/service.sh status >/dev/null 2>&1; then
  echo "停止常驻服务，退出后自动恢复"
  trap 'scripts/service.sh start' EXIT
  scripts/service.sh stop || exit 1
fi

export DEBUG_CLAUDE=true
node --env-file .env scripts/update-sdk.mjs
npm run dev
