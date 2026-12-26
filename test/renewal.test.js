import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createLoginQueue } from "../automation/renewal.js";
import { createScheduler } from "../automation/scheduler.js";
import {
  connect,
  ConnectionError,
  expiredLogin,
  gameRejection,
} from "../automation/session.js";
import { defaults } from "../src/tasks/plan.js";
import { g_utils } from "../src/utils/bonProtocol.js";
import { currentRole } from "./helpers/currentRole.js";

const bin = (id) => Buffer.from(`synthetic-refresh-${id}`).toString("base64");
const plan = { ...defaults(), enabled: false, keepOnline: true, tasks: ["2"] };

async function fixture(t, count = 1, loginId) {
  const dir = mkdtempSync(join(tmpdir(), "xyzw-renew-"));
  const path = join(dir, "state.sqlite");
  const start = Date.parse("2026-12-23T23:59:30+08:00");
  let time = start;
  const events = [];
  const f = { events, path, loginId, fault: "登录凭据已过期" };
  const options = {
    key: Buffer.alloc(32, 42),
    path,
    now: () => time,
    async exchange(binBytes, signal) {
      const value = binBytes.toString();
      events.push(["exchange", value]);
      if (f.block) await f.block(signal);
      if (f.failure) throw new Error("private-network-diagnostic");
      return {
        roleToken: `synthetic-new-${value.split("-").at(-1)}`,
        roleId: f.loginId,
        ...(f.direct && { token: "synthetic-direct-1" }),
      };
    },
    async transport(token) {
      const auth = token.startsWith("{") ? JSON.parse(token) : null;
      const value = auth?.roleToken ?? token;
      const fresh = value.startsWith("synthetic-new-");
      const id = value.split("-").at(-1);
      events.push(["dial", id, fresh, auth?.roleId]);
      return {
        close() {
          if (fresh) f.closed = true;
        },
        async send(cmd) {
          events.push([cmd, id]);
          if (!fresh && f.expired) throw new ConnectionError(f.fault);
          return { role: { roleId: fresh && f.wrong ? 999 : id } };
        },
      };
    },
  };
  let s = createScheduler(options);
  t.after(() => {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  });
  for (let i = 1; i <= count; i++) {
    const id = String(i);
    const old = `synthetic-old-${id}`;
    const token =
      loginId == null
        ? old
        : JSON.stringify({ roleToken: old, roleId: loginId });
    await s.authorize({ id, token, name: `测试${id}` });
    s.configure(currentRole(s, id), plan);
  }
  f.expired = true;
  events.length = 0;
  return Object.assign(f, {
    service: () => s,
    state: (i = 0) => s.status().roles[i],
    enable: (id = "1") =>
      s.renewal(id, { gameId: id, enabled: true, bin: bin(id) }),
    disable: (id = "1") => s.renewal(id, { gameId: id, enabled: false }),
    restart() {
      s.close();
      s = createScheduler(options);
    },
    async tick(ms = 0) {
      time += ms;
      s.tick();
      s.tick();
      await setImmediate();
    },
    exchanges: () => events.filter(([k]) => k === "exchange").length,
  });
}

test("九个托管角色仅在登录过期后续期，逐个核验并保持原计划，重启仍用新凭据", async (t) => {
  const f = await fixture(t, 9);
  const original = f
    .service()
    .status()
    .roles.map((r) => r.plan);
  for (let i = 1; i <= 9; i++) f.enable(String(i));
  await f.tick();
  assert.equal(f.exchanges(), 0);
  assert.equal(f.state().renewal.pending, true);
  f.restart();
  await f.tick(15000);
  assert.equal(f.exchanges(), 9);
  const { roles, runs } = f.service().status();
  assert.deepEqual(
    roles.map((r) => r.plan),
    original,
  );
  assert.equal(runs.length, 0);
  assert.ok(
    roles.every(
      (r) =>
        r.connection.state === "online" &&
        !r.renewal.pending &&
        r.renewal.lastAt,
    ),
  );
  assert.doesNotMatch(JSON.stringify(roles), /synthetic|c3ludGhldGlj/);
  assert.equal(f.events.filter(([k]) => k === "role_getroleinfo").length, 18);
  f.restart();
  await f.tick(15000);
  assert.equal(f.exchanges(), 9);
  assert.ok(
    f
      .service()
      .status()
      .roles.every((r) => r.connection.state === "online"),
  );
});

test("九个角色共享登录字段，续期仍逐个核对真实角色，重启后保留登录字段", async (t) => {
  const f = await fixture(t, 9, 71001);
  for (let i = 1; i <= 9; i++) f.enable(String(i));
  await f.tick();
  await f.tick(15000);
  const { roles } = f.service().status();
  assert.equal(
    roles.filter(
      (r) =>
        r.connection.state === "online" &&
        r.renewal.lastAt &&
        !r.renewal.pending,
    ).length,
    9,
  );
  f.restart();
  await f.tick();
  const renewed = f.events.filter(
    ([type, , fresh]) => type === "dial" && fresh,
  );
  assert.equal(renewed.length, 18);
  assert.ok(renewed.every(([, , , loginId]) => loginId === 71001));
  assert.equal(f.exchanges(), 9);
  assert.equal(
    f.events.filter(([cmd]) => cmd === "role_getroleinfo").length,
    27,
  );
  assert.doesNotMatch(JSON.stringify(roles), /71001|synthetic-new/);
});

test("不同登录信息、非法 ID 或非结构化凭据不能沿用历史字段", async (t) => {
  for (const [previous, next, direct] of [
    [71001, 81001, false],
    [undefined, 71001, false],
    [71001, 71001, true],
    [71001, [1], false],
    [71001, -1, false],
    [71001, null, false],
    [71001, "071001", false],
    [Number.MAX_SAFE_INTEGER + 1, Number.MAX_SAFE_INTEGER + 1, false],
  ]) {
    const f = await fixture(t, 1, previous);
    f.enable();
    f.loginId = next;
    f.direct = direct;
    await f.tick();
    await f.tick(15000);
    assert.equal(f.events.filter(([cmd]) => cmd === "dial").length, 1);
    assert.equal(
      f.state().connection.reason,
      "续期登录信息与该角色的已验证记录不匹配",
    );
    assert.equal(f.state().renewal.pending, true);
  }
});

test("同一登录编号的数字与标准十进制字符串可以互换，不更改游戏角色 ID", async (t) => {
  const f = await fixture(t, 1, 71001);
  f.enable();
  f.loginId = "71001";
  await f.tick();
  await f.tick(15000);
  assert.equal(f.state().connection.state, "online");
  assert.equal(f.state().gameId, "1");
  assert.equal(f.state().renewal.pending, false);
});

test("即使登录字段与历史一致，游戏身份不符时只核对身份并关闭连接", async (t) => {
  const f = await fixture(t, 1, 71001);
  const db = new DatabaseSync(f.path, { readOnly: true });
  t.after(() => db.close());
  const original = () => db.prepare("SELECT secret FROM roles").get().secret;
  const before = original();
  f.enable();
  f.wrong = true;
  await f.tick();
  await f.tick(15000);
  assert.deepEqual(
    f.events.map(([cmd]) => cmd),
    ["dial", "role_getroleinfo", "exchange", "dial", "role_getroleinfo"],
  );
  assert.equal(f.closed, true);
  assert.equal(f.state().connection.reason, "游戏角色 ID 不匹配");
  assert.equal(f.state().renewal.pending, true);
  assert.equal(f.state().renewal.lastAt, null);
  assert.deepEqual(original(), before);
  assert.equal(f.service().status().runs.length, 0);
});

test("未授权、网络断开及异地登录不触发续期，普通重连不改变计划", async (t) => {
  const f = await fixture(t);
  await f.tick();
  await f.tick(15000);
  assert.equal(f.exchanges(), 0);
  f.fault = "游戏连接握手失败";
  await f.tick(15000);
  f.enable();
  await f.tick(15000);
  f.fault = "其他设备登录";
  await f.tick(15000);
  await f.tick(15000);
  assert.equal(f.exchanges(), 0);
});

test("续期身份错误不改旧凭据，失败退避，撤销授权删除加密资料", async (t) => {
  const f = await fixture(t);
  const db = new DatabaseSync(f.path, { readOnly: true });
  t.after(() => db.close());
  const secret = () => db.prepare("SELECT secret FROM roles").get().secret;
  const original = secret();
  f.enable();
  assert.ok(
    !Buffer.from(
      db.prepare("SELECT secret FROM renewals").get().secret,
    ).includes(bin("1")),
  );
  await f.tick();
  f.wrong = true;
  await f.tick(15000);
  assert.equal(f.state().connection.reason, "游戏角色 ID 不匹配");
  assert.deepEqual(secret(), original);
  await f.tick(299999);
  assert.equal(f.exchanges(), 1);
  f.failure = true;
  await f.tick(1);
  assert.equal(f.exchanges(), 2);
  assert.doesNotMatch(JSON.stringify(f.state()), /private-network/);
  f.disable();
  assert.equal(db.prepare("SELECT count(*) n FROM renewals").get().n, 0);
  f.enable();
  f.service().revoke(currentRole(f.service(), "1"));
  assert.equal(db.prepare("SELECT count(*) n FROM renewals").get().n, 0);
});

test("续期期间前台接管会取消请求，迟到结果不能覆盖登录或创建连接", async (t) => {
  const f = await fixture(t);
  const wait = Promise.withResolvers();
  let signal;
  f.block = (s) => {
    signal = s;
    return wait.promise;
  };
  f.enable();
  await f.tick();
  await f.tick(15000);
  assert.equal(f.exchanges(), 1);
  f.service().hold("1", "test-tab");
  assert.equal(signal.aborted, true);
  wait.resolve();
  await setImmediate();
  assert.equal(f.state().connection.state, "held");
  assert.equal(f.state().renewal.lastAt, null);
  assert.equal(f.events.filter(([k]) => k === "dial").length, 1);
});

test("新授权可恢复已过期的冷却角色，无需重置计划或重复等一小时", async (t) => {
  const f = await fixture(t);
  await f.tick();
  for (let i = 0; i < 5; i++) await f.tick(15000);
  assert.equal(f.state().connection.state, "cooldown");
  assert.equal(f.exchanges(), 0);
  f.enable();
  await f.tick();
  assert.equal(f.state().connection.state, "online");
  assert.equal(f.exchanges(), 1);
  assert.equal(f.state().plan.keepOnline, true);
  assert.equal(f.state().plan.enabled, false);
});

test("只接受当前托管角色及规范的 BIN，不接受自定义网址或未知角色", async (t) => {
  const f = await fixture(t);
  const s = f.service();
  for (const data of [
    { gameId: "1", enabled: true, bin: "https://example.invalid/" },
    { gameId: "2", enabled: true, bin: bin("1") },
    { gameId: "1", enabled: true, bin: "" },
    { gameId: "1", enabled: true, bin: "A".repeat(132000) },
    { gameId: "1", enabled: "true", bin: bin("1") },
  ])
    assert.throws(() => s.renewal("1", data));
  assert.throws(() => f.enable("2"));
  assert.equal(f.state().renewal.enabled, false);
});

test("续期排队期间关闭续期或暂停常驻，不留下迟到的会话", async (t) => {
  for (const mode of ["disable", "pause", "revoke", "restart"]) {
    const f = await fixture(t);
    const wait = Promise.withResolvers();
    let signal;
    f.block = (s) => {
      signal = s;
      return wait.promise;
    };
    f.enable();
    await f.tick();
    await f.tick(15000);
    if (mode === "disable") f.disable();
    if (mode === "pause")
      f.service().presence(currentRole(f.service(), "1"), false);
    if (mode === "revoke") f.service().revoke(currentRole(f.service(), "1"));
    if (mode === "restart") f.restart();
    assert.equal(signal.aborted, true);
    wait.resolve();
    await setImmediate();
    assert.equal(f.events.filter(([k]) => k === "dial").length, 1);
    assert.ok(!f.state()?.renewal.lastAt);
  }
});

test("换取凭据只走游戏官方登录地址，使用原始字节且多号串行，取消排队不发送", async () => {
  const received = [];
  const gate = Promise.withResolvers();
  const queue = createLoginQueue(async (request, bytes, signal) => {
    assert.equal(
      request.target.href,
      "https://xxz-xyzw.hortorgames.com/login/authuser?_seq=1",
    );
    assert.equal(request.method, "POST");
    assert.deepEqual(request.headers, {
      "Content-Type": "application/octet-stream",
    });
    assert.equal(signal.aborted, false);
    received.push(bytes.toString());
    if (received.length === 1) await gate.promise;
    return {
      status: 200,
      body: g_utils.encode({
        code: 0,
        body: g_utils.bon.encode({ roleToken: "synthetic-only" }),
      }),
    };
  }, 0);
  const controllers = [
    new AbortController(),
    new AbortController(),
    new AbortController(),
  ];
  const attempts = controllers.map((c, i) =>
    queue(Buffer.from(String(i)), c.signal),
  );
  await setImmediate();
  assert.deepEqual(received, ["0"]);
  controllers[1].abort();
  gate.resolve();
  const results = await Promise.allSettled(attempts);
  assert.deepEqual(received, ["0", "2"]);
  assert.equal(results[0].value.roleToken, "synthetic-only");
  assert.equal(results[1].status, "rejected");
  assert.equal(results[2].value.roleToken, "synthetic-only");
});

test("系统拒绝和角色信息错误能识别登录过期，普通业务过期不触发换证", async () => {
  for (const message of [
    { cmd: "_sys/fatal", code: -1, error: "role token expired" },
    { cmd: "_sys/error", code: -1, error: "登录已过期" },
    { resp: 1, code: -1, error: "token expired" },
  ]) {
    class Socket {
      constructor() {
        queueMicrotask(() => this.onopen());
      }
      send() {
        this.onmessage({ data: g_utils.encode(message) });
      }
      close() {}
    }
    const session = await connect("synthetic-only", Socket);
    await assert.rejects(session.send("role_getroleinfo"), /登录凭据已过期/);
    assert.equal(session.isClosed, true);
  }
  assert.notEqual(gameRejection(-1, "道具已过期"), expiredLogin);
  assert.notEqual(gameRejection(200760), expiredLogin);
});

test("批量设置只合并指定开关，保留各自阵容、任务、星期、消费权限和自动续期", async (t) => {
  const f = await fixture(t, 2);
  const s = f.service();
  f.enable();
  const first = {
    ...defaults(true),
    tasks: ["2", "camp-attack", "salt-cup"],
    cupPick: 3,
    weekdays: [2],
    spend: ["box"],
    campSettings: { ...defaults().campSettings, campFormation: 4 },
  };
  s.configure(currentRole(s, "1"), first);
  const second = s.status().roles[1].plan;
  const changes = { enabled: true, keepOnline: true, "tower-rewards": true };
  for (const id of ["1", "2"]) s.batchPlan(currentRole(s, id), changes);
  for (const [i, before] of [first, second].entries()) {
    assert.deepEqual(f.state(i).plan, {
      ...before,
      enabled: true,
      keepOnline: true,
      tasks: [...before.tasks, "tower-rewards"],
    });
  }
  assert.equal(f.state().renewal.enabled, true);
  const saved = f.state().plan;
  for (const invalid of [
    { boxes: "any" },
    { "salt-cup": true },
    { "salt-cup": 4 },
    { "salt-cup": "3" },
    { random: true },
    { enabled: "true" },
    { recruit: true },
  ]) {
    assert.throws(() => s.batchPlan(currentRole(s, "1"), invalid));
    assert.deepEqual(f.state().plan, saved);
  }
  assert.throws(() =>
    s.batchPlan({ ...currentRole(s, "1"), gameId: "2" }, changes),
  );
  await assert.rejects(
    s.authorize({
      id: "1",
      name: "一",
      token: "synthetic-old-1",
      newOnly: true,
    }),
    /已托管/,
  );
  s.batchPlan(currentRole(s, "1"), { "salt-cup": "popular" });
  assert.deepEqual(f.state().plan, { ...saved, cupPick: "popular" });
  assert.equal(f.state(1).plan.cupPick, undefined);
  s.batchPlan(currentRole(s, "1"), {
    boxes: "box-all",
    "salt-cup": 0,
    2: false,
  });
  assert.deepEqual(f.state().plan.spend, ["box-all"]);
  assert.equal(f.state().plan.cupPick, undefined);
  assert.deepEqual(f.state().plan.tasks, ["camp-attack", "tower-rewards"]);
});

test("升级仅提前一次复查旧版误拒的待续期角色，暂停、接管与正常退避不受影响", async (t) => {
  const f = await fixture(t, 7, 71001);
  const s = f.service();
  for (let i = 1; i <= 6; i++) f.enable(String(i));
  await f.tick();
  const original = s.status().roles.map((r) => r.plan);
  const db = new DatabaseSync(f.path);
  t.after(() => db.close());
  const future = f.state().connection.retryAt + 3600000;
  db.prepare("UPDATE reconnect SET reason=?,retryAt=?,failures=5").run(
    "游戏角色 ID 不匹配",
    future,
  );
  db.exec(`
    UPDATE reconnect SET reason='游戏连接握手失败' WHERE id='2';
    UPDATE renewals SET pending=0 WHERE id='3';
    UPDATE roles SET plan=json_set(plan,'$.keepOnline',json('false')) WHERE id='4';
    PRAGMA user_version=1;
  `);
  db.prepare("INSERT INTO foreground(id,until) VALUES(?,?)").run("5", future);
  db.prepare("UPDATE roles SET secret=? WHERE id=?").run(Buffer.alloc(16), "6");
  f.restart();
  assert.equal(f.exchanges(), 0);
  await f.tick();
  assert.equal(f.exchanges(), 1);
  assert.equal(f.state().connection.state, "online");
  assert.equal(f.state().renewal.pending, false);
  assert.deepEqual(f.state().plan, original[0]);
  assert.equal(f.state(4).connection.state, "held");
  assert.equal(
    db
      .prepare("SELECT count(*) AS n FROM reconnect WHERE retryAt=?")
      .get(future).n,
    6,
  );
  assert.equal(f.service().status().runs.length, 0);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 2);
});

test("升级复查时真实身份不符，重启仍尊重新的重连等待时间", async (t) => {
  const f = await fixture(t, 1, 71001);
  f.enable();
  await f.tick();
  const db = new DatabaseSync(f.path);
  t.after(() => db.close());
  db.exec(
    "PRAGMA user_version=1; UPDATE reconnect SET reason='游戏角色 ID 不匹配',failures=4",
  );
  f.wrong = true;
  f.restart();
  await f.tick();
  const failure = f.state().connection;
  assert.equal(f.exchanges(), 1);
  assert.equal(failure.reason, "游戏角色 ID 不匹配");
  assert.equal(failure.state, "cooldown");
  assert.equal(f.state().renewal.pending, true);
  f.restart();
  await f.tick(15000);
  assert.equal(f.exchanges(), 1);
  assert.equal(f.state().connection.retryAt, failure.retryAt);
});

test("换证回执遇到写锁会释放候选连接，锁释放后只保存重试时间，不重放换证", async (t) => {
  const f = await fixture(t, 1, 71001);
  const db = new DatabaseSync(f.path);
  t.after(() => db.close());
  const original = () => db.prepare("SELECT secret FROM roles").get().secret;
  const before = original();
  const pending = Promise.withResolvers();
  f.block = () => pending.promise;
  f.enable();
  await f.tick();
  await f.tick(15000);
  assert.equal(f.exchanges(), 1);
  db.exec("BEGIN IMMEDIATE");
  try {
    pending.resolve();
    await setImmediate();
    assert.equal(f.closed, true);
    assert.equal(f.state().renewal.pending, true);
    assert.equal(f.state().connection.state, "waiting");
    assert.equal(f.state().connection.failures, 1);
    assert.deepEqual(before, original());
  } finally {
    db.exec("ROLLBACK");
  }
  const due = f.state().connection.retryAt;
  await f.tick(15000);
  f.restart();
  assert.equal(f.state().connection.retryAt, due);
  await f.tick(284999);
  assert.equal(f.exchanges(), 1);
  await f.tick(1);
  assert.equal(f.exchanges(), 2);
  assert.equal(f.state().connection.state, "online");
  assert.equal(f.state().renewal.pending, false);
  assert.equal(f.service().status().runs.length, 0);
});

test("写锁释放后撤销托管会一并取消尚未保存的重连记录", async (t) => {
  const f = await fixture(t, 1, 71001);
  f.enable();
  const db = new DatabaseSync(f.path);
  t.after(() => db.close());
  const pending = Promise.withResolvers();
  f.block = () => pending.promise;
  await f.tick();
  await f.tick(15000);
  db.exec("BEGIN EXCLUSIVE");
  try {
    pending.resolve();
    await setImmediate();
    assert.equal(f.closed, true);
  } finally {
    db.exec("ROLLBACK");
  }
  f.service().revoke(currentRole(f.service(), "1"));
  await f.tick(3600000);
  assert.equal(f.exchanges(), 1);
  assert.equal(db.prepare("SELECT count(*) n FROM reconnect").get().n, 0);
  assert.equal(f.service().status().roles.length, 0);
});

test("换证被限流后沿用较晚的队列截止时间，重启不提前重试", async (t) => {
  const f = await fixture(t);
  f.enable();
  await f.tick();
  const until = f.state().connection.retryAt + 345000;
  f.block = async () => {
    throw Object.assign(new ConnectionError("续期请求过快，稍后重试"), {
      retryAt: until,
    });
  };
  await f.tick(15000);
  assert.equal(f.state().connection.retryAt, until);
  f.enable();
  assert.equal(f.state().connection.retryAt, until);
  f.restart();
  f.enable();
  assert.equal(f.state().connection.retryAt, until);
  f.block = null;
  await f.tick(344999);
  assert.equal(f.exchanges(), 1);
  await f.tick(1);
  assert.equal(f.exchanges(), 2);
  assert.equal(f.state().connection.state, "online");
});

test("同一份续期资料重复保存不取消进行中的兑换", async (t) => {
  const f = await fixture(t);
  f.enable();
  await f.tick();
  const wait = Promise.withResolvers();
  f.block = () => wait.promise;
  await f.tick(15000);
  assert.equal(f.exchanges(), 1);
  f.enable();
  wait.resolve();
  await setImmediate();
  assert.equal(f.state().connection.state, "online");
  assert.equal(f.state().renewal.pending, false);
  assert.equal(f.exchanges(), 1);
});
