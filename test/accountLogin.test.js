import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../automation/http.js";
import { createUserSchedulers } from "../automation/users.js";

const password = "example-initial-for-test";
const login = { username: "admin", password };
async function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "user-test-"));
  const devicesPath = join(dir, "devices.sqlite");
  let schedulers, app, url;
  let calls = 0;
  function close() {
    app.close();
    schedulers.close();
  }
  async function start() {
    schedulers = createUserSchedulers(dir, Buffer.alloc(32, 9));
    app = createApp({
      schedulers,
      access: password,
      devicesPath,
      dist: "dist",
      loginRequest: async () => {
        calls++;
        return { status: 200, body: "mock" };
      },
      ...options,
    });
    app.listen(url ? Number(new URL(url).port) : 0, "127.0.0.1");
    await once(app, "listening");
    url = `http://127.0.0.1:${app.address().port}`;
  }
  await start();
  t.after(() => {
    close();
    rmSync(dir, { recursive: true, force: true });
  });
  const request = (op, data = {}, cookie = "", account = 1, opts = {}) =>
    fetch(
      url +
        (opts.get
          ? "/api/weixin/connect/app/qrconnect"
          : `/api/automation/${op}`),
      {
        method: opts.get ? "GET" : "POST",
        headers: {
          Connection: "close",
          Origin: url,
          "Content-Type": "application/json",
          "X-XYZW": "1",
          "X-XYZW-Account": String(account),
          Cookie: cookie,
          ...opts.headers,
        },
        body: opts.get ? undefined : JSON.stringify(data),
      },
    );
  return {
    request,
    devicesPath,
    calls: () => calls,
    restart: async () => {
      close();
      await once(app, "close");
      await start();
    },
  };
}
const cookie = (r) => r.headers.get("set-cookie")?.split(";")[0];
test("activation, admin-only list and creation, independent users after restart and stale tabs", async (t) => {
  const { request, restart, devicesPath } = await fixture(t, {
    forceInitialChange: true,
  });
  assert.equal((await request("login", { key: password })).status, 401);
  const first = await request("login", login);
  assert.equal(cookie(first), undefined);
  assert.equal((await first.json()).requireChange, true);
  const next = "synthetic-permanent-unique";
  const admin = cookie(
    await request("login", { ...login, newPassword: next, remember: true }),
  );
  assert(admin);
  assert.equal((await request("login", login)).status, 401);
  assert.equal((await request("users")).status, 401);
  const created = await request(
    "create-user",
    { username: "member", role: "admin" },
    admin,
  );
  assert.equal(created.status, 200);
  const { temporaryPassword } = await created.json();
  assert(temporaryPassword);
  const member = cookie(
    await request("login", {
      username: "member",
      password: temporaryPassword,
      newPassword: "member-password-xyz",
      remember: true,
    }),
  );
  assert(member);
  assert.equal((await request("users", {}, member, 2)).status, 403);
  assert.equal(
    (await request("create-user", { username: "rogue" }, member, 2)).status,
    403,
  );
  const save = (token) => ({
    userId: 1,
    changes: [
      {
        key: "gameTokens",
        value: JSON.stringify([{ id: "same", name: "role", token }]),
        revision: 0,
      },
    ],
  });
  assert.equal(
    (await request("workspace-save", save("admin-private"), admin)).status,
    200,
  );
  assert.equal(
    (await request("workspace-save", save("wrong-tab"), member, 1)).status,
    401,
  );
  assert.equal(
    (await request("workspace-save", save("member-private"), member, 2)).status,
    200,
  );
  const list = await (await request("users", {}, admin)).json();
  assert.deepEqual(
    list.users.map((u) => [u.username, u.role, u.roles.length]),
    [
      ["admin", "admin", 1],
      ["member", "user", 1],
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(list),
    /private|password|digest|salt|token/i,
  );
  await restart();
  for (const [id, auth, name] of [
    [1, admin, "admin"],
    [2, member, "member"],
  ]) {
    const ws = await (await request("workspace", {}, auth, id)).json();
    assert.equal(ws.user.username, name);
    assert.equal(JSON.parse(ws.records[0].value)[0].token, `${name}-private`);
  }
  assert(!readFileSync(devicesPath).includes(next));
  const change = await request(
    "change-password",
    { password: next, newPassword: "rotated-password-admin" },
    admin,
  );
  assert.equal(change.status, 200);
  assert.equal((await request("workspace", {}, admin)).status, 401);
  assert.equal((await request("workspace", {}, member, 2)).status, 200);
});
test("QR requires a session and same-site request marker even without HTTP fetch metadata", async (t) => {
  const { request, calls } = await fixture(t);
  const qr = (auth, headers) =>
    request("", {}, auth, 1, { get: true, headers });
  assert.equal((await qr("")).status, 401);
  const admin = cookie(await request("login", login));
  assert.equal((await qr(admin, { "X-XYZW": "0" })).status, 403);
  assert.equal(
    (await qr(admin, { "Sec-Fetch-Site": "cross-site" })).status,
    403,
  );
  assert.equal((await qr(admin)).status, 200);
  assert.equal(calls(), 1);
});

test("普通用户找回、跨设备下线、停用和恢复按管理员所见版本生效", async (t) => {
  const { request, restart } = await fixture(t);
  const admin = cookie(await request("login", { ...login, remember: true }));
  const { temporaryPassword } = await (
    await request("create-user", { username: "new-member" }, admin)
  ).json();
  const username = "new-member";
  const original = "member-password-active";
  const first = cookie(
    await request("login", {
      username,
      password: temporaryPassword,
      newPassword: original,
      remember: true,
    }),
  );
  const second = cookie(
    await request("login", { username, password: original }),
  );
  assert.equal((await request("sign-out-others", {}, second, 2)).status, 200);
  assert.equal((await request("workspace", {}, first, 2)).status, 401);
  const member = async () =>
    (await (await request("users", {}, admin)).json()).users[1];
  const data = await member();
  assert.equal((await request("reset-member", data, second, 2)).status, 403);
  assert.equal(
    (await request("set-disabled", { ...data, disabled: true }, second, 2))
      .status,
    403,
  );
  assert.equal(
    (await request("reset-member", { id: 1, version: 1 }, admin)).status,
    400,
  );
  const reset = await (await request("reset-member", data, admin)).json();
  assert.notEqual(reset.temporaryPassword, temporaryPassword);
  assert.equal((await request("workspace", {}, second, 2)).status, 401);
  assert.equal(
    (await request("login", { username, password: original })).status,
    401,
  );
  assert.equal((await request("reset-member", data, admin)).status, 400);
  const loginReset = { username, password: reset.temporaryPassword };
  assert.equal(
    (await (await request("login", loginReset)).json()).requireChange,
    true,
  );
  const restored = cookie(
    await request("login", {
      ...loginReset,
      newPassword: original,
      remember: true,
    }),
  );
  assert.ok(restored);
  assert.equal(
    (
      await request(
        "set-disabled",
        { ...(await member()), disabled: true },
        admin,
      )
    ).status,
    200,
  );
  await restart();
  assert.equal((await request("workspace", {}, restored, 2)).status, 401);
  assert.equal(
    (await request("login", { username, password: original })).status,
    401,
  );
  assert.equal(
    (
      await request(
        "set-disabled",
        { ...(await member()), disabled: false },
        admin,
      )
    ).status,
    200,
  );
  assert.equal((await request("workspace", {}, restored, 2)).status, 401);
  assert.ok(cookie(await request("login", { username, password: original })));
});

const wrong = { username: "admin", password: "invalid-test-password" };
const threeHours = 3 * 60 * 60 * 1000;
async function assertLocked(response, lockedUntil, retryAfter) {
  assert.equal(response.status, 429);
  assert.equal(cookie(response), undefined);
  assert.equal(response.headers.get("retry-after"), String(retryAfter));
  const payload = await response.json();
  assert.equal(payload.lockedUntil, lockedUntil);
  assert.equal(payload.retryAfter, retryAfter);
  assert.equal(payload.loginNotice, undefined);
}

test("正确密码和首次改密验证打断连续失败，非法来源和缺失密码不计次", async (t) => {
  const { request } = await fixture(t, { forceInitialChange: true });
  const failTwice = async () => {
    assert.equal((await request("login", wrong)).status, 401);
    assert.equal((await request("login", wrong)).status, 401);
  };
  await failTwice();
  assert.equal(
    (
      await request("login", wrong, "", 1, {
        headers: { Origin: "https://other.invalid" },
      })
    ).status,
    403,
  );
  assert.equal((await request("login", { username: "admin" })).status, 401);
  const first = await request("login", login);
  assert.equal((await first.json()).requireChange, true);
  assert.equal(cookie(first), undefined);
  await failTwice();
  const newPassword = "new-synthetic-login-password";
  assert.ok(cookie(await request("login", { ...login, newPassword })));
  await failTwice();
  assert.ok(
    cookie(await request("login", { ...login, password: newPassword })),
  );
});

test("三次错误跨账号和重启暂停新登录三小时，已有会话可继续使用，到期保留管理员提醒", async (t) => {
  let now = Date.UTC(2026, 11, 24, 15);
  const { request, restart } = await fixture(t, { now: () => now });
  const admin = cookie(await request("login", { ...login, remember: true }));
  const username = "synthetic-member";
  const { temporaryPassword } = await (
    await request("create-user", { username }, admin)
  ).json();
  const memberLogin = { username, password: "synthetic-member-password" };
  const member = cookie(
    await request("login", {
      username,
      password: temporaryPassword,
      newPassword: memberLogin.password,
      remember: true,
    }),
  );
  const notice = async (action, auth, id) => {
    const res = await request(action, {}, auth, id);
    assert.equal(res.status, 200);
    return (await res.json()).loginNotice;
  };
  assert.equal((await request("login", wrong)).status, 401);
  assert.equal((await request("login", { ...wrong, username })).status, 401);
  await restart();
  now += 61_000;
  const lockedAt = now;
  const lockedUntil = lockedAt + threeHours;
  await assertLocked(
    await request("login", { ...wrong, username: "unknown-user" }),
    lockedUntil,
    10_800,
  );
  await restart();
  now += 1_100;
  await assertLocked(await request("login", memberLogin), lockedUntil, 10_799);
  const alert = { lockedAt, lockedUntil, count: 1, retryAfter: 10_799 };
  assert.deepEqual(await notice("status", admin, 1), alert);
  assert.equal(await notice("workspace", member, 2), null);
  assert.equal(await notice("status", member, 2), null);
  assert.equal(
    (await request("login-notice-read", { lockedAt }, member, 2)).status,
    403,
  );
  now = lockedUntil - 1;
  await assertLocked(await request("login", wrong), lockedUntil, 1);
  now = lockedUntil;
  const next = cookie(await request("login", login));
  assert.ok(next);
  assert.deepEqual(await notice("workspace", next, 1), {
    ...alert,
    retryAfter: 0,
  });
});

test("未读提醒跨轮累计，确认旧事件不清新提醒，确认当前事件不解锁", async (t) => {
  let now = Date.UTC(2026, 11, 24);
  const { request, restart } = await fixture(t, { now: () => now });
  const admin = cookie(await request("login", { ...login, remember: true }));
  async function lock() {
    assert.equal((await request("login", wrong)).status, 401);
    assert.equal((await request("login", wrong)).status, 401);
    await assertLocked(await request("login", wrong), now + threeHours, 10_800);
  }
  const acknowledge = async (lockedAt) => {
    const res = await request("login-notice-read", { lockedAt }, admin);
    assert.equal(res.status, 200);
    return (await res.json()).loginNotice;
  };
  await lock();
  now += threeHours;
  await lock();
  assert.deepEqual(await acknowledge(now - threeHours), {
    lockedAt: now,
    lockedUntil: now + threeHours,
    retryAfter: 10_800,
    count: 2,
  });
  assert.equal(await acknowledge(now), null);
  await restart();
  await assertLocked(await request("login", login), now + threeHours, 10_800);
  assert.equal(
    (await (await request("status", {}, admin)).json()).loginNotice,
    null,
  );
});
