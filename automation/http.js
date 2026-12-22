import { Buffer } from "node:buffer";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { TaskError } from "../src/tasks/run.js";
import { forwardLogin, loginRoute } from "./login.js";
import { WorkspaceConflict } from "./workspace.js";

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};
async function readBytes(req, limit = 32768) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new TaskError("请求太大");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function body(req, limit) {
  const data = await readBytes(req, limit);
  try {
    return JSON.parse(data.toString());
  } catch {
    throw new TaskError("请求格式错误");
  }
}

export function createApp({
  scheduler,
  access,
  dist,
  origin,
  loginRequest = forwardLogin,
  devicesPath = ":memory:",
  now: clock = Date.now,
}) {
  const flags = `Path=/api/; HttpOnly; SameSite=Strict${origin ? "; Secure" : ""}`;
  const sessions = new Map();
  const lifetime = 30 * 86400;
  const devices = new DatabaseSync(devicesPath);
  devices.exec(
    "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)",
  );
  const lookup = devices.prepare("SELECT expires FROM devices WHERE id=?");
  const forget = devices.prepare("DELETE FROM devices WHERE id=?");
  const remember = devices.prepare("INSERT INTO devices VALUES (?,?)");
  // Bind the cookie to this deployment and invalidate it on admin-key rotation.
  const deviceId = (token, site) =>
    createHmac("sha256", access).update(`${site}\n${token}`).digest("hex");
  let attempts = [];
  const root = resolve(dist);
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
    );
    function json(status, payload) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    }
    try {
      if (!req.url.startsWith("/") || req.url.startsWith("//"))
        return json(400, {});
      const url = new URL(req.url, "http://localhost");
      const path = url.pathname;
      if (path.startsWith("/api/")) {
        const allowed = origin || `http://${req.headers.host}`;
        if (
          !origin &&
          !/^(?:localhost|127\.0\.0\.1):\d+$/.test(req.headers.host)
        )
          return json(403, {});
        const now = clock();
        for (const [id, end] of sessions) if (now >= end) sessions.delete(id);
        const token = req.headers.cookie?.match(
          /(?:^|;\s*)xyzw_admin=([\w-]{43})(?:;|$)/,
        )?.[1];
        const digest = token && deviceId(token, allowed);
        const authenticated =
          token && (sessions.has(token) || lookup.get(digest)?.expires > now);
        function revoke() {
          sessions.delete(token);
          if (digest) forget.run(digest);
        }
        if (!path.startsWith("/api/automation/")) {
          const route = loginRoute(req.method, url);
          if (!route) return json(404, {});
          if (
            req.method === "GET"
              ? req.headers["sec-fetch-site"] !== "same-origin"
              : req.headers.origin !== allowed
          )
            return json(403, {});
          if (!authenticated) return json(401, { error: "请先连接托管服务" });
          const data = req.method === "POST" ? await readBytes(req) : undefined;
          const response = await loginRequest(route, data);
          res.writeHead(response.status, {
            "Content-Type": "text/plain; charset=utf-8",
          });
          res.end(response.body);
          return;
        }
        if (
          req.method !== "POST" ||
          req.headers.origin !== allowed ||
          req.headers["content-type"] !== "application/json" ||
          req.headers["x-xyzw"] !== "1"
        )
          return json(403, {
            error: "需要通过本地隧道或已配置的 HTTPS 入口访问",
          });
        const action = path.slice(16);
        if (action === "login") {
          attempts = attempts.filter((t) => now - t < 60000);
          if (attempts.length >= 8)
            return json(429, { error: "请一分钟后再试" });
          const data = await body(req);
          const provided = Buffer.from(String(data?.key ?? ""));
          const secret = Buffer.from(access);
          if (
            !secret.length ||
            secret.length !== provided.length ||
            !timingSafeEqual(secret, provided)
          ) {
            attempts.push(now);
            return json(401, { error: "管理密钥错误" });
          }
          const session = randomBytes(32).toString("base64url");
          revoke();
          const trusted = data.remember === true;
          if (trusted) {
            devices.prepare("DELETE FROM devices WHERE expires<=?").run(now);
            remember.run(deviceId(session, allowed), now + lifetime * 1000);
          } else sessions.set(session, now + 12 * 3600000);
          res.setHeader(
            "Set-Cookie",
            `xyzw_admin=${session}; ${flags}${trusted ? `; Max-Age=${lifetime}` : ""}`,
          );
          return json(200, { ok: true });
        }
        if (!authenticated) return json(401, { error: "请先连接托管服务" });
        const data = await body(
          req,
          action === "workspace-save" ? 32 * 1024 * 1024 : undefined,
        );
        // The session can expire or be revoked while a large import is uploading.
        if (
          ["workspace", "workspace-save", "workspace-claim"].includes(action)
        ) {
          if (!(
            (sessions.get(token) ?? 0) > clock() ||
            lookup.get(digest)?.expires > clock()
          ))
            return json(401, { error: "请重新验证设备" });
          if (action === "workspace-claim")
            return json(200, scheduler.workspace.claim(data, clock()));
          if (action === "workspace")
            return json(200, { records: scheduler.workspace.read() });
          return json(200, {
            versions: scheduler.workspace.write(data?.changes),
          });
        }
        const id = data?.id;
        if (
          [
            "authorize",
            "plan",
            "presence",
            "revoke",
            "stop",
            "run",
            "hold",
          ].includes(action) &&
          typeof id !== "string"
        )
          throw new TaskError("缺少角色");
        switch (action) {
          case "logout":
            revoke();
            res.setHeader("Set-Cookie", `xyzw_admin=; Max-Age=0; ${flags}`);
            break;
          case "status":
            return json(200, scheduler.status());
          case "authorize":
            return json(200, {
              gameId: await scheduler.authorize(data),
              ...(data.startFree === true ? { freeEnabled: true } : {}),
            });
          case "plan":
            scheduler.configure(id, data.plan);
            break;
          case "presence":
            scheduler.presence(id, data.enabled);
            break;
          case "revoke":
            scheduler.revoke(id);
            break;
          case "stop":
            scheduler.stop(id);
            break;
          case "run":
            scheduler.enqueue(id, data.mode);
            break;
          case "hold":
            scheduler.hold(id);
            break;
          default:
            return json(404, {});
        }
        return json(200, { ok: true });
      }
      if (!["HEAD", "GET"].includes(req.method)) return json(405, {});
      const resource = decodeURIComponent(path);
      if (resource.split("/").some((p) => p.startsWith(".")))
        return json(404, {});
      const file = resolve(
        root,
        `.${extname(resource) ? resource : "/index.html"}`,
      );
      if (
        !file.startsWith(root + sep) ||
        !statSync(file, { throwIfNoEntry: false })?.isFile()
      )
        return json(404, {});
      res.setHeader(
        "Content-Type",
        mime[extname(file).toLowerCase()] ?? "application/octet-stream",
      );
      if (req.method === "HEAD") return res.end();
      // A missing API or a network outage must never downgrade a database page
      // to a standalone page. Select the mode before application stores load.
      if (file === resolve(root, "index.html")) {
        return res.end(
          readFileSync(file, "utf8").replace(
            "<head>",
            '<head><meta name="xyzw-storage" content="database">',
          ),
        );
      }
      createReadStream(file)
        .on("error", () => res.destroy())
        .pipe(res);
    } catch (e) {
      if (!res.headersSent)
        json(
          e instanceof WorkspaceConflict
            ? 409
            : e instanceof TaskError
              ? 400
              : 500,
          {
            error: e instanceof TaskError ? e.message : "服务暂时不可用",
          },
        );
    }
  });
  server.once("close", () => devices.close());
  return server;
}
