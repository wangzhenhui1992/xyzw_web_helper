#!/bin/bash
set -e

cd "$(dirname "$0")"
vite_cli="$(pwd -P)/node_modules/vite/bin/vite.js"
pid_file=pids/vite.pid
log_file=logs/vite.log

# 核对本仓库的 Vite 命令，忽略上一次运行留下的失效 PID。
is_project_vite() {
  local cmd
  [[ "$1" =~ ^[1-9][0-9]*$ ]] || return 1
  cmd=$(ps -ww -p "$1" -o command=) || return 1
  cmd=${cmd% --open}
  [[ "$cmd" == "node $vite_cli preview --port 3000 --strictPort" ]] && return 0
  [[ "${2:-}" != preview && "$cmd" == "node $vite_cli --strictPort" ]]
}

mode=${1:-start}
if (( $# > 2 )) || [[ $# == 2 && "$mode" != prebuilt ]]; then
  echo "用法：./start.command [start|prebuilt [dist.tar.gz]|stop]" >&2
  exit 2
fi
if [[ "$mode" == start || "$mode" == prebuilt ]]; then
  # 两个启动器同时写 dist 时，后一次构建会清空前一次的文件。
  mkdir -p pids
  marker=pids/.vite-start.$$
  pending_pid=""
  finish_start() {
    if is_project_vite "$pending_pid" preview; then
      kill -TERM "$pending_pid" 2>/dev/null || true
    fi
    rm -f "$marker"
  }
  trap finish_start EXIT
  trap 'exit 1' HUP INT TERM
  LC_ALL=C ps -p "$$" -o lstart= > "$marker"
  for other in pids/.vite-start.*; do
    [[ "$other" != "$marker" && -f "$other" ]] || continue
    IFS= read -r started < "$other" || continue
    live=$(LC_ALL=C ps -p "${other##*.}" -o lstart= 2>/dev/null) || continue
    if [[ "$live" == "$started" ]]; then
      echo "检测到并发启动，请等待构建结束后再运行 ./start.command。" >&2
      exit 1
    fi
  done
fi

pid=""
if [[ -f "$pid_file" ]]; then
  IFS= read -r pid < "$pid_file" || true
fi
case "$mode" in
  stop)
    if ! is_project_vite "$pid"; then
      echo "静态预览未运行。"
      exit 0
    fi
    kill -TERM "$pid"
    for ((i=0; i<100; i++)); do
      if ! is_project_vite "$pid"; then
        if [[ -f "$pid_file" && "$(<"$pid_file")" == "$pid" ]]; then
          rm -f "$pid_file"
        fi
        echo "静态预览已停止。"
        exit 0
      fi
      sleep 0.1
    done
    echo "服务仍在停止中（PID $pid），请查看 $log_file。" >&2
    exit 1
    ;;
  start|prebuilt)
    if is_project_vite "$pid" preview; then
      echo "静态预览已运行（PID $pid）。日志：$log_file"
      exit 0
    fi
    if is_project_vite "$pid"; then
      echo "旧版开发服务仍在运行（PID $pid）。请执行 ./start.command stop && ./start.command 切换到新版。"
      exit 0
    fi
    ;;
  *) echo "用法：./start.command [start|prebuilt [dist.tar.gz]|stop]" >&2; exit 2 ;;
esac

node_major=$(cat .nvmrc)
if [[ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" != "$node_major" ]]; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [[ ! -s "$NVM_DIR/nvm.sh" ]]; then
    echo "请先安装 Node.js $node_major（含 Corepack），再双击此脚本。" >&2
    exit 1
  fi
  . "$NVM_DIR/nvm.sh" --no-use
  nvm use || nvm install
fi

corepack pnpm install --frozen-lockfile
bash scripts/prepare-frontend.sh "$mode" "${2:-}"
mkdir -p logs pids
startup_log=$(mktemp logs/.vite-start.XXXXXXXX)
echo "正在启动 Vite，启动日志：$startup_log"
vite_args=(preview --port 3000 --strictPort)
if [[ "$OSTYPE" == darwin* ]]; then
  vite_args+=(--open)
fi

# 建立独立会话，关闭终端时 Vite 和它启动的子进程可以继续运行。
# CI 模式让 Vite 忽略标准输入结束事件。关闭日志颜色以便匹配就绪地址。
pid=$(env -u FORCE_COLOR CI=true NO_COLOR=1 node --input-type=commonjs -e '
  const { spawn } = require("node:child_process");
  const child = spawn("node", process.argv.slice(1), {
    detached: true,
    stdio: ["ignore", 2, 2],
  });
  child.once("spawn", () => {
    process.stdout.write(String(child.pid));
    child.unref();
  });
' "$vite_cli" "${vite_args[@]}" 2>"$startup_log")
pending_pid=$pid
address_pattern='(Local|Network):.*https?://'
for ((i=0; i<300; i++)); do
  if ! is_project_vite "$pid"; then
    break
  fi
  if grep -Eq "$address_pattern" "$startup_log"; then
    # 只有成功监听的实例能发布自己的日志和 PID。
    mv -f "$startup_log" "$log_file"
    printf '%s\n' "$pid" > "$pid_file.$pid"
    mv -f "$pid_file.$pid" "$pid_file"
    pending_pid=""
    grep -Em1 "$address_pattern" "$log_file"
    echo "静态预览已启动（PID $pid），可以关闭终端。后台托管请使用 pnpm run automation。"
    echo "查看日志：tail -f $log_file"
    echo "停止服务：./start.command stop"
    exit 0
  fi
  sleep 0.2
done

cat "$startup_log" >&2
if (( i == 300 )); then
  echo "静态预览启动超时，未在日志中读到 Vite 的访问地址。日志：$startup_log" >&2
else
  echo "静态预览启动失败，未检测到本项目的 Vite 进程。日志：$startup_log" >&2
fi
exit 1
