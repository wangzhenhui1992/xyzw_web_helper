import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import process from "node:process";
import { createApp } from "./http.js";
import { createScheduler } from "./scheduler.js";

process.umask(0o077);
const port = Number(process.env.XYZW_PORT || 3100);
const dir = resolve(
  process.env.XYZW_STATE || join(homedir(), ".local/state/xyzw"),
);
const keys = resolve(process.env.XYZW_KEYS || join(homedir(), ".config/xyzw"));
const origin = process.env.XYZW_ORIGIN;
if (
  origin &&
  (!origin.startsWith("https://") || new URL(origin).origin !== origin)
)
  throw new Error("XYZW_ORIGIN 必须为 HTTPS 源地址");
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
// Acquire the loopback listener before recovering any interrupted jobs.
let scheduler;
const server = createApp({
  dist,
  devicesPath: join(dir, "devices.sqlite"),
  access,
  origin,
  scheduler: new Proxy({}, { get: (_, prop) => scheduler[prop] }),
});
server.listen(port, "127.0.0.1", () => {
  scheduler = createScheduler({ path, key });
  scheduler.tick();
  setInterval(() => scheduler.tick(), 15000);
  console.log(
    `托管服务已启动 http://127.0.0.1:${port} ，管理密钥文件 ${join(keys, "admin.key")}`,
  );
});
