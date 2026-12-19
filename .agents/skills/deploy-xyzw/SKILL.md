---
name: deploy-xyzw
description: 部署、更新或恢复 XYZW（咸鱼之王）游戏助手前端。用于通过 SSH 或阿里云 Workbench 把指定 Git 版本的预构建包部署到 Linux 服务器，以及排查启动失败、构建内存不足、Release 下载失败或 3000 端口访问异常。
---

# 部署 XYZW 游戏助手

从任务中取目标主机、项目目录和要上线的分支或完整提交。用户说“部署最新版”时，本仓库默认取 `origin/work`。在已授权的 SSH 或 Workbench 会话中操作，复用已配置的凭据。以下服务器命令均在目标仓库根目录用 Bash 执行。

## 1. 先推送并核对目标提交，再确认主机

每次部署前先在开发端提交本次要上线的改动，执行 `git push`，再从 GitHub 读回目标分支的完整 SHA。推送失败或远端 SHA 与已验证的提交不一致时立即停止，解决问题后重新执行本步。禁止强推。默认部署 `work`，指定其他分支时替换 `branch`。用户指定完整提交时，将其作为 `requested_sha` 传入，校验它已包含在推送的分支中。

```bash
set -euo pipefail
branch=work
test "$(git branch --show-current)" = "$branch"
tip=$(git rev-parse HEAD)
target=${requested_sha:-$tip}
git merge-base --is-ancestor "$target" "$tip"
git push origin "$tip:refs/heads/$branch"
remote=$(git ls-remote --exit-code origin "refs/heads/$branch" | cut -f1)
test "$remote" = "$tip"
printf '已核对分支 %s，分支提交 %s，部署提交 %s\n' "$branch" "$tip" "$target"
```

阿里云 Workbench 可在控制端用下面的命令检查目标。`profile` 是本机已配置的 Workbench 配置名，`region` 是地域 ID，`instance` 是 ECS 实例 ID。每次 `exec` 都会打开独立的 shell，后续调用需重新进入项目目录并传入本次确定的完整 SHA 和包路径。使用 JSON 输出时也要检查远程命令的 `exit_code`。[Workbench CLI 文档](https://help.aliyun.com/zh/ecs/user-guide/connect-to-an-instance-through-workbench-cli/)

```bash
workbench exec --profile "$profile" -r "$region" -i "$instance" -c 'hostname && id -un'
```

在服务器查看 `git status --short --branch`、`git branch --show-current`、`git rev-parse HEAD`、`free -h` 和 `ss -ltnp 'sport = :3000'`。核对该仓库对应预期的 origin。若是首次安装，先在指定目录克隆目标分支。Node.js 主版本取自 `.nvmrc`，pnpm 版本取自 `package.json` 的 `packageManager`。启动器会调用 Corepack 按锁文件安装依赖。

将开发端核对过的 `branch`、`tip` 和 `target` 传入服务器会话。服务器拉取后再次核对，防止部署期间分支更新导致上线其他版本。遇到分支分叉或本地改动影响更新、构建校验时，保留现场并说明冲突。

```bash
set -e
test "$(git branch --show-current)" = "$branch"
git fetch origin "refs/heads/$branch"
test "$(git rev-parse 'FETCH_HEAD^{commit}')" = "$tip"
git merge-base --is-ancestor "$target" "$tip"
git merge-base --is-ancestor HEAD "$target"
printf '目标提交 %s\n' "$target"
```

若当前 HEAD 已是目标、`dist` 通过第 4 步校验且页面正常，直接报告已部署。若只有进程停止，且 `dist` 已校验通过，执行 `./start.command prebuilt` 后验证即可。

## 2. 在停服前准备构建包

对小内存服务器使用 `prebuilt`。从官方 Release 下载与目标**完整 SHA** 对应的包到暂存目录。以下命令需要第 1 步确定的 `target`。若发布方给出了 SHA-256 摘要，把该包的 64 位十六进制摘要设为 `release_sha256`，解包前一并核对。

```bash
set -e
mkdir -p .cache
stage=$(mktemp -d "$PWD/.cache/deploy-XXXXXXXX")
archive="$stage/dist.tar.gz"
printf '本次构建包路径 %s\n' "$archive"
url="https://github.com/wangzhenhui1992/xyzw_web_helper/releases/download/web-$target/dist.tar.gz"
curl --fail --location --proto '=https' --proto-redir '=https' \
  --connect-timeout 10 --max-time 120 --output "$archive" "$url"
if [[ -n ${release_sha256:-} ]]; then
  printf '%s  %s\n' "$release_sha256" "$archive" | sha256sum --check --status
fi
tar --no-same-owner -xzf "$archive" -C "$stage" dist
node scripts/frontend-build.mjs verify "$stage/dist" "$target"
```

- **服务器下载超时或 HTTP 000**。在能访问 GitHub 的控制端下载同一附件，通过现有 SSH 的 `scp` 或 `workbench upload --profile "$profile" -r "$region" -i "$instance" "$local_archive" "$archive"` 传到上述暂存路径。比对两端的 `sha256sum`，再在服务器执行解包和校验。若 Workbench 的 OSS 中转也失败，而且该版本发布了 `bundle-<完整 SHA>` 标签，可用以下命令获取相同文件，与 Release 附件的 SHA-256 比对后再解包。

```bash
curl -fL --proto '=https' --proto-redir '=https' --connect-timeout 10 --max-time 120 \
  -H 'Accept: application/vnd.github.raw+json' -o "$archive" \
  "https://api.github.com/repos/wangzhenhui1992/xyzw_web_helper/contents/dist.tar.gz?ref=bundle-$target"
```
- **目标提交没有发布包**。在内存充足的构建机，用干净的目标提交、项目指定的 Node.js 和 Corepack 执行下面的命令，再把包传到服务器并校验。普通 `pnpm run build` 生成的目录还缺少部署用的版本和清单。

```bash
set -e
test "$(git rev-parse HEAD)" = "$target"
corepack pnpm install --frozen-lockfile
bash scripts/prepare-frontend.sh build
node scripts/frontend-build.mjs verify dist "$target"
tar -czf dist.tar.gz dist
```

## 3. 切换后台服务

升级前记下当前服务的提交，并保留可用的旧包或已校验的旧 `dist` 副本，便于恢复。构建包准备好后再快进到已固定的目标。启动器遇到已运行的进程会直接返回，因此更新时需显式停止项目自己的进程。首次启动时 `stop` 可安全重复执行。若发现 3000 被其他进程占用，先确认其归属。

```bash
set -e
git merge --ff-only "$target"
test "$(git rev-parse HEAD)" = "$target"
./start.command stop
./start.command prebuilt "$archive"
```

看到启动成功后可关闭会话。启动失败时读取这次输出中指定的 `logs/.vite-start.*`。成功后的日志是 `logs/vite.log`。若切换后验收失败，先用本目录的 `./start.command stop` 停掉失败的版本，再在先前记录的提交对应的干净检出目录中，用匹配的旧包恢复服务，并以旧 SHA 执行下面的检查。

## 4. 独立验证并交付

重新连接服务器，进入项目目录，确认 HEAD 等于本次固定的目标 SHA。执行以下命令，检查构建清单、监听端口，以及首页和入口 JS 的实际字节。使用启动日志给出的协议和端口，以下为默认 HTTP 地址。

```bash
set -euo pipefail
test "$(git rev-parse HEAD)" = "$target"
node scripts/frontend-build.mjs verify dist "$target"
ps -p "$(cat pids/vite.pid)" -o pid=,args=
ss -ltn 'sport = :3000'
base=http://127.0.0.1:3000
curl -fsS --max-time 10 "$base/" | cmp - dist/index.html
entry=$(grep -oE 'src="/assets/[^"]+\.js"' dist/index.html | head -n 1 | cut -d '"' -f 2)
test -n "$entry"
curl -fsS --max-time 10 "$base$entry" | cmp - "dist$entry"
```

报告实际部署的提交、访问地址和验证结果。若用户需要公网访问，再从预期客户端网络请求页面。本机验证通过而外部超时时，检查监听地址、实例公网 IP、安全组来源和主机防火墙。调整放行规则前需明确获准的来源和端口。
