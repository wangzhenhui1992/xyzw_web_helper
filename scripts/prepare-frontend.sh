#!/usr/bin/env bash
# start.command 持有启动锁后调用。构建机也可在项目根目录单独执行 build。
set -eu

mode=${1:-start}
archive=${2:-}
revision=""
inputs=(src public index.html package.json pnpm-lock.yaml vite.config.js uno.config.ts worker.js .nvmrc
  'tsconfig*.json' ':(exclude)src/auto-imports.d.ts' ':(exclude)src/typed-router.d.ts')
if [[ -d .git || -f .git ]] && command -v git >/dev/null; then
  if changes=$(git status --porcelain --untracked-files=normal -- "${inputs[@]}") && [[ -z "$changes" ]]; then
    revision=$(git rev-parse --verify HEAD 2>/dev/null) || revision=""
  fi
fi

matches_revision() {
  [[ -n "$revision" && -f "$1/.xyzw-revision" ]] &&
    node scripts/frontend-build.mjs verify "$1" "$revision"
}

if [[ "$mode" != build && -z "$archive" ]] && matches_revision dist; then
  echo "使用本机已有的前端构建（${revision:0:8}）。"
  exit 0
fi

origin=$(git remote get-url origin 2>/dev/null) || origin=""
repo=wangzhenhui1992/xyzw_web_helper
case "${origin%.git}" in
  "https://github.com/$repo"|"git@github.com:$repo"|"ssh://git@github.com/$repo") official=true ;;
  *) official=false ;;
esac

mkdir -p .cache
stage=$(mktemp -d .cache/frontend.XXXXXXXX)
replacing=false
had_previous=false
cleanup() {
  if [[ "$replacing" == true && ( "$had_previous" == false || -e "$stage/previous" || -L "$stage/previous" ) ]]; then
    if [[ -e dist || -L dist ]]; then mv -- dist "$stage/incomplete"; fi
    if [[ -e "$stage/previous" || -L "$stage/previous" ]]; then
      mv -- "$stage/previous" dist || return 1
    fi
  fi
  rm -rf -- "$stage"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
save_previous() {
  if [[ -e dist || -L dist ]]; then had_previous=true; fi
  replacing=true
  if [[ "$had_previous" == true ]]; then mv -- dist "$stage/previous"; fi
}

install_archive() {
  if ! tar --no-same-owner -xzf "$1" -C "$stage" dist || ! matches_revision "$stage/dist"; then
    echo "预构建包不完整或与当前代码不符，已保留原 dist。" >&2
    exit 1
  fi
  save_previous
  mv -- "$stage/dist" dist
  replacing=false
  echo "已安装当前提交的预构建页面，跳过本机编译。"
}

if [[ -n "$archive" ]]; then
  install_archive "$archive"
  exit 0
fi

if [[ "$mode" != build && -n "$revision" && "$official" == true ]] && command -v curl >/dev/null; then
  url="https://github.com/$repo/releases/download/web-$revision/dist.tar.gz"
  echo "正在检查当前提交的预构建包（${revision:0:8}）。"
  if code=$(curl --silent --show-error --location --fail --proto '=https' --proto-redir '=https' \
      --connect-timeout 10 --max-time 120 --output "$stage/dist.tar.gz" --write-out '%{http_code}' "$url"); then
    install_archive "$stage/dist.tar.gz"
    exit 0
  fi
  echo "未能下载构建包（HTTP ${code:-000}）：$url" >&2
fi

if [[ "$mode" == prebuilt ]]; then
  echo "免编译启动需要与当前提交匹配的构建。可以下载该版本的 dist.tar.gz，然后执行 ./start.command prebuilt ./dist.tar.gz。" >&2
  exit 1
fi

echo "正在本机构建页面。"
save_previous
corepack pnpm run build
node scripts/frontend-build.mjs stamp dist "${revision:-local}"
replacing=false
