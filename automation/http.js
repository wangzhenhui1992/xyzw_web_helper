import { Buffer } from "node:buffer";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { TaskError } from "../src/tasks/run.js";

import { consoleEntry, pageNotFound } from "./consoleEntry.js";
import { callbackPath, createDouyin, serveDouyinCallback } from "./douyin.js";
import { forwardLogin, loginRoute } from "./login.js";
import { MfaError } from "./mfa.js";
import { PlanConflict } from "./scheduler.js";
import { createUsers } from "./users.js";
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
  scheduler: owner,
  schedulers,
  bootstrap,
  forceInitialChange = false,
  access,
  dist,
  origin,
  loginPath,
  loginRequest = forwardLogin,
  douyin,
  devicesPath = ":memory:",
  now: clock = Date.now,
}) {
  const entry =
    loginPath === undefined ? null : consoleEntry(loginPath, access, origin);
  const httpSite = origin?.startsWith("http://");
  const scan = createDouyin(douyin, clock);
  const flags = `Path=/api/; HttpOnly; SameSite=Strict${origin?.startsWith("https://") ? "; Secure" : ""}`;
  const users = createUsers({
    devicesPath,
    access,
    bootstrap,
    forceInitialChange,
    clock,
  });
  const forUser = (id) =>
    schedulers ? schedulers.forUser(id) : id === 1 ? owner : null;
  // Bound the password hashing work as well as the login rate.
  let attempts = [];
  let hashing = 0;
  const busy = () => hashing >= 2;
  async function hashJob(action) {
    hashing++;
    try {
      return await action();
    } finally {
      hashing--;
    }
  }
  // Serialize authentication, including first-login password replacement.
  // Recheck the guard when each queued request reaches the front.
  let loginQueue = Promise.resolve();
  let waiting = 0;
  function enqueueLogin(check) {
    waiting++;
    const result = loginQueue.then(check);
    loginQueue = result
      .catch(() => {})
      .finally(() => {
        waiting--;
      });
    return result;
  }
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
      if (httpSite && req.headers.host !== new URL(origin).host)
        return json(403, {});
      if (
        origin?.startsWith("https://") &&
        req.headers.host !== new URL(origin).host &&
        !/^(?:localhost|127\.0\.0\.1):\d+$/.test(req.headers.host)
      )
        return json(403, {});
      const entered = !entry || entry.allowed(req);
      if (entry && path === loginPath && req.method === "GET") {
        res.setHeader("Set-Cookie", entry.cookie);
        res.writeHead(303, { Location: "/" });
        return res.end();
      }
      if (!entered && !path.startsWith("/api/")) {
        if (req.method === "GET" || req.method === "HEAD")
          return pageNotFound(req, res);
        return json(404, {});
      }
      if (!entered && path === "/api/automation/login") return json(404, {});
      if (path.startsWith("/api/")) {
        const allowed = origin || `http://${req.headers.host}`;
        if (
          !origin &&
          !/^(?:localhost|127\.0\.0\.1):\d+$/.test(req.headers.host)
        )
          return json(403, {});
        if (path === callbackPath) {
          if (req.method !== "GET" || !scan.enabled(allowed))
            return json(404, {});
          return serveDouyinCallback(res);
        }
        const token = req.headers.cookie?.match(
          /(?:^|;\s*)xyzw_admin=([\w-]{43})(?:;|$)/,
        )?.[1];
        const digest = users.identify(token, allowed);
        const current = () => users.current(digest);
        const user = current();
        const sameUser = () => user && current()?.id === user.id;
        const tabOwner = req.headers["x-xyzw-account"];
        const wrongUser = () => tabOwner !== String(user.id);
        const expired = () =>
          json(401, {
            error: "请先登录账号",
            ...(entered && path === "/api/automation/workspace"
              ? { ...users.loginLock(), sessionExpired: !!token }
              : null),
          });
        if (!path.startsWith("/api/automation/")) {
          const route = loginRoute(req.method, url);
          if (!route) return json(404, {});
          // HTTP browsers may omit Sec-Fetch-Site. Require an explicit
          // application header, reject cross-site requests and never enable CORS.
          if (
            req.headers["x-xyzw"] !== "1" ||
            (req.headers["sec-fetch-site"] &&
              req.headers["sec-fetch-site"] !== "same-origin") ||
            ((req.method === "POST" || req.headers.origin) &&
              req.headers.origin !== allowed)
          )
            return json(403, {});
          if (!user || wrongUser()) return expired();
          const data = req.method === "POST" ? await readBytes(req) : undefined;
          if (!sameUser()) return expired();
          // Switching QR channels must also release the outstanding upstream poll.
          const controller = new AbortController();
          const abort = () => controller.abort();
          res.once("close", abort);
          let response;
          try {
            response = await loginRequest(route, data, controller.signal);
          } finally {
            res.off("close", abort);
          }
          if (res.destroyed) return;
          if (!sameUser()) return expired();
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
            error: "请使用本站登录入口",
          });
        const action = path.slice(16);
        if (action === "login") {
          const locked = (lock) => {
            res.setHeader("Retry-After", String(lock.retryAfter));
            return json(429, { error: "登录已暂停，请在恢复后重试", ...lock });
          };
          const limited = () =>
            json(429, { error: "登录过于频繁，请稍后再试" });
          const pause = users.loginLock();
          if (pause) return locked(pause);
          const data = await body(req, 4096);
          if (waiting >= 8) return limited();
          return await enqueueLogin(async () => {
            const lock = users.loginLock();
            if (lock) return locked(lock);
            const now = clock();
            attempts = attempts.filter((t) => now - t < 60000);
            if (attempts.length >= 8 || busy()) return limited();
            const auth = await hashJob(() =>
              users.authenticate(data, allowed, httpSite),
            );
            if (!auth) {
              attempts.push(now);
              const active = users.loginLock();
              if (active) return locked(active);
              return json(401, { error: "用户名或密码不正确" });
            }
            if (auth.requireChange || auth.requireMfa) return json(200, auth);
            const { row, remember: trusted, recovered } = auth;
            const session = users.issue(row, allowed, trusted, recovered);
            users.revoke(digest);
            scan.revoke(digest);
            const cookies = [
              `xyzw_admin=${session.token}; ${flags}${trusted ? `; Max-Age=${session.lifetime}` : ""}`,
            ];
            if (entry) cookies.push(entry.cookie);
            res.setHeader("Set-Cookie", cookies);
            return json(200, { ok: true });
          });
        }
        if (
          !user ||
          ((action !== "workspace" || tabOwner !== undefined) && wrongUser())
        )
          return expired();
        const data = await body(
          req,
          action === "workspace-save"
            ? 32 * 1024 * 1024
            : action === "renewal" || action === "run-batch"
              ? 132 * 1024
              : undefined,
        );
        if (!sameUser()) return expired();
        const logout = () => {
          users.revoke(digest);
          scan.revoke(digest);
          const cookies = [`xyzw_admin=; Max-Age=0; ${flags}`];
          if (entry && entered) cookies.push(entry.cookie);
          res.setHeader("Set-Cookie", cookies);
          return json(200, { ok: true });
        };
        if (action === "logout") return logout();
        if (action === "login-notice-read") {
          if (user.role !== "admin")
            return json(403, { error: "仅管理员可确认登录提醒" });
          return json(200, {
            loginNotice: users.acknowledgeLoginNotice(user, data?.lockedAt),
          });
        }
        if (action === "douyin-config")
          return json(200, { enabled: scan.enabled(allowed) });
        if (action === "douyin-start")
          return json(200, scan.start(digest, allowed));
        if (action === "douyin-cancel") {
          scan.cancel(digest, data?.state);
          return json(200, { ok: true });
        }
        if (action === "douyin-complete") {
          try {
            const result = await scan.complete(digest, data);
            return sameUser() ? json(200, result) : expired();
          } catch (error) {
            if (!sameUser()) return expired();
            throw error;
          }
        }
        if (
          [
            "mfa-start",
            "mfa-confirm",
            "mfa-cancel",
            "mfa-disable",
            "mfa-regenerate",
          ].includes(action)
        ) {
          if (httpSite)
            return json(403, { error: "请通过 HTTPS 管理多因素认证" });
          if (busy()) return json(429, { error: "请稍后再试" });
          const result = await hashJob(() =>
            users.manageMfa(user, digest, action, data ?? {}),
          );
          return sameUser() ? json(200, result) : expired();
        }
        if (action === "change-password") {
          if (busy()) return json(429, { error: "请稍后再试" });
          await hashJob(() => users.change(user, digest, data));
          return logout();
        }
        if (action === "sign-out-others") {
          users.signOutOthers(user.id, digest);
          return json(200, { ok: true });
        }
        if (
          ["users", "create-user", "reset-member", "set-disabled"].includes(
            action,
          )
        ) {
          if (user.role !== "admin")
            return json(403, { error: "仅管理员可管理用户" });
          if (action === "users")
            return json(200, {
              users: users.list().map((row) => ({
                ...row,
                roles:
                  row.disabled || (row.pending && !row.lastLogin)
                    ? []
                    : forUser(row.id).roleSummaries(),
              })),
            });
          if (!schedulers) return json(403, { error: "未启用多用户存储" });
          if (action === "set-disabled") {
            users.setDisabled(data, (id) => forUser(id).suspendAll());
            return json(200, { ok: true });
          }
          if (busy()) return json(429, { error: "请稍后再试" });
          return json(
            200,
            await hashJob(() =>
              action === "reset-member"
                ? users.resetMember(data, () => current()?.role === "admin")
                : users.create(
                    data?.username,
                    () => current()?.role === "admin",
                  ),
            ),
          );
        }
        const scheduler = forUser(user.id);
        if (
          ["workspace", "workspace-save", "workspace-claim"].includes(action)
        ) {
          if (action === "workspace-claim")
            return json(200, scheduler.workspace.claim(data, clock()));
          if (action === "workspace")
            return json(200, {
              user: { ...user, mfa: users.mfaInfo(user.id, digest) },
              records: scheduler.workspace.read(),
              loginNotice: users.loginNotice(user),
            });
          return json(200, {
            versions: scheduler.workspace.write(data?.changes),
          });
        }
        const id = data?.id;
        if (
          [
            "authorize",
            "plan",
            "batch-plan",
            "presence",
            "renewal",
            "revoke",
            "stop",
            "run",
            "hold",
            "release",
          ].includes(action) &&
          typeof id !== "string"
        )
          throw new TaskError("缺少角色");
        switch (action) {
          case "status":
            return json(200, {
              ...scheduler.status(),
              mfa: users.mfaInfo(user.id, digest),
              loginNotice: users.loginNotice(user),
            });
          case "authorize":
            return json(200, {
              gameId: await scheduler.authorize(data),
              revision: scheduler.revision(id),
              ...(data.startFree === true ? { freeEnabled: true } : {}),
            });
          case "plan":
            scheduler.configure(data, data.plan);
            break;
          case "batch-plan":
            scheduler.batchPlan(data, data.changes);
            break;
          case "presence":
            scheduler.presence(data, data.enabled);
            break;
          case "renewal":
            scheduler.renewal(id, data);
            break;
          case "revoke":
            scheduler.revoke(data);
            break;
          case "stop":
            scheduler.stop(id);
            break;
          case "run":
            return json(200, {
              ok: true,
              n: scheduler.enqueue(data, data.mode, data.once),
            });
          case "run-batch":
            return json(200, scheduler.enqueueBatch(data ?? {}));
          case "release":
            return json(200, scheduler.release(id, data.owner, data.uncertain));
          case "hold":
            scheduler.hold(id, data.owner, data.renew, data.game);
            if (data.game) return json(200, { ok: true, window: true });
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
        // Renew even a pre-upgrade entry on page navigation, never the session.
        if (entry) res.setHeader("Set-Cookie", entry.cookie);
        return res.end(
          readFileSync(file, "utf8").replace(
            "<head>",
            httpSite
              ? '<head><meta name="xyzw-storage" content="database"><meta name="xyzw-http" content="allowlist">'
              : '<head><meta name="xyzw-storage" content="database">',
          ),
        );
      }
      createReadStream(file)
        .on("error", () => res.destroy())
        .pipe(res);
    } catch (e) {
      if (!res.headersSent && e instanceof MfaError) {
        if (e.retryAfter) res.setHeader("Retry-After", String(e.retryAfter));
        return json(e.status, { error: e.message, retryAfter: e.retryAfter });
      }
      if (!res.headersSent)
        json(
          e instanceof WorkspaceConflict || e instanceof PlanConflict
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
  server.startSchedulers = () => {
    for (const user of users.list())
      if (!user.disabled && (user.id === 1 || !user.pending || user.lastLogin))
        forUser(user.id);
    schedulers.tick();
  };
  server.once("close", () => users.close());
  return server;
}
