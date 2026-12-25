import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { URI } from "otpauth";
import { createApp } from "../automation/http.js";
import { createUserSchedulers } from "../automation/users.js";

const password = "fixture-owner-password";
const owner = { username: "admin", password, remember: true };

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "xyzw-mfa-"));
  const devicesPath = join(dir, "devices.sqlite");
  let server, schedulers, base;
  let origin = "https://mfa.test";
  let now = Date.UTC(2026, 11, 25);
  async function start() {
    schedulers = createUserSchedulers(dir, Buffer.alloc(32, 4));
    server = createApp({
      dist: "dist",
      access: password,
      devicesPath,
      origin,
      schedulers,
      now: () => now,
    });
    server.listen(Number(new URL(origin).port), "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}/api/automation/`;
  }
  async function stop() {
    await new Promise((resolve) => server.close(resolve));
    schedulers.close();
  }
  await start();
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  async function post(action, data = {}, auth = {}, status = 200) {
    const response = await fetch(base + action, {
      method: "POST",
      headers: {
        Origin: origin,
        Connection: "close",
        "Content-Type": "application/json",
        "X-XYZW": "1",
        "X-XYZW-Account": String(auth.id ?? 1),
        Cookie: auth.cookie ?? "",
      },
      body: JSON.stringify(data),
    });
    assert.equal(response.status, status, `${action} HTTP ${response.status}`);
    const result = await response.json();
    const header = response.headers.get("set-cookie");
    if (status !== 200 || result.requireMfa || result.requireChange)
      assert.equal(header, null);
    return { ...result, cookie: header?.split(";")[0], header };
  }
  const code = (setup, offset = 0) =>
    URI.parse(setup.uri).generate({ timestamp: now + offset * 1000 });
  async function enable(auth, pass = password) {
    const setup = await post("mfa-start", { password: pass }, auth);
    const { recoveryCodes } = await post(
      "mfa-confirm",
      { setupId: setup.setupId, code: code(setup) },
      auth,
    );
    assert.equal(new Set(recoveryCodes).size, 8);
    return { ...setup, recoveryCodes };
  }
  async function challenge(credentials = owner) {
    const first = await post("login", credentials);
    assert.equal(first.requireMfa, true);
    assert.equal(first.expiresIn, 300);
    assert.ok(first.challenge);
    return first.challenge;
  }
  async function newMember(admin) {
    const credentials = {
      username: "mfa-member",
      password: "fixture-member-secret",
    };
    const { username, password } = credentials;
    const { temporaryPassword } = await post(
      "create-user",
      { username },
      admin,
    );
    const { cookie } = await post("login", {
      username,
      password: temporaryPassword,
      newPassword: password,
    });
    const auth = { cookie, id: 2 };
    const active = await enable(auth, password);
    return { credentials, auth, active };
  }
  return {
    post,
    newMember,
    finish: (challenge, code, status = 200) =>
      post("login", { challenge, code }, {}, status),
    code,
    enable,
    challenge,
    devicesPath,
    advance(seconds) {
      now += seconds * 1000;
    },
    async restart({ plainHttp = false } = {}) {
      await stop();
      if (plainHttp) origin = new URL(base).origin;
      await start();
    },
  };
}

test("绑定只对发起的登录会话有效，密钥和恢复码不会出现在工作台、用户列表或账号库明文中", async (t) => {
  const { post, code, advance, enable, restart, devicesPath } =
    await fixture(t);
  const current = await post("login", owner);
  const other = await post("login", owner);
  await post("mfa-start", { password }, {}, 401);
  await post("mfa-start", { password: "wrong" }, current, 400);
  const setup = await post("mfa-start", { password }, current);
  const otp = URI.parse(setup.uri);
  assert.equal(otp.secret.base32, setup.secret);
  assert.equal(otp.algorithm, "SHA1");
  assert.equal(otp.digits, 6);
  assert.equal(otp.period, 30);
  assert.equal(setup.expiresIn, 600);
  const confirm = { setupId: setup.setupId, code: code(setup) };
  await post("mfa-confirm", confirm, other, 410);
  await post("mfa-confirm", { ...confirm, code: "missing" }, current, 400);
  await post("mfa-cancel", { setupId: setup.setupId }, current);
  await post("mfa-confirm", confirm, current, 410);
  const pending = await post("mfa-start", { password }, current);
  advance(600);
  await post(
    "mfa-confirm",
    { setupId: pending.setupId, code: code(pending) },
    current,
    410,
  );
  assert.equal((await post("workspace", {}, current)).user.mfa.enabled, false);
  const active = await enable(current);
  await post("workspace", {}, other, 401);
  await restart();
  const workspace = await post("workspace", {}, current);
  assert.equal(workspace.user.mfa.enabled, true);
  assert.equal(workspace.user.mfa.remaining, 8);
  const publicData = JSON.stringify([
    workspace,
    await post("users", {}, current),
  ]);
  const disk = readFileSync(devicesPath);
  assert(!disk.includes(URI.parse(active.uri).secret.bytes));
  for (const value of [active.secret, ...active.recoveryCodes]) {
    assert(!publicData.includes(value));
    assert(!disk.includes(value));
    assert(!disk.includes(value.replaceAll("-", "")));
  }
});

test("仅完成第二步才可建立会话，挑战和已验证的动态码不能重复使用", async (t) => {
  const { post, code, enable, challenge, advance, restart, finish } =
    await fixture(t);
  const active = await enable(await post("login", owner));
  const first = await challenge();
  await post("workspace", {}, {}, 401);
  await finish(first, code(active), 400);
  advance(300);
  await finish(first, code(active), 410);
  const fresh = await challenge();
  const second = { challenge: fresh, code: code(active, -30) };
  const session = await post("login", second);
  assert.match(session.header, /Max-Age=2592000/);
  await post("login", second, {}, 410);
  await restart();
  await post("workspace", {}, session);
  const next = await challenge({ ...owner, remember: false });
  await finish(next, second.code, 400);
  advance(60);
  const short = await post("login", {
    challenge: next,
    code: code(active),
    remember: true,
  });
  assert.doesNotMatch(short.header, /Max-Age/);
});

test("恢复码仅一次有效，重绑与重新生成会替换旧恢复码，关闭需验证本人", async (t) => {
  const { post, enable, challenge, code, advance, restart, finish } =
    await fixture(t);
  const current = await post("login", owner);
  const active = await enable(current);
  const [used, old] = active.recoveryCodes;
  const recovered = await finish(
    await challenge(),
    used.toLowerCase().replaceAll("-", " "),
  );
  const state = (await post("workspace", {}, recovered)).user.mfa;
  assert.equal(state.canRebind, true);
  assert.equal(state.remaining, 7);
  assert.equal(
    (await post("workspace", {}, current)).user.mfa.canRebind,
    false,
  );
  await post("mfa-start", { password }, current, 400);
  await post("mfa-disable", { password }, recovered, 400);
  await finish(await challenge(), used, 400);
  await post("sign-out-others", {}, recovered);
  assert.equal(
    (await post("workspace", {}, recovered)).user.mfa.canRebind,
    true,
  );
  const replacement = await enable(recovered);
  await post("workspace", {}, current, 401);
  await restart();
  await finish(await challenge(), old, 400);
  advance(60);
  const session = await finish(await challenge(), code(replacement));
  advance(60);
  const updated = await post(
    "mfa-regenerate",
    { password, code: code(replacement) },
    session,
  );
  assert.equal(new Set(updated.recoveryCodes).size, 8);
  await finish(await challenge(), replacement.recoveryCodes[0], 400);
  const disabled = await post(
    "mfa-disable",
    { password, code: updated.recoveryCodes[0] },
    session,
  );
  assert.equal(disabled.mfa.enabled, false);
  assert.ok((await post("login", owner)).cookie);
});

test("验证码五错仅暂停对应账号，不能用新的密码步骤或服务重启清除，三次密码错误仍全站暂停", async (t) => {
  const { post, newMember, challenge, finish, advance, restart } =
    await fixture(t);
  const admin = await post("login", owner);
  const { credentials: member, active } = await newMember(admin);
  const wrong = "ffff-ffff-ffff-ffff";
  const first = await challenge(member);
  for (let i = 0; i < 3; i++) await finish(first, wrong, 400);
  const second = await challenge(member);
  await finish(second, wrong, 400);
  const limit = await finish(second, wrong, 429);
  assert.equal(limit.retryAfter, 300);
  assert.equal(limit.lockedUntil, undefined);
  await restart();
  assert.ok((await post("login", owner)).cookie);
  await post("login", member, {}, 429);
  advance(300);
  const pending = await challenge(member);
  for (const status of [401, 401, 429])
    await post("login", { ...owner, password: "invalid" }, {}, status);
  const [recovery] = active.recoveryCodes;
  const full = await finish(pending, recovery, 429);
  assert.equal(full.retryAfter, 10800);
  advance(10800);
  assert.ok((await finish(await challenge(member), recovery)).cookie);
});

test("修改密码和补发临时密码保留已绑定 MFA，旧挑战失效，未验证第二步不能完成改密", async (t) => {
  const { post, newMember, challenge, finish } = await fixture(t);
  const admin = await post("login", owner);
  const { credentials: login, auth: member, active } = await newMember(admin);
  await post(
    "mfa-disable",
    { password: login.password, code: active.recoveryCodes[1] },
    { ...admin, id: 2 },
    401,
  );
  const { username } = login;
  const [changeCode, loginCode] = active.recoveryCodes;
  const first = await challenge(login);
  await post(
    "change-password",
    {
      password: login.password,
      newPassword: "fixture-changed-member",
      code: changeCode,
    },
    member,
  );
  await finish(first, loginCode, 410);
  const before = await challenge({
    username,
    password: "fixture-changed-member",
  });
  const { users } = await post("users", {}, admin);
  const reset = await post("reset-member", users[1], admin);
  await finish(before, loginCode, 410);
  const resetLogin = { username, password: reset.temporaryPassword };
  const updated = "fixture-new-member";
  const step = await challenge({ ...resetLogin, newPassword: updated });
  assert.equal((await post("login", resetLogin)).requireChange, true);
  const ok = await finish(step, loginCode);
  const own = await post("workspace", {}, { cookie: ok.cookie, id: 2 });
  assert.equal(own.user.mfa.enabled, true);
  await challenge({ username, password: updated });
});

test("迁回明文 HTTP 不允许绑定，也不允许已绑定账号仅凭密码登录", async (t) => {
  const { post, newMember, restart } = await fixture(t);
  const { credentials } = await newMember(await post("login", owner));
  await restart({ plainHttp: true });
  await post("login", credentials, {}, 403);
  const admin = await post("login", owner);
  await post("mfa-start", { password }, admin, 403);
});

test("最后一枚恢复码不能用于退出所有设备的改密，换机取消后仍可及时重试", async (t) => {
  const { post, enable, challenge, finish, advance } = await fixture(t);
  const session = await post("login", owner);
  const { recoveryCodes } = await enable(session);
  for (const code of recoveryCodes.slice(0, -1))
    await finish(await challenge(), code);
  const code = recoveryCodes.at(-1);
  const refused = await post(
    "change-password",
    { password, newPassword: "another-fixture-pass", code },
    session,
    400,
  );
  assert.match(refused.error, /最后一个恢复码/);
  const setup = await post("mfa-start", { password, code }, session);
  assert.equal(setup.mfa.remaining, 0);
  await post("mfa-cancel", { setupId: setup.setupId }, session);
  await post("mfa-start", { password }, session);
  advance(300);
  await post("mfa-start", { password }, session, 400);
});
