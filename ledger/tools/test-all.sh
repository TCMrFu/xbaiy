#!/usr/bin/env bash
# 一条命令跑完十套测试。
#   默认：九套本地（无网络、无副作用）
#   --online：额外跑 gist-config.py（真调 GitHub API，脚本自带备份/还原）
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE" || exit 1

CDP_DIR="${HOME}/.workbuddy/skills/browser-automation-cdp/scripts"
PORT=8779
ONLINE=0

usage() {
  cat <<'EOF'
用法: ./test-all.sh [--online]

  默认       跑六套本地测试（无网络、无副作用）
  --online   额外跑 gist-config.py（真调 GitHub API，会先备份真实库、跑完还原）
             需要环境变量 GH_TOKEN 与 SYNC_PASS
EOF
}

for a in "$@"; do
  case "$a" in
    --online) ONLINE=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数：$a"; usage; exit 2 ;;
  esac
done

names=()
codes=()

run() {
  local name="$1"; shift
  printf '\n▶ %s\n' "$name"
  "$@"
  codes+=("$?")
  names+=("$name")
}

# ---------- 真实 API 那套的依赖：本地服务 + 调试浏览器 ----------
SERVE_PID=""
cleanup() {
  [ -n "$SERVE_PID" ] && kill "$SERVE_PID" 2>/dev/null
}
trap cleanup EXIT

up() { curl -fsS -m 2 --noproxy '*' "http://127.0.0.1:$1" >/dev/null 2>&1; }

ensure_serve() {
  if up "$PORT/index.html"; then
    echo "  8779 已在运行，复用"
    return 0
  fi
  python serve-local.py "$PORT" >/dev/null 2>&1 &
  SERVE_PID=$!
  for _ in $(seq 1 40); do
    up "$PORT/index.html" && return 0
    sleep 0.2
  done
  echo "  本地服务起不来（:$PORT）" >&2
  return 1
}

ensure_chrome() {
  if up 9222/json/version; then
    echo "  9222 已在运行，复用"
    return 0
  fi
  if [ ! -f "$CDP_DIR/start_chrome.py" ]; then
    echo "  找不到 $CDP_DIR/start_chrome.py" >&2
    return 1
  fi
  python "$CDP_DIR/start_chrome.py" --temp >/dev/null 2>&1 || return 1
}

run_gist() {
  python gist-config.py >gist-config.json 2>gist-config.err
  local rc=$?
  if [ "$rc" -eq 0 ]; then echo "  结果写入 tools/gist-config.json"; fi
  return "$rc"
}

# ---------- 六套本地 ----------
run crypto       node test-crypto.cjs
run sync         node test-sync.cjs
run transport    node test-transport.cjs
run lock         node test-lock.cjs
run crossdevice  node test-crossdevice.cjs
run gist-cleanup python test-gist-cleanup.py
run import       node test-import.cjs
run sites        node test-sites.cjs
run query        node test-query.cjs

# ---------- 第七套：真实 Gist ----------
if [ "$ONLINE" = 1 ]; then
  if [ -z "${GH_TOKEN:-}" ] || [ -z "${SYNC_PASS:-}" ]; then
    echo
    echo "跳过 gist-config：需要 GH_TOKEN 与 SYNC_PASS"
  elif ensure_serve && ensure_chrome; then
    run gist-config run_gist
  else
    echo
    echo "跳过 gist-config：依赖没起来"
    codes+=("1"); names+=("gist-config")
  fi
fi

# ---------- 汇总 ----------
echo
echo "──────── 汇总 ────────"
fail=0
for i in "${!names[@]}"; do
  if [ "${codes[$i]}" -eq 0 ]; then s=PASS; else s=FAIL; fail=1; fi
  printf '  %-4s %-14s exit=%s\n' "$s" "${names[$i]}" "${codes[$i]}"
done
echo
[ "$fail" -eq 0 ] && echo "全部通过" || echo "有失败，看上面输出"
exit "$fail"
