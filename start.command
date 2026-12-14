#!/bin/bash
set -e

cd "$(dirname "$0")"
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
if [[ "$OSTYPE" == darwin* ]]; then
  exec corepack pnpm run dev --open
fi
exec corepack pnpm run dev
