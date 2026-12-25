import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readLoginPath } from "../automation/consoleEntry.js";
import { createApp } from "../automation/http.js";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "console-entry-"));
  const dist = join(dir, "dist");
  mkdirSync(dist);
  writeFileSync(join(dist, "index.html"), "<html><head></head></html>");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, dist };
}

test("专用地址首次随机生成、重启复用，错误配置不会打开公共入口", (t) => {
  const { dir, dist } = fixture(t);
  const path = readLoginPath(dir);
  const file = join(dir, "login.path");
  assert.match(path, /^\/[0-9a-f]{32}$/);
  assert.equal(path, readLoginPath(dir));
  assert.equal(statSync(file).mode & 0o077, 0);
  assert(!readFileSync(join(dist, "index.html"), "utf8").includes(path));
  writeFileSync(file, "/");
  assert.throws(
    () =>
      createApp({ dist, access: "test-only", loginPath: readLoginPath(dir) }),
    /login.path/,
  );
});

test("专用入口独立于登录会话，直接提交不计数，排队登录不能绕过第三次失败", async (t) => {
  const { dir, dist } = fixture(t);
  const loginPath = readLoginPath(dir);
  const access = "synthetic-password";
  const origin = "https://fixture.invalid";
  let now = Date.UTC(2026, 11, 24);
  const app = createApp({
    access,
    dist,
    loginPath,
    origin,
    now: () => now,
    scheduler: { status: () => ({ roles: [] }) },
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`;
  const post = (action, cookie, password = "wrong") =>
    fetch(`${base}/api/automation/${action}`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-XYZW": "1",
        "X-XYZW-Account": "1",
        Cookie: cookie,
      },
      body: JSON.stringify({ username: "admin", password, remember: true }),
    });
  for (const path of [
    "/",
    "/admin/dashboard",
    "/tokens",
    "/index.html",
    "/login.path",
    "/unknown",
  ]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.text();
    assert.match(body, /404/);
    assert.doesNotMatch(body, /咸鱼|登录|xyzw|<script|<form|href=|src=/i);
    assert(!body.includes(loginPath.slice(1)));
  }
  const head = await fetch(base, { method: "HEAD" });
  assert.equal(head.status, 404);
  assert.match(head.headers.get("content-type"), /^text\/html/);
  assert.equal(await head.text(), "");
  for (let i = 0; i < 3; i++) {
    const blocked = await post("login", "xyzw_entry=unknown");
    assert.equal(blocked.status, 404);
    assert.deepEqual(await blocked.json(), {});
  }
  const enter = await fetch(base + loginPath, { redirect: "manual" });
  assert.equal(enter.status, 303);
  assert.equal(enter.headers.get("location"), "/");
  const cookie = enter.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; SameSite=Lax; Secure/);
  assert(!cookie.includes(loginPath.slice(1)));
  const entry = cookie.split(";")[0];
  const page = await fetch(`${base}/admin/dashboard`, {
    headers: { Cookie: entry },
  });
  assert.match(await page.text(), /xyzw-storage/);
  assert.equal((await post("workspace", entry)).status, 401);
  assert.equal((await post("login", "", access)).status, 404);
  const attempts = await Promise.all(
    Array.from({ length: 5 }, () => post("login", entry)),
  );
  assert.deepEqual(
    attempts.map((r) => r.status).sort(),
    [401, 401, 429, 429, 429],
  );
  assert.equal((await post("login", entry, access)).status, 429);
  const refresh = await post("workspace", entry);
  assert.equal(refresh.status, 401);
  assert.equal((await refresh.json()).retryAfter, 10800);
  assert.equal(
    (await (await post("workspace", "")).json()).lockedUntil,
    undefined,
  );
  now += 10800000;
  const ok = await post("login", entry, access);
  assert.equal(ok.status, 200);
  const [session, grant] = ok.headers.getSetCookie();
  assert.match(session, /Max-Age=2592000/);
  assert.match(grant, /Max-Age=7776000/);
  assert.notEqual(session, grant);
  const valid = session.split(";")[0];
  const status = await post("status", valid);
  assert.equal(status.status, 200);
  assert.equal((await status.json()).loginNotice.count, 1);
});

test("入口独立保留 90 天，访问旧书签续期，普通会话过期和退出后仍需登录", async (t) => {
  const { dir, dist } = fixture(t);
  const loginPath = readLoginPath(dir);
  const access = "synthetic-entry-user";
  const origin = "https://service.invalid";
  let now = Date.UTC(2026, 11, 25);
  async function serve(path) {
    const app = createApp({
      access,
      dist,
      loginPath: path,
      origin,
      now: () => now,
      scheduler: { workspace: { read: () => [] } },
    });
    app.listen(0, "127.0.0.1");
    await once(app, "listening");
    t.after(() => app.close());
    return `http://127.0.0.1:${app.address().port}`;
  }
  const base = await serve(loginPath);
  function open(path, cookie = "") {
    return fetch(base + path, {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
  }
  const first = await open(loginPath);
  const marker = first.headers.get("set-cookie");
  assert.match(marker, /HttpOnly; SameSite=Lax; Secure; Max-Age=7776000/);
  const grant = marker.split(";")[0];
  const bookmark = "/admin/game-features?manage=true";
  for (const path of [loginPath, "/", bookmark]) {
    const page = await open(path, grant);
    assert.equal(page.headers.get("set-cookie"), marker);
    assert(
      !page.headers.has("location") || page.headers.get("location") === "/",
    );
  }
  const post = (action, cookie) =>
    fetch(`${base}/api/automation/${action}`, {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-XYZW": "1",
        "X-XYZW-Account": "1",
      },
      body: JSON.stringify(
        action === "login" ? { username: "admin", password: access } : {},
      ),
    });
  const login = async () => {
    const res = await post("login", grant);
    const [session, renewed] = res.headers.getSetCookie();
    assert.doesNotMatch(session, /Max-Age/);
    assert.equal(renewed, marker);
    return `${grant}; ${session.split(";")[0]}`;
  };
  const active = await login();
  now += 11 * 3600 * 1000;
  await open(bookmark, active);
  assert.equal((await post("workspace", active)).status, 200);
  now += 3600 * 1000;
  const expired = await post("workspace", active);
  assert.equal(expired.status, 401);
  assert.equal((await expired.json()).sessionExpired, true);
  assert.equal((await open(bookmark, active)).status, 200);
  const second = await login();
  const logout = await post("logout", second);
  const [removed, retained] = logout.headers.getSetCookie();
  assert.match(removed, /xyzw_admin=; Max-Age=0/);
  assert.equal(retained, marker);
  assert.equal((await post("workspace", second)).status, 401);
  assert.equal((await post("workspace", grant)).status, 401);
  const rotated = await serve(`/${"a".repeat(32)}`);
  for (const path of [loginPath, bookmark]) {
    const stale = await fetch(rotated + path, { headers: { Cookie: grant } });
    assert.equal(stale.status, 404);
    assert.equal(stale.headers.get("set-cookie"), null);
  }
});
