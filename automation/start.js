import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import process from "node:process";
import { readLoginPath } from "./consoleEntry.js";
import { createApp } from "./http.js";
import { createUserSchedulers, initialDigest } from "./users.js";

process.umask(0o077);
const port = Number(process.env.XYZW_PORT || 3000);
const dir = resolve(
  process.env.XYZW_STATE || join(homedir(), ".local/state/xyzw"),
);
const keys = resolve(process.env.XYZW_KEYS || join(homedir(), ".config/xyzw"));
const origin = process.env.XYZW_ORIGIN;
// Public HTTP is opt-in, tied to one explicit IP and port, and must be
// restricted by an upstream IP allowlist. HTTPS proxy mode stays on loopback.
const publicHttp = origin?.startsWith("http://");
if (
  origin &&
  (new URL(origin).origin !== origin ||
    !(
      origin.startsWith("https://") ||
      (publicHttp &&
        process.env.XYZW_HTTP_ALLOWLIST === "1" &&
        /^http:\/\/\d+\.\d+\.\d+\.\d+:3000$/.test(origin) &&
        port === 3000)
    ))
)
  throw new Error("请配置有效 HTTPS 来源或显式启用 IP 白名单 HTTP 3000");
const dist = resolve("dist");
if (!existsSync(join(dist, "index.html"))) throw new Error("请先构建前端");
for (const folder of [dir, keys]) {
  if (folder === dist || folder.startsWith(dist + sep))
    throw new Error("数据和密钥不得存放在静态目录");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
}
const path = join(dir, "scheduler.sqlite");
function secret(name) {
  const file = join(keys, name);
  if (!existsSync(file)) {
    if (existsSync(path)) throw new Error("密钥缺失，请先恢复备份");
    writeFileSync(file, `${randomBytes(32).toString("base64url")}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  }
  const value = readFileSync(file, "utf8").trim();
  if (!/^[\w-]{43}$/.test(value)) throw new Error("密钥格式错误");
  return value;
}
const access = secret("admin.key");
const key = Buffer.from(secret("vault.key"), "base64url");
function bootstrap() {
  // Do not assign existing personal databases to newly initialized accounts.
  if (readdirSync(dir).some((file) => /^user-\d+\.sqlite$/.test(file)))
    throw new Error("用户目录缺失，请恢复 devices.sqlite");
  const seed = join(keys, "admin.seed");
  if (existsSync(seed)) return readFileSync(seed, "utf8").trim();
  const password = randomBytes(15).toString("base64url");
  writeFileSync(join(keys, "admin.initial"), `${password}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  return initialDigest(password);
}
const schedulers = createUserSchedulers(dir, key);
const server = createApp({
  dist,
  loginPath: readLoginPath(dir),
  devicesPath: join(dir, "devices.sqlite"),
  access,
  origin,
  douyin: {
    clientKey: process.env.XYZW_DOUYIN_CLIENT_KEY,
    exchangeUrl: process.env.XYZW_DOUYIN_GAME_EXCHANGE,
  },
  schedulers,
  forceInitialChange: true,
  bootstrap,
});
// Acquire the listener before starting jobs. A second process must not
// recover in-progress work belonging to the live instance.
server.listen(port, publicHttp ? "0.0.0.0" : "127.0.0.1", () => {
  server.startSchedulers();
  setInterval(schedulers.tick, 15000);
  console.log("专用登录入口路径保存在服务数据目录的 login.path 文件中");
  console.log(`咸鱼助手已启动 ${origin || `http://127.0.0.1:${port}`}`);
});
