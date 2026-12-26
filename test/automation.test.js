import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createBattleChecks } from "../automation/battleChecks.js";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import {
  connect,
  ConnectionError,
  expiredLogin,
} from "../automation/session.js";
import { defaults, gameDay, goals, validPlan } from "../src/tasks/plan.js";
import { runPlan } from "../src/tasks/run.js";
import { taskReview } from "../src/tasks/taskReview.js";
import { g_utils } from "../src/utils/bonProtocol.js";
import { currentRole } from "./helpers/currentRole.js";

const morning = Date.parse("2026-12-21T08:15:00+08:00");
const dayStart = Date.parse("2026-12-21T00:00:00+08:00") / 1000;
const sleep = async () => {};
function fixture() {
  const raw = {
    DailyTaskConf: goals.map((g, i) => ({
      id: i + 1,
      completeCondition: g.condition,
      completeValue: g.count,
    })),
    DayLimitConf: [{ id: 1, limit: 20 }],
    WeekLimitConf: [{ id: 1, limit: 100 }],
    ConstantConf: {
      stayRewardTime: 5,
      arenaStarTime: 21600,
      arenaOverTime: 79200,
      arenaMaxFreeNum: 3,
    },
    CoinGetConf: {
      1: { diamondSpend: 0 },
      2: { diamondSpend: 0 },
      3: { diamondSpend: 0 },
      4: { diamondSpend: 30 },
    },
    DailyDealConf: { 1: { price: 0, costItemID: 0, paymentType: 0 } },
  };
  const daily = {
    dailyTime: dayStart,
    weekTime: dayStart,
    complete: { 1: 1 },
    dailyPoint: 20,
    weekPoint: 100,
    dailyReward: {},
    weekReward: {},
  };
  const role = {
    roleId: 813,
    levelId: 8001,
    level: 6000,
    statistics: {},
    statisticsTime: {},
    items: { 1001: { quantity: 5 }, 2001: { quantity: 100 } },
    dailyTask: daily,
    legionId: 0,
  };
  const calls = [];
  const session = {
    battleVersion: 123,
    close() {},
    async send(cmd, data) {
      calls.push({ cmd, data });
      if (cmd === "role_getroleinfo") return { role: structuredClone(role) };
      if (cmd === "system_mysharecallback") daily.complete[2] = 1;
      if (cmd === "friend_batch") daily.complete[3] = 3;
      if (cmd === "system_buygold")
        daily.complete[6] = (daily.complete[6] || 0) + 1;
      if (cmd === "system_claimhangupreward")
        daily.complete[5] = (daily.complete[5] || 0) + 1;
      if (cmd === "hero_recruit")
        daily.complete[4] = (daily.complete[4] || 0) + 1;
      if (cmd === "item_openbox") {
        daily.complete[7] = Math.min(3, (daily.complete[7] || 0) + data.number);
        const chest = role.items[data.itemId];
        chest[chest.quantity !== undefined ? "quantity" : "count"] -=
          data.number;
      }
      if (cmd === "task_claimdailypoint")
        daily.complete[goals[data.taskId - 1].condition] = -1;
      if (cmd === "task_claimdailyreward") daily.dailyReward[1] = true;
      if (cmd === "task_claimweekreward")
        daily.weekReward[data.rewardId] = true;
      if (cmd === "arena_getareatarget") return { targets: [{ roleId: 123 }] };
      if (cmd === "fight_startareaarena") {
        role.statisticsTime["area:arena:last"] = dayStart + 1;
        role.statistics["area:arena:last"] =
          (role.statistics["area:arena:last"] || 0) + 1;
        if (daily.complete[13] !== -1) daily.complete[13] = 1;
      }
      return {};
    },
  };
  const run = (opts) =>
    runPlan({
      session,
      plan: defaults(),
      config: raw,
      loadMarket: async () => raw,
      now: () => morning,
      sleep,
      ...opts,
    });
  const count = (cmd) => calls.filter((c) => c.cmd === cmd).length;
  return { daily, role, raw, session, calls, count, run };
}

test("默认自动计划不消费库存或购物，免费次数回读，领取任务积分与日周奖励", async () => {
  const { run, calls, count, daily, role } = fixture();
  const result = await run();
  assert.equal(count("item_openbox"), 0);
  assert.equal(count("store_purchase"), 0);
  assert.equal(count("system_buygold"), 3);
  assert.equal(count("system_claimhangupreward"), 5);
  assert.equal(count("hero_recruit"), 1);
  assert.equal(calls.find((c) => c.cmd === "hero_recruit").data.recruitType, 3);
  assert.equal(daily.complete[4], 1);
  assert.equal(result.view.arena, 3);
  assert.equal(daily.complete[13], -1);
  assert.equal(result.view.daily.tiers[0].claimed, true);
  assert.equal(result.view.weekly.tiers[0].claimed, true);
  role.statistics["recruit:one:free"] = dayStart + 1;
  await run();
  assert.equal(count("fight_startareaarena"), 3);
  assert.equal(count("hero_recruit"), 1);
  assert.equal(count("task_claimdailyreward"), 1);
  assert.equal(count("task_claimweekreward"), 1);
});
test("同步只读，单项重做先读状态，其他目标不受影响", async () => {
  const { run, calls, daily } = fixture();
  await run({ mode: "sync" });
  assert.deepEqual(
    calls.map((c) => c.cmd),
    ["role_getroleinfo"],
  );
  await run({ mode: "2" });
  await run({ mode: "2" });
  assert.deepEqual(
    calls.filter((c) => c.cmd !== "role_getroleinfo").map((c) => c.cmd),
    ["system_mysharecallback", "task_claimdailypoint"],
  );
  assert.equal(daily.complete[1], 1);
  await assert.rejects(run({ mode: "7" }), /启用/);
  await assert.rejects(run({ mode: "store_purchase" }), /启用/);
});
test("错误角色、跨日、未知成本和缺失的免费次数均不能触发写操作", async () => {
  const { run, calls, role, raw } = fixture();
  await assert.rejects(run({ roleId: 1 }), /身份/);
  await assert.rejects(run({ now: () => morning + 86400000 }), /游戏日/);
  delete raw.CoinGetConf;
  delete role.statistics;
  await run({ mode: "6" });
  await run({ mode: "13" });
  await run({ mode: "4" });
  assert.ok(calls.every((c) => c.cmd === "role_getroleinfo"));
});
test("竞技场严格遵循北京时间，达到积分目标后只补剩余免费场次", async () => {
  const { run, count, role, daily } = fixture();
  role.statistics["area:arena:last"] = 2;
  role.statisticsTime["area:arena:last"] = dayStart;
  daily.complete[13] = -1;
  for (const hour of [5, 22, 23])
    await run({ mode: "13", now: () => dayStart * 1000 + hour * 3600000 });
  assert.equal(count("arena_startarea"), 0);
  await run({ mode: "13", now: () => dayStart * 1000 + 6 * 3600000 });
  assert.equal(count("fight_startareaarena"), 1);
});
test("木质授权按库存开一批，少于三个不写，未确认的请求不自动重试", async () => {
  const { run, count, role, daily, session } = fixture();
  const plan = { ...defaults(), spend: ["box"] };
  const reserved = [];
  const reserve = (...args) => {
    reserved.push(args);
    return true;
  };
  daily.complete[7] = 1;
  role.items[2001].quantity = 1;
  await run({ mode: "7", plan, reserve });
  assert.equal(count("item_openbox"), 0);
  role.items[2001].quantity = 2;
  await run({ mode: "7", plan, reserve });
  assert.equal(count("item_openbox"), 0);
  role.items[2001].quantity = 9;
  const send = session.send;
  session.send = async (cmd, data) => {
    const r = await send(cmd, data);
    if (cmd === "item_openbox") throw new Error("timeout");
    return r;
  };
  await assert.rejects(run({ mode: "7", plan, reserve }), /timeout/);
  assert.deepEqual(reserved, [[gameDay(morning), "box", 9, 9]]);
  assert.equal(count("item_openbox"), 1);
});
test("计划校验只允许白名单、有效时间和单独授权的任务", () => {
  for (const patch of [
    { times: ["24:00"] },
    { times: ["08:00", "08:00"] },
    { spend: ["anything"] },
    { tasks: ["points"], spend: ["recruit"] },
    { enabled: "true" },
    { tasks: ["store_buy"] },
  ]) {
    assert.equal(validPlan({ ...defaults(), ...patch }), false);
  }
});

const credentials = {
  id: "test-1",
  token: "synthetic-test-token",
  name: "角色一",
  server: "测试区",
};
async function idle(scheduler) {
  for (let i = 0; i < 80; i++) {
    if (!scheduler.status().roles.some((r) => r.busy)) return;
    await setImmediate();
  }
  assert.fail("queue did not drain");
}
function backend(t, random = Math.random) {
  const dir = mkdtempSync(join(tmpdir(), "xyzw-test-"));
  const path = join(dir, "state.sqlite");
  const f = fixture();
  let now = morning;
  const options = {
    key: Buffer.alloc(32, 17),
    path,
    sleep,
    random,
    loadMarket: async () => f.raw,
    transport: async (token) => {
      assert.equal(token, credentials.token);
      return f.session;
    },
    configuration: async () => ({ raw: f.raw, battleVersion: 12 }),
    now: () => now,
  };
  let service = createScheduler(options);
  t.after(() => {
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    ...f,
    service,
    path,
    advance: (ms) => {
      now += ms;
    },
    restart: () => {
      service.close();
      service = createScheduler(options);
      return service;
    },
  };
}
test("逐角色授权，凭据不出现在数据库明文或响应，按期去重并支持重启恢复", async (t) => {
  const { service, path, restart, advance } = backend(t);
  await service.authorize(credentials);
  await assert.rejects(
    service.authorize({ ...credentials, id: "test-2" }),
    /重复/,
  );
  service.tick();
  assert.equal(service.status().runs.length, 0);
  service.configure(currentRole(service, credentials.id), {
    ...defaults(),
    enabled: true,
    tasks: ["2"],
    times: ["07:00", "08:00", "09:00"],
  });
  service.tick();
  service.tick();
  assert.throws(
    () => service.enqueue(currentRole(service, credentials.id), "sync"),
    /排队/,
  );
  await idle(service);
  assert.equal(service.status().runs.length, 1);
  assert.equal(service.status().runs[0].status, "done");
  assert.equal(
    JSON.stringify(service.status()).includes(credentials.token),
    false,
  );
  assert.equal(readFileSync(path).includes(credentials.token), false);
  const s = restart();
  s.tick();
  assert.equal(s.status().runs.length, 1);
  advance(3600000);
  s.tick();
  await idle(s);
  assert.equal(s.status().runs.length, 1);
  assert.equal(
    s.status().roles[0].upcoming["2"],
    Date.parse("2026-12-21T17:10:00+08:00"),
  );
  advance(8 * 3600000);
  s.tick();
  await idle(s);
  assert.equal(s.status().runs.length, 2);
  assert.equal(s.status().roles[0].view.states[1].status, "claimed");
  advance(86400000);
  assert.equal(s.status().roles[0].view, null);
  assert.deepEqual(s.status().runs, []);
});
test("使用中的角色顺延，撤销授权后不再发起任何请求", async (t) => {
  const { service, advance, count } = backend(t);
  const { id } = credentials;
  await service.authorize(credentials);
  service.configure(currentRole(service, id), {
    ...defaults(),
    enabled: true,
    tasks: ["2"],
  });
  service.hold(id, "test-tab");
  service.tick();
  assert.throws(
    () => service.enqueue(currentRole(service, id), "sync"),
    /前台/,
  );
  assert.equal(service.status().runs.length, 0);
  advance(91000);
  service.tick();
  service.revoke(currentRole(service, id));
  await setImmediate();
  assert.equal(service.status().roles.length, 0);
  assert.equal(service.status().runs.length, 0);
  assert.equal(count("system_mysharecallback"), 0);
});
test("同日重启、撤销再授权与手动重做都不重置消耗上限", async (t) => {
  const { service, role, restart, count } = backend(t);
  const { id } = credentials;
  const plan = { ...defaults(), spend: ["recruit"] };
  role.statistics["recruit:one:free"] = dayStart;
  await service.authorize(credentials);
  service.configure(currentRole(service, id), plan);
  service.enqueue(currentRole(service, id), "4");
  await idle(service);
  assert.equal(count("hero_recruit"), 1);
  service.revoke(currentRole(service, id));
  const s = restart();
  await s.authorize(credentials);
  s.configure(currentRole(s, id), plan);
  s.enqueue(currentRole(s, id), "4");
  await idle(s);
  assert.equal(count("hero_recruit"), 1);
  assert.match(s.status().runs[0].results["4"].note, /额度/);
});
test("托管 HTTP API 拒绝无身份、外部来源与退出后的请求", async (t) => {
  const { service } = backend(t);
  const app = createApp({
    scheduler: service,
    access: "demo-access",
    dist: "dist",
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => app.close());
  const origin = `http://127.0.0.1:${app.address().port}`;
  const request = (op, data = {}, auth = "", src = origin) =>
    fetch(`${origin}/api/automation/${op}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-XYZW": "1",
        "X-XYZW-Account": "1",
        Origin: src,
        Cookie: auth,
      },
      body: JSON.stringify(data),
    });
  assert.equal((await request("status")).status, 401);
  assert.equal(
    (
      await request(
        "login",
        { username: "admin", password: "demo-access" },
        "",
        "https://untrusted.invalid",
      )
    ).status,
    403,
  );
  assert.equal(
    (await request("login", { username: "admin", password: "bad" })).status,
    401,
  );
  const login = await request("login", {
    username: "admin",
    password: "demo-access",
  });
  assert.deepEqual(await login.json(), { ok: true });
  assert.match(login.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  const session = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("authorize", credentials, session)).status, 200);
  const status = await (await request("status", {}, session)).json();
  assert.equal(status.roles[0].gameId, "813");
  assert.equal(status.roles[0].secret, undefined);
  const { id, gameId, revision } = status.roles[0];
  const proof = { id, gameId, revision };
  assert.equal(
    (await request("run", { id, mode: "all" }, session)).status,
    409,
  );
  assert.equal(
    (await request("plan", { ...proof, plan: defaults() }, session)).status,
    200,
  );
  for (const op of ["run", "plan", "batch-plan", "presence", "revoke"]) {
    const res = await request(
      op,
      {
        ...proof,
        mode: "all",
        enabled: true,
        changes: { boxes: "box" },
        plan: defaults(),
      },
      session,
    );
    assert.equal(res.status, 409);
  }
  const batch = await (
    await request("run-batch", { roles: [proof], mode: "all" }, session)
  ).json();
  assert.deepEqual(
    batch.results.map((r) => r.ok),
    [false],
  );
  assert.equal(service.status().runs.length, 0);
  assert.equal((await request("logout", {}, session)).status, 200);
  assert.equal((await request("status", {}, session)).status, 401);
});
test("独立 WebSocket 使用共享命令参数，只接收匹配回执，关闭后拒绝写入", async () => {
  const frames = [];
  class Socket {
    constructor() {
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      const p = g_utils.parse(data);
      frames.push({ cmd: p.cmd, body: p.rawData, seq: p.seq });
      this.onmessage({ data: new ArrayBuffer(0) });
      this.onmessage({ data: new Uint8Array([1]).buffer });
      this.onmessage({
        data: g_utils.encode({
          resp: 0,
          seq: 11,
          body: g_utils.bon.encode({ other: true }),
        }),
      });
      this.onmessage({
        data: g_utils.encode({
          resp: p.seq,
          seq: 12,
          body: g_utils.bon.encode({ ok: true }),
        }),
      });
    }
    close() {}
  }
  const ws = await connect("test", Socket);
  try {
    assert.equal((await ws.send("role_getroleinfo")).ok, true);
    assert.equal(frames[0].body.platform, "hortor");
    await ws.send("item_openbox", { number: 2 });
    assert.equal(frames[1].seq, 2);
    assert.equal(frames[1].body.number, 2);
  } finally {
    ws.close();
  }
  assert.throws(() => ws.send("role_getroleinfo"), /不可用/);
});
test("篝火只收已达标奖励，不向对手发起战斗", async () => {
  const { run, role, session } = fixture();
  role.legionId = 123;
  const send = session.send;
  const extra = [];
  session.send = async (cmd, data) => {
    if (cmd === "role_getroleinfo") return send(cmd, data);
    extra.push(cmd);
    return {
      siege: {
        level: 1,
        levelReward: cmd === "club_getinfo" ? {} : { 1: true },
      },
    };
  };
  const { results } = await run({ mode: "camp" });
  assert.deepEqual(extra, ["club_getinfo", "club_claimlevelreward"]);
  assert.equal(results.camp.status, "completed");
});

test("四阵营只扫未使用免费次数的已通关层，重做不消耗库存券或深海周次数", async () => {
  const { role, raw, session, run, calls } = fixture();
  raw.ModuleConf = { 10034: { condition: [{ type: 1, value: 3001 }] } };
  role.levelId = 3001;
  role.genie = { 1: 0, 2: -1, 3: 9, 5: 5 };
  role.statisticsTime["genie:daily:free:3"] = dayStart + 1;
  const send = session.send;
  session.send = async (cmd, args) => {
    if (cmd === "genie_sweep")
      role.statisticsTime[`genie:daily:free:${args.genieId}`] = dayStart + 5;
    return send(cmd, args);
  };
  for (let i = 0; i < 2; i++) await run({ mode: "sweeps" });
  delete role.statisticsTime;
  await run({ mode: "sweeps" });
  assert.deepEqual(
    calls.filter((c) => c.cmd === "genie_sweep").map((c) => c.data),
    [{ genieId: 1, sweepCnt: 1 }],
  );
});

test("扭蛋只在官方免费日核实免费单抽，状态有误或已使用时不发起", async () => {
  const { role, daily, raw, run, session, calls } = fixture();
  raw.GachaConstant = { gachaFreeNum: 1, gachaFreeDay: [2, 4, 6] };
  await run({ mode: "gacha" }); // Monday
  daily.dailyTime += 86400;
  const tuesday = { mode: "gacha", now: () => morning + 86400000 };
  role.statistics["gacha:free"] = null;
  await run(tuesday);
  role.statistics["gacha:free"] = 0;
  const send = session.send;
  session.send = async (cmd, args) => {
    if (cmd === "gacha_drawreward")
      role.statistics["gacha:free"] = daily.dailyTime + 1;
    return send(cmd, args);
  };
  const outcome = await run(tuesday);
  assert.equal(outcome.results.gacha.status, "completed");
  await run(tuesday);
  assert.deepEqual(
    calls.filter((c) => c.cmd === "gacha_drawreward").map((c) => c.data),
    [{ num: 1, isGroup: false }],
  );
});

test("每日卡、特惠和珍宝阁只走领取命令，价格或消耗道具变化即跳过特惠", async () => {
  const { role, raw, session, run, calls, count } = fixture();
  raw.CardConf = { 1: { cardSpend: 0 }, 4003: { cardSpend: 12800 } };
  role.cardTime = {};
  const send = session.send;
  session.send = async (cmd, args) => {
    if (cmd === "card_claimreward")
      role.cardTime[args.cardId] = { lastClaimTime: dayStart + 1 };
    return send(cmd, args);
  };
  await run({ mode: "cards" });
  await run({ mode: "cards" });
  role.cardTime[4003] = { lastClaimTime: dayStart - 1 };
  await run({ mode: "cards" });
  assert.deepEqual(
    calls.filter((c) => c.cmd === "card_claimreward").map((c) => c.data.cardId),
    [1, 4003],
  );
  const result = await run({ mode: "collection" });
  assert.equal(result.results.collection.status, "sent");
  assert.equal(count("collection_claimfreereward"), 1);
  await run({ mode: "gift" });
  raw.DailyDealConf[1].costItemID = 2001;
  await run({ mode: "gift" });
  raw.DailyDealConf[1] = { price: 50, costItemID: 0, paymentType: 0 };
  await run({ mode: "gift" });
  assert.equal(count("discount_claimreward"), 1);
});

test("同日额度已登记时跳过消费，继续完成余下免费任务", async () => {
  const { role, run, count } = fixture();
  role.statistics["recruit:one:free"] = dayStart;
  const outcome = await run({
    plan: { ...defaults(), spend: ["recruit", "box"] },
    reserve: () => false,
  });
  assert.match(outcome.results["4"].note, /额度/);
  assert.match(outcome.results["7"].note, /额度/);
  assert.equal(count("hero_recruit") + count("item_openbox"), 0);
  assert.equal(count("fight_startareaarena"), 3);
  assert.equal(count("task_claimdailyreward"), 1);
});

test("私有 HTTPS 登录代理只接收已登录的导入请求，管理会话与响应头不会透传", async (t) => {
  const origin = "https://helper.example.org";
  const calls = [];
  const app = createApp({
    access: "demo",
    origin,
    dist: "dist",
    loginRequest: async (route, data) => {
      calls.push({ route, data });
      return {
        status: 200,
        body: "ok",
        headers: { "Set-Cookie": "not-allowed" },
      };
    },
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => app.close());
  const url = `http://127.0.0.1:${app.address().port}`;
  const path = "/api/hortor/comb-login-server/api/v1/login";
  const post = (endpoint, data, cookie = "") =>
    fetch(url + endpoint, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-XYZW": "1",
        "X-XYZW-Account": "1",
        Cookie: cookie,
        Authorization: "Bearer should-never-leave",
      },
      body: JSON.stringify(data),
    });
  assert.equal((await post(path, {})).status, 401);
  const login = await post("/api/automation/login", {
    username: "admin",
    password: "demo",
  });
  assert.match(login.headers.get("set-cookie"), /Secure/);
  const auth = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await post(`${path}/invalid`, {}, auth)).status, 404);
  const res = await post(`${path}?gameId=xyzwapp`, { test: true }, auth);
  assert.equal(await res.text(), "ok");
  assert.equal(res.headers.has("set-cookie"), false);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].route.target.href,
    "https://comb-platform.hortorgames.com/comb-login-server/api/v1/login?gameId=xyzwapp",
  );
  assert.equal(calls[0].route.headers.Authorization, undefined);
  assert.equal(calls[0].route.headers.Cookie, undefined);
  assert.equal(calls[0].data.toString(), '{"test":true}');
});

test("任务图鉴按时间顺序选择下一期，每个赛程有明确的起止时间与动作", () => {
  const schedule = JSON.parse(
    readFileSync(new URL("../src/tasks/windows.json", import.meta.url), "utf8"),
  );
  const actions = readFileSync(
    new URL("../docs/reference/game-catalog/actions.csv", import.meta.url),
    "utf8",
  )
    .split(/\r?\n/)
    .map((r) => r.split(",")[0]);
  for (const { ids, windows } of Object.values(schedule)) {
    assert.ok(ids.length > 0 && ids.every((id) => actions.includes(id)));
    assert.ok(windows.length > 0);
    let previous = 0;
    for (const [start, end] of windows) {
      assert.ok(Number.isSafeInteger(start) && Number.isSafeInteger(end));
      assert.ok(start > previous && start < end);
      previous = start;
    }
  }
});

test("周积分只补本周达标档，跨周旧数据与回读未确认都不会触发下一档", async () => {
  const { daily, run, raw, count, session } = fixture();
  raw.WeekLimitConf.push({ id: 2, limit: 200 });
  daily.weekPoint = 240;
  daily.weekTime = dayStart - 1;
  const old = await run({ mode: "weekly-points" });
  assert.equal(old.view.weekly, null);
  assert.equal(count("task_claimweekreward"), 0);
  daily.weekTime = dayStart;
  const send = session.send;
  session.send = async (cmd, data) => {
    const res = await send(cmd, data);
    if (cmd === "task_claimweekreward") daily.weekReward = {};
    return res;
  };
  const unconfirmed = await run({ mode: "weekly-points" });
  assert.equal(unconfirmed.results["weekly-points"].status, "deferred");
  assert.equal(count("task_claimweekreward"), 1);
  session.send = send;
  daily.weekReward[1] = true;
  await run({ mode: "weekly-points" });
  await run({ mode: "weekly-points" });
  assert.equal(count("task_claimweekreward"), 2);
  assert.equal(count("task_claimdailyreward"), 0);
});

test("周计划按星期执行，不动日常和库存。手动补领奖励不受星期限制", async () => {
  const { role, session, count, run, calls } = fixture();
  const plan = {
    ...defaults(),
    weekdays: [7],
    tasks: ["weekly-points", "deep-sea"],
  };
  role.genie = { 5: 1 };
  const send = session.send;
  session.send = async (cmd, data) => {
    if (cmd === "genie_sweep") {
      role.statistics["genie:daily:free:5"] = 1;
      role.statisticsTime["genie:daily:free:5"] = dayStart + 10;
    }
    return send(cmd, data);
  };
  await run({ plan, scheduled: true });
  await run({ plan, mode: "weekly-sync" });
  assert.ok(calls.every((c) => c.cmd === "role_getroleinfo"));
  const first = await run({ plan, mode: "weekly" });
  assert.equal(first.view.deepSea.claimed, true);
  await run({ plan, mode: "weekly" });
  assert.equal(count("genie_sweep"), 1);
  assert.equal(count("task_claimweekreward"), 1);
  assert.equal(count("task_claimdailypoint"), 0);
  assert.equal(count("task_claimdailyreward"), 0);
  assert.equal(count("hero_recruit"), 0);
  await assert.rejects(run({ plan, mode: "events" }), /启用/);
  assert.equal(validPlan({ ...plan, weekdays: [7, 7] }), false);
  assert.equal(validPlan({ ...plan, weekdays: [] }), false);
  assert.equal(validPlan({ ...plan, weekdays: [8] }), false);
});

test("跨日保留本周快照与角色计划，周一零点过期。旧版日周宝箱授权可继续用", async (t) => {
  const { service, advance, count, restart } = backend(t);
  await service.authorize(credentials);
  const { id } = credentials;
  service.configure(currentRole(service, id), {
    enabled: false,
    times: ["08:00"],
    tasks: ["points"],
    spend: [],
  });
  service.enqueue(currentRole(service, id), "weekly-points");
  await idle(service);
  assert.equal(count("task_claimweekreward"), 1);
  service.configure(currentRole(service, id), {
    ...defaults(),
    tasks: ["deep-sea"],
    weekdays: [2, 5],
  });
  const db = restart();
  advance(86400000);
  const next = db.status().roles[0];
  assert.equal(next.view, null);
  assert.deepEqual(next.plan.weekdays, [2, 5]);
  assert.equal(next.weekView.weekly.points, 100);
  advance((dayStart + 7 * 86400) * 1000 - (morning + 86400000) - 1);
  assert.equal(db.status().roles[0].weekView.weekly.points, 100);
  advance(1);
  assert.equal(db.status().roles[0].weekView, null);
});

test("通行证只领本期已达标周任务经验，忽略每日任务、过期通行证及已领取项", async () => {
  const { raw, session, run, calls } = fixture();
  raw.BattlePassMissionConf = [
    { id: 91, actId: 9, periodType: 1, completeValue: 1 },
    { id: 92, actId: 9, periodType: 2, completeValue: 3, expPoints: 300 },
    {
      id: 93,
      actId: 9,
      periodType: 2,
      completeValue: 20,
      completeCondition: 7,
      expPoints: 600,
    },
    { id: 94, actId: 9, periodType: 2, completeValue: 1 },
    { id: 81, actId: 8, periodType: 2, completeValue: 1 },
  ];
  const info = {
    weekTime: dayStart,
    complete: { 91: 1, 92: 3, 93: 2, 94: 1 },
    taskClaimed: { 94: true },
  };
  const send = session.send;
  const extra = [];
  session.send = async (cmd, data) => {
    if (!cmd.startsWith("activity_")) return send(cmd, data);
    extra.push({ cmd, data });
    if (cmd === "activity_warordertaskclaim")
      info.taskClaimed[data.missionId] = true;
    return { activity: { warOrderActivityInfo: { 9: structuredClone(info) } } };
  };
  const sync = await run({ mode: "weekly-sync" });
  assert.equal(sync.view.passes["pass-weekly"].status, "claimable");
  const { missions } = sync.view.passes["pass-weekly"];
  assert.deepEqual(
    missions.map((m) => m.id),
    [92, 93, 94],
  );
  assert.deepEqual(missions[1], {
    actId: 9,
    id: 93,
    condition: 7,
    target: 20,
    progress: 2,
    claimed: false,
    exp: 600,
  });
  assert.equal(missions[2].claimed, true);
  assert.ok(
    extra.every((c) =>
      ["activity_get", "activity_warorderget"].includes(c.cmd),
    ),
  );
  const take = await run({ mode: "pass-weekly" });
  assert.match(take.results["pass-weekly"].note, /300/);
  assert.equal(take.view.passes["pass-weekly"].missions[0].claimed, true);
  await run({ mode: "pass-weekly" });
  info.weekTime = dayStart - 5;
  info.taskClaimed = {};
  assert.equal(
    (await run({ mode: "pass-weekly" })).results["pass-weekly"].status,
    "deferred",
  );
  assert.deepEqual(
    extra
      .filter((c) => c.cmd === "activity_warordertaskclaim")
      .map((c) => c.data),
    [{ actId: 9, missionId: 92 }],
  );
  assert.ok(calls.every((c) => c.cmd === "role_getroleinfo"));
});

function peachFixture() {
  const f = fixture();
  f.role.legionId = 712;
  f.raw.PayLoadTasks = [
    { Id: 1, payLoadTaskType: 3, taskPara: 1 },
    { Id: 2, payLoadTaskType: 3, taskPara: 2 },
  ];
  f.raw.PayLoadTaskProgress = [1, 2].flatMap((group) =>
    [5, 10, 15, 20, 25, 30, 35].map((n) => ({
      payLoadTaskGroup: group,
      taskPointRequire: n,
    })),
  );
  const data = {
    taskMap: { 3: { typ: 3, progress: 3, claimedProgress: 1 } },
    progressMap: { 1: 25, 2: 30 },
    legionPoint: 35,
    selfPoint: 35,
    firstLegionId: 712,
  };
  const calls = [];
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    if (cmd === "role_getroleinfo") return send(cmd, args);
    calls.push({ cmd, args });
    if (cmd === "legion_getpayloadtask")
      return { payloadTask: structuredClone(data) };
    if (cmd === "legion_claimpayloadtask")
      data.taskMap[3].claimedProgress = args.taskId;
    if (cmd === "legion_claimpayloadtaskprogress")
      data.progressMap[args.taskGroup] += 5;
    if (cmd === "club_getinfo")
      return {
        siege: {
          level: 2,
          levelReward: { 1: true },
          taskResetTime: dayStart,
          taskClaimedMap: {},
        },
      };
    return {};
  };
  return { ...f, data, actions: calls };
}

test("活动同步严格只读，蟠桃任务与个人及俱乐部奖励补到 35 分且逐次回读", async () => {
  const { run, actions, data, raw } = peachFixture();
  raw.EvoTowerScheduleConf = {
    1: {
      id: 1,
      evoGachaStart: dayStart,
      evoGachaEnd: dayStart + 86400,
      evoTowerStart: dayStart,
      evoTowerEnd: dayStart + 86400,
    },
  };
  const snap = await run({ mode: "events-sync" });
  assert.equal(snap.view.passes.camp.status, "claimable");
  assert.match(snap.view.passes.peach.note, /待领 4/);
  assert.ok(
    actions.every((c) =>
      ["club_getinfo", "legion_getpayloadtask", "mergebox_getinfo"].includes(
        c.cmd,
      ),
    ),
  );
  const plan = { ...defaults(), tasks: ["peach"], spend: ["box"] };
  const taken = await run({ mode: "events", plan, previous: snap.view });
  assert.equal(taken.view.passes.camp.status, "claimable");
  assert.equal(taken.view.passes.peach.status, "completed");
  assert.deepEqual(data.progressMap, { 1: 35, 2: 35 });
  await run({ mode: "peach" });
  assert.deepEqual(
    actions.filter((c) => c.cmd.startsWith("legion_claim")).map((c) => c.args),
    [{ taskId: 2 }, { taskGroup: 1 }, { taskGroup: 1 }, { taskGroup: 2 }],
  );
  assert.equal(
    (await run({ mode: "sync", previous: taken.view })).view.passes.peach
      .status,
    "completed",
  );
});

test("蟠桃奖励状态缺失或回读未确认时停止，未达档位不得提前领取", async () => {
  const { session, data, run, actions } = peachFixture();
  data.taskMap = {};
  data.legionPoint = 29;
  data.selfPoint = 31;
  await run({ mode: "peach" });
  delete data.progressMap;
  assert.equal((await run({ mode: "peach" })).results.peach.status, "deferred");
  assert.equal(
    actions.filter((c) => c.cmd.startsWith("legion_claim")).length,
    0,
  );
  data.progressMap = { 1: 25, 2: 25 };
  const send = session.send;
  session.send = async (cmd, args) => {
    const reply = await send(cmd, args);
    if (cmd === "legion_claimpayloadtaskprogress") data.progressMap[2] = 25;
    return reply;
  };
  assert.equal((await run({ mode: "peach" })).results.peach.status, "deferred");
  assert.equal(
    actions.filter((c) => c.cmd.startsWith("legion_claim")).length,
    1,
  );
});

test("只有周任务的角色在未选中日不登录，下一次执行按所选星期显示", async (t) => {
  const { service, advance, daily, count } = backend(t);
  await service.authorize(credentials);
  const plan = {
    ...defaults(),
    enabled: true,
    tasks: ["weekly-points"],
    weekdays: [3],
  };

  service.configure(currentRole(service, credentials.id), plan);
  service.tick();
  await idle(service);
  assert.equal(service.status().runs.length, 0);
  await setImmediate();
  assert.equal(
    service.status().roles[0].upcoming["weekly-points"],
    Date.parse("2026-12-23T00:25:00+08:00"),
  );
  advance(2 * 86400000);
  daily.dailyTime += 2 * 86400;
  service.tick();
  await idle(service);
  assert.equal(count("task_claimweekreward"), 1);
  assert.equal(service.status().runs.length, 1);
});

function contestFixture() {
  const f = fixture();
  const day = dayStart + 86400;
  const start = day * 1000;
  let ms = start + 12 * 3600000;
  f.daily.dailyTime = day;
  f.role.legionId = 13;
  f.raw.ClubWarScheduleConf = {
    4: { startDate: "2026/12/18", endDate: "2027/01/14" },
  };
  f.raw.ClubWarConstantConf = {
    challengeNum: 10,
    SuccessfulChallengeNum: 3,
    matchDayBattleTime: [36000, 79200],
  };
  const record = { attackCnt: 0, aSuccessCnt: 0 };
  const info = {
    siege: {
      roleId: 813,
      attackMap: { 261222: record },
      level: 0,
      levelReward: {},
      taskClaimedMap: {},
      taskProgress: {},
      taskResetTime: day,
    },
    club: {
      phase: "261221",
      oppoMap: {
        2: { defenders: { 1: { roleId: 800 }, 11: { roleId: 801 } } },
      },
      members: { 813: { roleId: 813 } },
    },
  };
  const match = {
    id: 206,
    season: 1,
    round: 8,
    ApexStage: 8,
    serverDate: "2026/12/22",
    fightTime: 68400,
    endTime: 71100,
    advanceNum: 2,
  };
  f.raw.ApexScheduleConf = {
    206: match,
    207: {
      ...match,
      id: 207,
      ApexStage: 9,
      fightTime: 77400,
      endTime: 80100,
      advanceNum: 0,
    },
  };
  f.raw.ApexStageConf = {
    8: { simpleName: "4强赛" },
    9: { simpleName: "季军赛" },
  };
  const roleInfo = { resetTime: { day: "261222" }, guessMap: {} };
  const pairs = [
    [
      { teamId: 4, cheerCnt: 2 },
      { teamId: 5, cheerCnt: 2 },
    ],
    [{ teamId: 6, cheerCnt: 2 }, { teamId: 7 }],
    [
      { teamId: 1, cheerCnt: 2 },
      { teamId: 2, cheerCnt: 5 },
    ],
    [
      { teamId: 3, cheerCnt: 6 },
      { teamId: 8, cheerCnt: 4 },
    ],
  ];
  const opts = { confirm: true };
  const normal = f.session.send;
  f.session.send = async (cmd, args) => {
    if (cmd === "role_getroleinfo") return normal(cmd, args);
    f.calls.push({ cmd, data: args });
    if (cmd === "club_getinfo") return structuredClone(info);
    if (cmd === "presetteam_getinfo")
      return { presetTeamInfo: { 4: { teamInfo: { 0: { heroId: 107 } } } } };
    if (cmd === "club_attack" && opts.confirm) {
      record.attackCnt++;
      record.aSuccessCnt++;
    }
    if (cmd === "apex_getroleinfo")
      return { apexRoleInfo: structuredClone(roleInfo) };
    if (cmd === "apex_getguesslist")
      return { apexGuessList: pairs, last: true };
    if (cmd === "apex_guess" && opts.confirm)
      (roleInfo.guessMap[ms < start + 68400000 ? 206 : 207] ??= []).push(
        args.teamId,
      );
    if (cmd === "saltcup26_getbetinfo")
      return {
        roleData: {
          betRecord: {
            901: { a: { pick: 0 }, b: { pick: 2 } },
            902: { c: { pick: 0 } },
          },
        },
      };
    return {};
  };
  const plan = {
    ...defaults(),
    tasks: ["apex-guess", "camp-attack", "camp"],
    campSettings: {
      ...defaults().campSettings,
      campGroup: 2,
      campFormation: 4,
    },
  };
  return {
    ...f,
    day,
    info,
    record,
    roleInfo,
    opts,
    plan,
    at: (h) => {
      ms = start + h * 3600000;
    },
    execute: (mode, patch = {}) =>
      f.run({ mode, plan, now: () => ms, ...patch }),
  };
}

test("挑战和竞猜默认关闭，活动同步查资格和名额，补领奖励不触发出战和选队", async () => {
  const f = contestFixture();
  for (const id of ["camp-attack", "apex-guess"]) {
    assert.equal(defaults().tasks.includes(id), false);
    await assert.rejects(f.execute(id, { plan: defaults() }), /启用/);
  }
  assert.equal(
    validPlan({
      ...f.plan,
      campSettings: { ...f.plan.campSettings, campFormation: 7 },
    }),
    false,
  );
  assert.equal(
    validPlan({
      ...f.plan,
      campSettings: { ...f.plan.campSettings, useItem: true },
    }),
    false,
  );
  const { view } = await f.execute("events-sync", { plan: defaults() });
  assert.equal(view.passes["camp-attack"].status, "available");
  assert.match(
    view.passes["apex-guess"].note,
    /已猜 0\/2.*领先方支持率 71\.4%/,
  );
  assert.equal(view.passes["salt-cup"].status, "skipped");
  assert.equal(f.count("club_getinfo"), 1);
  await f.execute("events");
  assert.equal(f.count("club_attack"), 0);
  assert.equal(f.count("apex_guess"), 0);
  assert.equal(f.count("apex_vote"), 0);
  assert.equal(f.count("saltcup26_getbetinfo"), 0);
});
test("营地只打所选组和阵容，特权不提高基础额度，到 3 胜或 10 次即停", async () => {
  const f = contestFixture();
  f.role.statisticsTime["paid:car:s"] = f.day + 86400;
  const round = await f.execute("camp-attack");
  assert.match(round.results["camp-attack"].note, /已核实 3 次/);
  assert.equal(f.count("club_attack"), 3);
  for (const { data } of f.calls.filter((c) => c.cmd === "club_attack")) {
    assert.equal(data.targetId, 801);
    assert.equal(data.useItem, false);
    assert.equal(data.teamSetParams.battleTeam[0], 107);
  }
  await f.execute("camp-attack");
  assert.equal(f.count("club_attack"), 3);
  f.record.attackCnt = 9;
  f.record.aSuccessCnt = 0;
  await f.execute("camp-attack");
  assert.equal(f.count("club_attack"), 4);
  assert.equal(f.record.attackCnt, 10);
});
test("营地缺失次数、错误角色、赛期变化及未确认回执时不自动追加挑战", async () => {
  const f = contestFixture();
  f.info.siege.roleId = 100;
  await f.execute("camp-attack");
  f.info.siege.roleId = 813;
  f.info.siege.attackMap = null;
  await f.execute("camp-attack");
  assert.equal(f.count("club_attack"), 0);
  f.info.siege.attackMap = { 261222: f.record };
  f.opts.confirm = false;
  const first = await f.execute("camp-attack");
  assert.equal(first.results["camp-attack"].status, "deferred");
  assert.equal(f.count("club_attack"), 1);
  f.at(22);
  await f.execute("camp-attack");
  assert.equal(f.count("club_attack"), 1);
});
test("盐山只选未猜且明确领先的队，跳过平票和缺数据，并回读去重", async () => {
  const f = contestFixture();
  f.roleInfo.guessMap[206] = ["1"];
  const result = await f.execute("apex-guess");
  assert.match(
    result.results["apex-guess"].note,
    /2\/2.*最近选中队伍支持率 60\.0%/,
  );
  await f.execute("apex-guess");
  assert.deepEqual(
    f.calls.filter((c) => c.cmd === "apex_guess").map((c) => c.data),
    [{ teamId: 3 }],
  );
  assert.equal(f.count("apex_vote"), 0);
  f.roleInfo.guessMap = {};
  f.opts.confirm = false;
  assert.equal(
    (await f.execute("apex-guess")).results["apex-guess"].status,
    "deferred",
  );
  assert.equal(f.count("apex_guess"), 2);
  f.roleInfo.guessMap = null;
  await f.execute("apex-guess");
  assert.equal(f.count("apex_guess"), 2);
});
test("盐山开赛截止，等前场结束再猜季军赛，排队跨过截止时间时不会选队", async () => {
  const f = contestFixture();
  f.at(19);
  await f.execute("apex-guess");
  assert.equal(f.count("apex_getroleinfo"), 0);
  f.at(19.75);
  await f.execute("apex-guess");
  assert.deepEqual(f.roleInfo.guessMap[207], [2]);
  assert.equal(f.count("apex_guess"), 1);
  f.roleInfo.guessMap = {};
  await f.execute("apex-guess", {
    sleep: async () => {
      if (f.count("apex_getguesslist") === 2) f.at(21.5);
    },
  });
  assert.equal(f.count("apex_guess"), 1);
});
test("盐杯按实际赛程只查本场，不沿用最后一条记录或发送选择", async () => {
  const f = contestFixture();
  f.raw.FootballMatchScheduleConf = {
    901: {
      id: 901,
      betStart: f.day + 3600,
      betEnd: f.day + 50000,
      matchStart: f.day + 50001,
    },
  };
  const snap = await f.execute("events-sync");
  assert.match(snap.view.passes["salt-cup"].note, /1\/2/);
  f.at(15);
  await f.execute("events-sync");
  assert.equal(f.count("saltcup26_getbetinfo"), 1);
  assert.equal(f.count("saltcup26_placebet"), 0);
});

test("功法显示基础容量和实际到账，单独加收跨重启不重跑也不占用日常时段", async (t) => {
  const { service, raw, session, restart, advance, count, run } = backend(t);
  raw.LegacyScheduleConf = {
    11: { id: 11, legacyStart: dayStart, legacyEnd: dayStart + 86400 },
  };
  raw.LegacyConstant = { minDreamDustCollect: 60, dreamDustItemId: 37007 };
  raw.LegacyDreamDustConf = {
    1: { produceSpeed: 257142, produceTimeMax: 21600 },
  };
  const before = {
    scheduleId: 11,
    produceLevelId: 1,
    produceItemCnt: 0,
    hangUpBeginTime: dayStart * 1000,
  };
  const normal = session.send;
  let collections = 0;
  session.send = async (cmd, args) => {
    if (cmd === "legacy_getinfo") return { roleLegacy: { ...before } };
    if (cmd === "legacy_claimhangup") {
      collections++;
      before.produceItemCnt += 84;
      before.hangUpBeginTime = morning;
      return { reward: [{ itemId: 37007, value: 84 }] };
    }
    return normal(cmd, args);
  };
  const snap = await run({ mode: "events-sync" });
  assert.deepEqual(snap.view.passes["legacy-hangup"].production, {
    estimated: 84,
    capacity: 84,
    fullAt: dayStart * 1000 + 21600000,
    level: 1,
    season: 11,
  });
  assert.equal(collections, 0);
  const plan = {
    ...defaults(),
    enabled: true,
    tasks: ["legacy-hangup", "pass-weekly"],
    legacyExtra: false,
    times: ["09:00"],
  };
  assert.equal(validPlan({ ...plan, legacyExtra: true, tasks: ["2"] }), false);
  await service.authorize(credentials);
  service.configure(currentRole(service, credentials.id), plan);
  service.tick();
  await idle(service);
  assert.equal(collections, 1);
  assert.equal(service.status().runs[0].mode, "legacy-hangup");
  assert.match(
    service.status().runs[0].results["legacy-hangup"].note,
    /已领残卷 ×84/,
  );
  assert.equal(count("system_mysharecallback"), 0);
  const db = restart();
  db.tick();
  await idle(db);
  assert.equal(db.status().runs.length, 1);
  advance(3600000);
  db.tick();
  await idle(db);
  assert.equal(count("system_mysharecallback"), 0);
  assert.equal(db.status().runs[0].mode, "pass-weekly");
  assert.equal(
    db.status().roles[0].upcoming["legacy-hangup"],
    Date.parse("2026-12-21T12:05:00+08:00"),
  );
});

test("盐山记录属于其他角色时不提交，自动出战只执行所选角色的独立开关", async () => {
  const f = contestFixture();
  f.roleInfo.roleId = "2222";
  const plan = { ...f.plan, tasks: ["apex-guess"] };
  const first = await f.execute("all", { scheduled: true, plan });
  assert.equal(first.results["apex-guess"].status, "deferred");
  assert.equal(f.count("apex_guess"), 0);
  f.roleInfo.roleId = 813;
  await f.execute("all", { scheduled: true, plan });
  assert.equal(f.count("apex_guess"), 2);
  assert.equal(f.count("club_attack"), 0);
  await f.execute("all", {
    scheduled: true,
    plan: { ...plan, tasks: ["camp-attack"] },
  });
  assert.equal(f.count("club_attack"), 3);
  assert.equal(f.count("club_taskclaim"), 0);
});
function managedGame(t, start = morning) {
  const f = fixture();
  const dir = mkdtempSync(join(tmpdir(), "xyzw-managed-"));
  const dials = [];
  const sockets = [];
  let time = start;
  let bad = false;
  let disconnectOn;
  function transport(token, _, signal) {
    const main = token === credentials.token;
    dials.push(main ? 813 : 999);
    class Socket {
      constructor() {
        sockets.push(this);
        queueMicrotask(() => {
          if (bad === "hang" && main) return;
          if (bad === "network" && main) this.onerror();
          else this.onopen();
        });
      }
      async send(data) {
        const { cmd, seq, rawData } = g_utils.parse(data);
        if (!seq) return;
        const body = await f.session.send(cmd, rawData);
        if (body.role && (!main || bad === "mismatch")) body.role.roleId = 999;
        if (cmd === disconnectOn) {
          this.onclose();
          return;
        }
        this.onmessage({ data: JSON.stringify({ resp: seq, body }) });
      }
      close() {
        this.closed = true;
      }
    }
    return connect(token, Socket, signal);
  }
  const options = {
    key: Buffer.alloc(32, 20),
    path: join(dir, "managed.sqlite"),
    now: () => time,
    configuration: async () => ({ raw: f.raw }),
    sleep,
    transport,
  };
  let service = createScheduler(options);
  t.after(() => {
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    ...f,
    service,
    dials,
    sockets,
    status: () => service.status().roles[0].connection,
    advance: (ms) => {
      time += ms;
    },
    drop: (cmd) => {
      disconnectOn = cmd;
    },
    failure: (value) => {
      bad = value;
    },
    restart() {
      service.close();
      service = createScheduler(options);
      return service;
    },
    async tick() {
      service.tick();
      await idle(service);
    },
  };
}

const managedPlan = {
  ...defaults(),
  enabled: true,
  tasks: ["2"],
};

const beforeShare = dayStart * 1000 + 15 * 60000;

test("空闲保持长连接并复用，前台接管、暂停、撤销和重新授权释放连接", async (t) => {
  const {
    service: s,
    dials,
    sockets,
    tick,
    advance,
    status,
  } = managedGame(t, beforeShare);
  const { id } = credentials;
  await s.authorize(credentials);
  await tick();
  assert.equal(status().state, "paused");
  assert.equal(sockets[0].closed, true);
  s.configure(currentRole(s, id), managedPlan);
  await tick();
  await tick();
  assert.equal(status().state, "online");
  assert.equal(s.status().runs.length, 0);
  s.enqueue(currentRole(s, id), "sync");
  await idle(s);
  assert.equal(s.status().runs[0].status, "done");
  assert.equal(dials.length, 2);
  assert.ok(!sockets[1].closed);
  s.hold(id, "test-tab");
  assert.equal(sockets[1].closed, true);
  advance(89999);
  await tick();
  assert.equal(status().state, "held");
  advance(1);
  await tick();
  assert.equal(status().state, "online");
  assert.equal(dials.length, 3);
  s.configure(currentRole(s, id), { ...managedPlan, enabled: false });
  assert.equal(sockets[2].closed, true);
  await tick();
  assert.equal(dials.length, 3);
  s.configure(currentRole(s, id), managedPlan);
  await tick();
  await s.authorize(credentials);
  assert.equal(status().state, "paused");
  assert.equal(sockets[3].closed, true);
  s.configure(currentRole(s, id), managedPlan);
  await tick();
  s.revoke(currentRole(s, id));
  assert.equal(sockets.at(-1).closed, true);
  advance(3600000);
  await tick();
  assert.equal(dials.length, 6);
});

test("长连接断开后重连 5 次，身份不符也计失败，重启后仍等满一小时并补缺", async (t) => {
  const {
    service: s,
    dials,
    sockets,
    tick,
    advance,
    status,
    failure,
    restart,
    count,
  } = managedGame(t, beforeShare);
  const { id } = credentials;
  await s.authorize(credentials);
  s.configure(currentRole(s, id), managedPlan);
  await tick();
  sockets.at(-1).onerror();
  sockets.at(-1).onclose();
  await setImmediate();
  assert.deepEqual(status(), {
    state: "waiting",
    failures: 0,
    retryAt: beforeShare + 15000,
    reason: "游戏连接异常中断",
  });
  for (let i = 1; i <= 5; i++) {
    failure(i % 2 === 0 ? "mismatch" : "network");
    advance(14999);
    await tick();
    assert.equal(dials.length, 1 + i);
    advance(1);
    await tick();
    assert.equal(status().failures, i);
    assert.equal(
      status().reason,
      i % 2 === 0 ? "游戏角色 ID 不匹配" : "游戏连接握手失败",
    );
    assert.equal(dials.length, 2 + i);
  }
  assert.deepEqual(status(), {
    state: "cooldown",
    failures: 5,
    retryAt: beforeShare + 75000 + 3600000,
    reason: "游戏连接握手失败",
  });
  const cooldownStatus = status();
  const after = restart();
  assert.deepEqual(status(), cooldownStatus);
  failure(false);
  advance(3599999);
  await tick();
  assert.equal(after.status().runs.length, 0);
  assert.throws(
    () => after.enqueue(currentRole(after, id), "sync"),
    /等待重连/,
  );
  assert.equal(dials.length, 7);
  advance(1);
  await tick();
  assert.equal(status().state, "online");
  assert.equal(dials.length, 8);
  assert.equal(count("system_mysharecallback"), 1);
  assert.equal(after.status().runs.length, 1);
  sockets.at(-1).onclose();
  await setImmediate();
  assert.equal(status().failures, 0);
});

test("升级旧重连表保留冷却时间，不为历史失败编造原因", async (t) => {
  const { service, path, restart, advance } = backend(t);
  await service.authorize(credentials);
  service.presence(currentRole(service, credentials.id), true);
  const db = new DatabaseSync(path);
  db.exec("ALTER TABLE reconnect DROP COLUMN reason");
  const retryAt = morning + 3600000;
  db.prepare("INSERT INTO reconnect VALUES(?,?,?)").run(
    credentials.id,
    5,
    retryAt,
  );
  db.close();
  const after = restart();
  after.tick();
  assert.deepEqual(after.status().roles[0].connection, {
    state: "cooldown",
    failures: 5,
    retryAt,
    reason: null,
  });
  advance(3600000);
  after.tick();
  await idle(after);
  assert.deepEqual(after.status().roles[0].connection, { state: "online" });
});

test("单角色连接失败不阻塞其他角色，握手期间暂停会取消连接", async (t) => {
  const {
    service: s,
    dials,
    sockets,
    advance,
    tick,
    status,
    failure,
  } = managedGame(t);
  await s.authorize(credentials);
  await s.authorize({
    ...credentials,
    id: "second",
    token: "second-test-token",
  });
  for (const id of [credentials.id, "second"])
    s.configure(currentRole(s, id), { ...managedPlan, times: ["08:00"] });
  failure("network");
  await tick();
  assert.equal(status().state, "waiting");
  assert.equal(s.status().roles[1].connection.state, "online");
  assert.deepEqual(
    s.status().runs.map((r) => r.id),
    ["second"],
  );
  advance(15000);
  failure("hang");
  s.tick();
  s.tick();
  assert.equal(status().state, "connecting");
  assert.equal(dials.length, 5);
  s.configure(currentRole(s, credentials.id), {
    ...managedPlan,
    enabled: false,
  });
  await setImmediate();
  assert.equal(sockets.at(-1).closed, true);
  advance(3600000);
  await tick();
  assert.equal(dials.length, 5);
});

test("已发送的分享回执丢失，重连仅重新核验身份，不重放本轮写请求", async (t) => {
  const { service: s, advance, tick, drop, status, count } = managedGame(t);
  await s.authorize(credentials);
  s.configure(currentRole(s, credentials.id), {
    ...managedPlan,
    times: ["08:00"],
  });
  drop("system_mysharecallback");
  await tick();
  assert.equal(s.status().runs[0].status, "failed");
  assert.equal(status().state, "waiting");
  advance(15000);
  await tick();
  assert.equal(status().state, "online");
  assert.equal(s.status().runs.length, 1);
  assert.equal(count("system_mysharecallback"), 1);
});

test("心跳与空闲探测能发现无响应连接，主动关闭不留定时器", async (t) => {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout", "setInterval"],
    now: morning,
  });
  let beats = 0;
  class Socket {
    constructor() {
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      if (g_utils.parse(data).cmd === "_sys/ack") beats++;
    }
    close() {}
  }
  const ws = await connect("test", Socket);
  t.mock.timers.tick(120000);
  assert.equal(ws.idle, true);
  assert.equal(beats, 24);
  const pending = assert.rejects(ws.send("role_getroleinfo"), /超时/);
  t.mock.timers.tick(15000);
  await pending;
  await ws.closed;
  assert.ok(ws.isClosed);
  const before = beats;
  t.mock.timers.tick(50000);
  assert.equal(beats, before);
});

test("托管服务重启后仍让出使用中的角色，前台保护结束只恢复一次", async (t) => {
  const { service: s, dials, tick, advance, status, restart } = managedGame(t);
  await s.authorize(credentials);
  s.configure(currentRole(s, credentials.id), managedPlan);
  await tick();
  s.hold(credentials.id, "test-tab");
  restart();
  advance(89999);
  await tick();
  assert.equal(status().state, "held");
  assert.equal(dials.length, 2);
  advance(1);
  await tick();
  assert.equal(status().state, "online");
  assert.equal(dials.length, 3);
});

test("多个托管角色分批连接，排队时暂停的角色不会补连", async (t) => {
  let started = 0;
  const service = createScheduler({
    key: Buffer.alloc(32, 16),
    path: ":memory:",
    now: () => morning,
    transport: async (token) => {
      started++;
      return {
        close() {},
        async send() {
          return { role: { roleId: token.slice(-1) } };
        },
      };
    },
  });
  t.after(() => service.close());
  for (let i = 1; i <= 6; i++) {
    const id = String(i);
    await service.authorize({
      ...credentials,
      id,
      token: credentials.token + i,
    });
    service.configure(currentRole(service, id), managedPlan);
  }
  service.tick();
  assert.equal(started, 9);
  service.configure(currentRole(service, "4"), {
    ...managedPlan,
    enabled: false,
  });
  await setImmediate();
  assert.equal(started, 11);
  assert.equal(
    service.status().roles.filter((r) => r.connection.state === "online")
      .length,
    5,
  );
});

test("竞技场断线前已核实其他日常积分和新达标的日周宝箱，中断项不再显示执行中", async () => {
  const { session, daily, run, count } = fixture();
  daily.dailyPoint = 15;
  daily.weekPoint = 95;
  const send = session.send;
  let last;
  session.send = async (cmd, args) => {
    if (cmd === "arena_startarea") throw new Error("WebSocket 连接已关闭");
    if (cmd === "task_claimdailypoint") {
      daily.dailyPoint += 5;
      daily.weekPoint += 5;
    }
    return send(cmd, args);
  };
  await assert.rejects(
    run({
      report: (_, results) => {
        last = structuredClone(results);
      },
    }),
    /断开|已关闭/,
  );
  assert.equal(daily.complete[2], -1);
  assert.equal(count("task_claimdailyreward"), 1);
  assert.equal(count("task_claimweekreward"), 1);
  assert.equal(last["13"].status, "deferred");
  assert.match(last["13"].note, /断开|已关闭/);
  assert.ok(!Object.values(last).some((v) => v.status === "running"));
});

test("竞技场拒绝请求只跳过该项，继续后续免费领奖，原始错误消息不进入日志", async () => {
  const { session, run, count } = fixture();
  const send = session.send;
  session.send = async (cmd, args) => {
    if (cmd === "arena_getareatarget")
      throw Object.assign(new Error("private-content"), { gameCode: 200160 });
    return send(cmd, args);
  };
  const { results } = await run();
  assert.match(results["13"].note, /200160/);
  assert.match(results["13"].note, /尚未开放/);
  assert.equal(results["13"].status, "skipped");
  assert.doesNotMatch(JSON.stringify(results), /private-content/);
  assert.equal(count("fight_startareaarena"), 0);
  assert.equal(count("mail_claimallattachment"), 1);
});

test("只领奖自动领取积分和日周奖励，不发起战斗、消耗、竞猜或抽奖", async () => {
  const { run, daily, calls, role } = fixture();
  role.statistics["recruit:one:free"] = dayStart;
  const plan = {
    ...defaults(),
    spend: ["box", "recruit"],
    tasks: [
      "2",
      "4",
      "13",
      "points",
      "weekly-points",
      "camp-attack",
      "apex-guess",
      "gacha",
      "mail",
    ],
  };
  await run({ plan, mode: "rewards" });
  assert.equal(daily.complete[1], -1);
  assert.deepEqual(
    calls.filter((c) => c.cmd !== "role_getroleinfo").map((c) => c.cmd),
    [
      "task_claimdailypoint",
      "task_claimdailyreward",
      "task_claimweekreward",
      "mail_claimallattachment",
    ],
  );
  await assert.rejects(
    run({ mode: "rewards", plan: { ...defaults(), tasks: ["13"] } }),
    /启用/,
  );
});

test("九个已授权角色只保持在线，关闭计划不执行任务，掉线独立恢复", async (t) => {
  const sessions = new Map();
  let time = morning;
  const s = createScheduler({
    key: Buffer.alloc(32, 2),
    path: ":memory:",
    now: () => time,
    transport: async (token) => {
      const roleId = token.slice(-1);
      const ended = Promise.withResolvers();
      const link = {
        closed: ended.promise,
        close: ended.resolve,
        async send(cmd) {
          assert.equal(cmd, "role_getroleinfo");
          return { role: { roleId } };
        },
      };
      sessions.set(roleId, link);
      return link;
    },
  });
  t.after(() => s.close());
  for (let i = 1; i <= 9; i++) {
    const id = String(i);
    await s.authorize({ ...credentials, id, token: credentials.token + i });
    s.presence(currentRole(s, id), true);
  }
  s.tick();
  await setImmediate();
  const online = () =>
    s.status().roles.filter((r) => r.connection.state === "online").length;
  assert.equal(online(), 9);
  sessions.get("1").close();
  sessions.get("2").close();
  await setImmediate();
  assert.equal(online(), 7);
  time += 15000;
  s.tick();
  await setImmediate();
  assert.equal(online(), 9);
  s.presence(currentRole(s, "1"), false);
  s.tick();
  await setImmediate();
  assert.equal(online(), 8);
  assert.equal(s.status().runs.length, 0);
  assert.throws(() => s.presence(currentRole(s, "missing"), true), /授权/);
});

test("九个角色收到短帧仍在线，系统拒绝不丢原因，冷却结束后独立核验", async (t) => {
  const sockets = new Map();
  let time = Date.parse("2026-12-23T22:57:53+08:00");
  let rejectLogin = false;
  const s = createScheduler({
    key: Buffer.alloc(32, 7),
    path: ":memory:",
    now: () => time,
    transport(token, _, signal) {
      const roleId = token.slice(-1);
      class Socket {
        constructor() {
          sockets.set(roleId, this);
          queueMicrotask(() => this.onopen());
        }
        send(data) {
          const { seq } = g_utils.parse(data);
          if (!seq) return;
          this.onmessage({ data: new Uint8Array([1]).buffer });
          this.onmessage({
            data: rejectLogin
              ? g_utils.encode({
                  cmd: "_sys/fatal",
                  code: -1,
                  error: "token expired: sensitive-test-value",
                })
              : JSON.stringify({ resp: seq, body: { role: { roleId } } }),
          });
        }
        close() {}
      }
      return connect(token, Socket, signal);
    },
  });
  t.after(() => s.close());
  for (let i = 1; i <= 9; i++) {
    const id = String(i);
    await s.authorize({ ...credentials, id, token: credentials.token + i });
    s.presence(currentRole(s, id), true);
  }
  const tick = async () => {
    s.tick();
    await setImmediate();
  };
  const states = () => s.status().roles.map((r) => r.connection);
  await tick();
  assert.equal(states().filter((c) => c.state === "online").length, 9);
  rejectLogin = true;
  for (const socket of sockets.values())
    socket.onclose({ code: 1006, reason: "sensitive-test-value" });
  await setImmediate();
  for (let i = 1; i <= 5; i++) {
    time += 15000;
    await tick();
    for (const c of states()) {
      assert.equal(c.failures, i);
      assert.equal(c.reason, "登录凭据已过期");
    }
  }
  for (const c of states()) {
    assert.equal(c.state, "cooldown");
    assert.equal(c.retryAt, Date.parse("2026-12-23T23:59:08+08:00"));
  }
  assert.doesNotMatch(JSON.stringify(s.status()), /sensitive-test-value/);
  rejectLogin = false;
  time += 3600000;
  await tick();
  for (const c of states()) assert.deepEqual(c, { state: "online" });
  assert.equal(s.status().runs.length, 0);
});

test("竞技场首场达标立即收积分，第二场掉线不丢失首场奖励", async () => {
  const { session, run, daily, count } = fixture();
  const send = session.send;
  session.send = async (cmd, params) => {
    if (cmd === "arena_getareatarget" && count("fight_startareaarena") === 1)
      throw new Error("WebSocket 连接已关闭");
    return send(cmd, params);
  };
  await assert.rejects(run(), /关闭/);
  assert.equal(daily.complete[13], -1);
  assert.equal(count("fight_startareaarena"), 1);
});

test("托管设备自动恢复，重启后可用，退出、到期或换密钥即失效", async (t) => {
  const { service, path } = backend(t);
  let time = morning;
  const serve = async (access = "synthetic-key") => {
    const app = createApp({
      scheduler: service,
      access,
      dist: "dist",
      devicesPath: `${path}.devices`,
      now: () => time,
      origin: "https://private.invalid",
    });
    app.listen(0, "127.0.0.1");
    await once(app, "listening");
    t.after(() => {
      if (app.listening) app.close();
    });
    return app;
  };
  let app = await serve();
  const send = (op, cookie = "", data = {}) =>
    fetch(`http://127.0.0.1:${app.address().port}/api/automation/${op}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://private.invalid",
        "X-XYZW": "1",
        "X-XYZW-Account": "1",
        Cookie: cookie,
      },
      body: JSON.stringify(data),
    });
  const login = async () => {
    const response = await send("login", "", {
      username: "admin",
      password: "synthetic-key",
      remember: true,
    });
    const header = response.headers.get("set-cookie");
    assert.match(header, /HttpOnly; SameSite=Strict; Secure; Max-Age=2592000/);
    return header.split(";")[0];
  };
  const cookie = await login();
  app.close();
  await once(app, "close");
  assert.equal(
    readFileSync(`${path}.devices`).includes(cookie.split("=")[1]),
    false,
  );
  time += 86400000;
  app = await serve();
  assert.equal((await send("status", cookie)).status, 200);
  await send("logout", cookie);
  assert.equal((await send("status", cookie)).status, 401);
  const next = await login();
  time += 30 * 86400000;
  assert.equal((await send("status", next)).status, 401);
  const other = await login();
  app.close();
  await once(app, "close");
  app = await serve("changed");
  assert.equal((await send("status", other)).status, 401);
});

test("勾选立即托管复用核验连接，默认只做免费任务，不覆盖已有计划", async (t) => {
  const { service, count } = backend(t);
  const role = { ...credentials, roleId: "813", startFree: true };
  await assert.rejects(service.authorize({ ...role, roleId: "814" }), /不一致/);
  assert.equal(service.status().roles.length, 0);
  await service.authorize(role);
  const { plan, connection } = service.status().roles[0];
  assert.ok(plan.enabled && plan.keepOnline);
  assert.equal(connection.state, "online");
  assert.deepEqual(plan.spend, []);
  assert.equal(
    plan.tasks.includes("camp-attack") || plan.tasks.includes("apex-guess"),
    false,
  );
  await assert.rejects(service.authorize(role), /已托管/);
  assert.equal(count("role_getroleinfo"), 2);
  assert.deepEqual(service.status().roles[0].plan, plan);
  service.tick();
  await idle(service);
  assert.equal(service.status().runs.length, 1);
  assert.equal(count("item_openbox"), 0);
});

test("已启用角色每个时段只核对到期项，按挂机次数分时领取，不回放礼包或开箱", async (t) => {
  const { service: s, count, role, advance, daily } = backend(t);
  await s.authorize(credentials);
  role.items[2001].quantity = 6;
  s.configure(currentRole(s, credentials.id), {
    ...defaults(),
    enabled: true,
    spend: ["box"],
    tasks: ["2", "5", "points", "gift", "pass-weekly"],
  });
  s.tick();
  await idle(s);
  assert.equal(count("system_claimhangupreward"), 1);
  assert.equal(count("discount_claimreward"), 1);
  assert.equal(count("item_openbox"), 1);
  assert.equal(daily.complete[2], -1);
  assert.equal(
    s.status().roles[0].upcoming["5"],
    dayStart * 1000 + 515 * 60000,
  );
  advance(20 * 60000);
  s.tick();
  await idle(s);
  assert.equal(count("system_claimhangupreward"), 2);
  assert.equal(count("discount_claimreward"), 1);
  assert.equal(count("item_openbox"), 1);
  assert.equal(s.status().runs[0].mode, "5");
  assert(!s.status().runs[0].results.gift);
  advance(12 * 3600000);
  s.tick();
  await idle(s);
  assert.equal(count("system_claimhangupreward"), 5);
  assert.equal(count("discount_claimreward"), 1);
  assert.equal(count("item_openbox"), 1);
  assert.equal(daily.complete[5], -1);
});

test("限流后暂停至少五分钟并跨重启续做未开始项，不重复发已尝试的操作", async (t) => {
  const {
    service: s,
    session,
    count,
    advance,
    restart,
  } = backend(t, () => 0.999999);
  const old = session.send;
  session.send = async (cmd, data) => {
    const ret = await old(cmd, data);
    if (cmd === "system_mysharecallback")
      throw Object.assign(new Error("test"), { gameCode: 200400 });
    return ret;
  };
  await s.authorize(credentials);
  s.configure(currentRole(s, credentials.id), {
    ...defaults(),
    enabled: true,
    tasks: ["2", "3"],
  });
  s.tick();
  await idle(s);
  assert.equal(s.status().runs[0].status, "failed");
  assert.equal(count("friend_batch"), 0);
  assert.equal(s.status().roles[0].upcoming["3"], morning + 360000);
  const next = restart();
  assert.equal(next.status().cooldownUntil, morning + 360000);
  advance(359999);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.length, 1);
  advance(1);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs[0].mode, "3");
  assert.equal(count("friend_batch"), 1);
  assert.equal(count("system_mysharecallback"), 1);
});

test("自动批次仅执行到期项目，截止后和未授权的项目都不接受执行", async () => {
  const { run, count } = fixture();
  const slots = ["13", "7", "camp-attack", "apex-guess", "2"].map((id) => ({
    id,
    at: morning - 1000,
    until: id === "13" ? morning : morning + 60000,
  }));
  const outcome = await run({ scheduled: true, slots });
  assert.equal(count("system_mysharecallback"), 1);
  assert.equal(count("task_claimdailyreward"), 1);
  assert.equal(count("task_claimweekreward"), 1);
  for (const id of [
    "7",
    "13",
    "camp-attack",
    "apex-guess",
    "gift",
    "mail",
    "5",
  ])
    assert.equal(outcome.results[id], undefined);
  assert.equal(count("fight_startareaarena"), 0);
  assert.equal(count("item_openbox"), 0);
});

function addTowers(f) {
  const { role, raw, session } = f;
  role.levelId = 4001;
  role.tower = { id: 10, energy: 1, reward: {} };
  const evoTower = { towerId: 10, rewardTowerId: 0, energy: 2 };
  raw.ModuleConf = {
    10003: { condition: [{ type: 1, value: 51 }] },
    10137: {
      condition: [
        { type: 1, value: 4001 },
        { type: 32, value: 0 },
      ],
    },
  };
  raw.EvoTowerScheduleConf = [
    { id: 1, evoTowerStart: dayStart, evoTowerEnd: dayStart + 86400 },
  ];
  raw.EvoTowerReward = raw.TowerReward = { 1: { id: 1 }, 2: { id: 2 } };
  Object.assign(raw.ConstantConf, { towerEnergyUp: 1800, towerEnergyMax: 10 });
  const send = session.send;
  session.send = async (cmd, data) => {
    const res = await send(cmd, data);
    if (cmd === "tower_claimreward") role.tower.reward[data.rewardId] = true;
    if (cmd === "fight_starttower") {
      role.tower.id++;
      role.tower.energy--;
      return { battleData: { result: { sponsor: { ext: { curHP: 11 } } } } };
    }
    if (cmd === "evotower_getinfo")
      return { evoTower: structuredClone(evoTower) };
    if (cmd === "evotower_claimreward") evoTower.rewardTowerId++;
    return res;
  };
  return f;
}

test("双塔同步与补领各自记录已通关、待领章节，不能连带开战", async () => {
  const { run, count, calls } = addTowers(fixture());
  const plan = {
    ...defaults(),
    tasks: ["tower", "tower-rewards", "evo-tower-rewards"],
  };
  assert(!defaults().tasks.includes("tower"));
  for (const id of plan.tasks.slice(1)) assert(defaults().tasks.includes(id));
  await assert.rejects(run({ mode: "tower" }), /启用/);
  const { view } = await run({ plan, mode: "overview-sync" });
  for (const id of plan.tasks.slice(1)) {
    assert.equal(view.passes[id].tower.pending, 1);
    assert.equal(view.passes[id].status, "claimable");
  }
  assert.equal(count("tower_claimreward") + count("evotower_claimreward"), 0);
  const claimed = await run({ plan, mode: "rewards" });
  for (const id of plan.tasks.slice(1))
    assert.equal(claimed.view.passes[id].tower.pending, 0);
  await run({ plan, mode: "events" });
  assert.equal(count("tower_claimreward"), 1);
  assert.equal(count("evotower_claimreward"), 1);
  assert(!calls.some(({ cmd }) => /fight|buyenergy/.test(cmd)));
});

test("排程按项执行，普通塔挑战仅使用当前角色的鱼干，过章按授权回读领奖", async () => {
  const { role, run, count, calls } = addTowers(fixture());
  const plan = { ...defaults(), tasks: ["tower", "tower-rewards"] };
  const slot = (id) => ({ id, at: morning - 60000, until: morning + 60000 });
  await run({ plan, slots: [slot("tower-rewards")], scheduled: true });
  assert.equal(count("fight_starttower"), 0);
  role.tower.id = 16;
  role.tower.energy = 4;
  const seen = [];
  const { view } = await run({
    plan,
    slots: plan.tasks.map(slot),
    scheduled: true,
    onStart: (id) => seen.push(id),
  });
  assert.deepEqual(seen.sort(), plan.tasks);
  assert.equal(count("fight_starttower"), 4);
  assert.deepEqual(calls.find((t) => t.cmd === "fight_starttower").data, {
    battleVersion: 123,
  });
  assert.equal(count("tower_claimreward"), 2);
  assert.deepEqual(view.passes["tower-rewards"].tower, {
    cleared: 20,
    total: 20,
    pending: 0,
    energy: 0,
  });
  role.tower = { id: 9, energy: 1, reward: {} };
  const challenge = await run({
    plan: { ...plan, tasks: ["tower"] },
    mode: "tower",
  });
  assert.equal(challenge.view.passes["tower-rewards"].tower.pending, 1);
  assert.equal(count("tower_claimreward"), 2);
  assert.equal(count("fight_starttower"), 5);
  assert(!calls.some(({ cmd }) => /buyenergy|evotower/.test(cmd)));
});

test("普通塔发送前错过挑战时段时不扣鱼干", async () => {
  const { role, run, count } = addTowers(fixture());
  role.tower.id = 9;
  let now = morning;
  const { results } = await run({
    plan: { ...defaults(), tasks: ["tower"] },
    scheduled: true,
    slots: [{ id: "tower", until: morning + 500 }],
    now: () => now,
    sleep: async (n) => {
      now += n;
    },
  });
  assert.equal(results.tower.status, "deferred");
  assert.match(results.tower.note, /时段/);
  assert.equal(count("fight_starttower"), 0);
});

test("完整的旧免费托管只升级一次两塔章奖，自定义、暂停和取消后的选择均保持", async (t) => {
  const { path, service, restart } = backend(t);
  await service.authorize(credentials);
  const prior = defaults().tasks.filter((id) => !id.includes("tower-rewards"));
  assert.equal(prior.length, 26);
  const original = {
    ...defaults(),
    tasks: prior,
    enabled: true,
    keepOnline: true,
  };
  const db = new DatabaseSync(path);
  try {
    const setOld = (plan) => {
      db.exec("PRAGMA user_version=0");
      db.prepare("UPDATE roles SET plan=?").run(JSON.stringify(plan));
    };
    for (const plan of [
      { ...original, enabled: false },
      { ...original, tasks: prior.slice(1) },
      { ...original, spend: ["box"] },
      { ...original, weekdays: [1] },
    ]) {
      setOld(plan);
      assert.deepEqual(restart().status().roles[0].plan, plan);
    }
    setOld(original);
    const updated = restart();
    const plan = updated.status().roles[0].plan;
    assert.deepEqual([...plan.tasks].sort(), defaults().tasks.sort());
    assert.deepEqual(plan.spend, []);
    assert.equal(plan.keepOnline, true);
    updated.configure(currentRole(updated, credentials.id), original);
    assert.deepEqual(restart().status().roles[0].plan, original);
  } finally {
    db.close();
  }
});

test("重连验证补齐当天缺失的普通塔进度，不重放任务或多发一次查询", async (t) => {
  const f = addTowers(backend(t));
  const { service, role, count, restart } = f;
  await service.authorize(credentials);
  service.configure(currentRole(service, credentials.id), {
    ...defaults(),
    enabled: true,
    keepOnline: true,
    tasks: ["tower-rewards"],
  });
  delete role.tower.reward;
  service.tick();
  await idle(service);
  const first = service.status();
  assert.equal(first.roles[0].view.passes["tower-rewards"].status, "deferred");
  role.tower.reward = { 1: dayStart + 12 };
  const before = count("role_getroleinfo");
  const s = restart();
  s.tick();
  await idle(s);
  await setImmediate();
  const state = s.status();
  assert.equal(state.roles[0].view.passes["tower-rewards"].tower.pending, 0);
  assert.equal(state.runs.length, first.runs.length);
  assert.equal(state.runs[0].status, "partial");
  assert.equal(count("role_getroleinfo"), before + 1);
  assert.equal(count("tower_claimreward") + count("fight_starttower"), 0);
});

test("核验的游戏日不匹配时保留待确认的普通塔记录", async (t) => {
  const f = addTowers(backend(t));
  const { service, role, count, restart } = f;
  await service.authorize(credentials);
  service.configure(currentRole(service, credentials.id), {
    ...defaults(),
    enabled: true,
    keepOnline: true,
    tasks: ["tower-rewards"],
  });
  delete role.tower.reward;
  service.tick();
  await idle(service);
  role.tower.reward = { 1: dayStart - 100 };
  role.dailyTask.dailyTime -= 86400;
  const s = restart();
  s.tick();
  await idle(s);
  await setImmediate();
  assert.equal(
    s.status().roles[0].view.passes["tower-rewards"].status,
    "deferred",
  );
  assert.equal(count("tower_claimreward") + count("fight_starttower"), 0);
});

test("连接核验会修正旧快照里多章待领的普通塔，不发送任何历史领奖", async (t) => {
  const { role, service, restart, path, count } = addTowers(backend(t));
  await service.authorize(credentials);
  service.configure(currentRole(service, credentials.id), {
    ...defaults(),
    enabled: true,
    keepOnline: true,
    tasks: ["tower-rewards"],
  });
  role.tower = { id: 20, energy: 3, reward: { 2: dayStart + 1 } };
  service.tick();
  await idle(service);
  const db = new DatabaseSync(path);
  try {
    db.exec(
      `UPDATE roles SET view=json_set(view,'$.passes."tower-rewards".tower.pending',3,'$.passes."tower-rewards".status','claimable')`,
    );
  } finally {
    db.close();
  }
  const s = restart();
  s.tick();
  await idle(s);
  await setImmediate();
  assert.equal(
    s.status().roles[0].view.passes["tower-rewards"].tower.pending,
    0,
  );
  assert.equal(count("tower_claimreward") + count("fight_starttower"), 0);
});

test("托管中途截止保留已打层数，后续到期任务仍可执行", async () => {
  const { role, run, count } = addTowers(fixture());
  role.tower = { id: 0, energy: 5, reward: {} };
  let now = morning;
  const { results, view } = await run({
    scheduled: true,
    plan: { ...defaults(), tasks: ["tower", "evo-tower-rewards"] },
    slots: [
      // Allow the initial tower refresh, role read and first battle only.
      { id: "tower", until: morning + 8000 },
      { id: "evo-tower-rewards", until: morning + 60000 },
    ],
    random: () => 0.5,
    now: () => now,
    sleep: async (n) => {
      now += n;
    },
  });
  assert.equal(count("fight_starttower"), 1);
  assert.equal(results.tower.status, "deferred");
  assert.equal(view.passes["tower-rewards"].tower.cleared, 1);
  assert.equal(count("evotower_claimreward"), 1);
});

test("单项手动和一键补做均逐场回读余额，实时展示本轮进度", async () => {
  for (const mode of ["tower", "all"]) {
    const { role, run, count } = addTowers(fixture());
    role.tower = { id: 0, energy: 3, reward: {} };
    const steps = new Set();
    const { results } = await run({
      plan: { ...defaults(), tasks: ["tower"] },
      mode,
      report: (view, res) => {
        const energy = view.passes?.["tower-rewards"]?.tower?.energy;
        if (res.tower?.status === "running" && energy !== undefined)
          steps.add(energy);
      },
    });
    assert.equal(count("fight_starttower"), 3);
    assert(steps.has(2) && steps.has(1));
    assert.match(results.tower.note, /3 场/);
  }
});

test("普通塔中途限流不重发，保留最后一场已核实的进度", async () => {
  const { session, role, run } = addTowers(fixture());
  role.tower = { id: 0, energy: 8, reward: {} };
  let attempts = 0;
  let latest;
  const send = session.send;
  session.send = async (cmd, args) => {
    if (cmd === "fight_starttower" && ++attempts === 3)
      throw Object.assign(new Error("busy"), { gameCode: 200400 });
    return send(cmd, args);
  };
  await assert.rejects(
    run({
      mode: "tower",
      plan: { ...defaults(), tasks: ["tower"] },
      report: (view) => {
        latest = view.passes["tower-rewards"];
      },
    }),
    { gameCode: 200400 },
  );
  assert.equal(attempts, 3);
  assert.equal(latest.status, "deferred");
  assert.equal(latest.tower.cleared, 2);
  assert.equal(latest.tower.energy, 6);
  assert.match(latest.note, /挑战 2 场.*200400/);
});

test("主线不足 4001 时同步、补领和手动重做均不访问珍宝阁或怪异塔，历史待领失效", async () => {
  const { role, run, count, raw } = addTowers(fixture());
  role.levelId = 4000;
  role.level = 6100;
  raw.EvoTowerScheduleConf[0].evoGachaStart = dayStart;
  raw.EvoTowerScheduleConf[0].evoGachaEnd = dayStart + 86400;
  const previous = {
    roleId: "813",
    passes: { "weird-tower-tasks": { at: morning, status: "claimable" } },
  };
  const result = await run({ mode: "collection" });
  assert.equal(count("collection_goodslist"), 0);
  assert.equal(count("collection_claimfreereward"), 0);
  assert.equal(result.results.collection.status, "skipped");
  assert.match(result.results.collection.note, /4001/);
  for (const mode of ["overview-sync", "events-sync", "rewards", "all"]) {
    const { view } = await run({ mode, previous });
    assert.match(view.locks.collection, /4001/);
    assert.match(view.locks["weird-tower-tasks"], /4001/);
    assert.equal(view.passes["weird-tower-tasks"], undefined);
    assert.equal(view.locks.peach, undefined);
    assert.equal(view.locks.tower, undefined);
    assert.equal(view.locks["camp-attack"], undefined);
  }
  for (const cmd of [
    "collection_goodslist",
    "collection_claimfreereward",
    "evotower_getinfo",
    "evotower_claimreward",
    "mergebox_getinfo",
  ])
    assert.equal(count(cmd), 0, cmd);
  role.levelId = 4001;
  role.level = 4000;
  const advanced = await run({ mode: "collection" });
  assert.equal(count("collection_claimfreereward"), 1);
  assert.match(advanced.view.locks.peach, /主公.*4001/);
});

test("长连接托管按执行时关卡判断，无需升级后重连或手动同步", async (t) => {
  const { service, role, count } = backend(t);
  role.levelId = 4000;
  await service.authorize({ ...credentials, startFree: true });
  service.configure(currentRole(service, credentials.id), {
    ...defaults(),
    enabled: true,
    tasks: ["collection"],
  });
  assert.match(service.status().roles[0].locks.collection, /4001/);
  role.levelId = 4001;
  service.tick();
  await idle(service);
  assert.equal(count("collection_claimfreereward"), 1);
  assert.equal(service.status().roles[0].locks.collection, undefined);
  service.tick();
  await idle(service);
  assert.equal(count("collection_claimfreereward"), 1);
});

test("整批未解锁共用一次检查，重启不重复，下一时段达标自动执行", async (t) => {
  const { service, role, count, advance, restart, calls } = addTowers(
    backend(t),
  );
  role.levelId = 50;
  await service.authorize({ ...credentials, startFree: true });
  const tasks = ["collection", "tower-rewards"];
  service.configure(currentRole(service, credentials.id), {
    ...defaults(),
    enabled: true,
    tasks,
  });
  calls.length = 0;
  service.tick();
  await idle(service);
  const {
    runs,
    roles: [row],
  } = service.status();
  assert.deepEqual(
    calls.map(({ cmd }) => cmd),
    ["role_getroleinfo"],
  );
  assert.equal(runs[0].status, "done");
  assert.equal(runs[0].results.collection.status, "skipped");
  assert.match(runs[0].results.collection.note, /4001/);
  assert.equal(runs[0].results["tower-rewards"].status, "skipped");
  assert.match(runs[0].results["tower-rewards"].note, /51/);
  assert.deepEqual(row.plan.tasks, tasks);
  assert.deepEqual(row.view.passes, {});
  assert.equal(row.upcoming["tower-rewards"], morning + 27 * 60000);
  assert.equal(
    row.upcoming.collection,
    Date.parse("2026-12-21T21:40:00+08:00"),
  );
  advance(15000);
  service.tick();
  await idle(service);
  assert.equal(count("role_getroleinfo"), 1);
  const next = restart();
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.length, 1);
  role.levelId = 51;
  advance(27 * 60000);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.length, 2);
  assert.equal(count("tower_claimreward"), 1);
  assert.equal(count("collection_goodslist"), 0);
});

test("同批按实时状态跳过尚未开放的玩法，继续处理其余项目", async (t) => {
  const { service, role, count } = backend(t);
  await service.authorize({ ...credentials, startFree: true });
  service.configure(currentRole(service, credentials.id), {
    ...defaults(),
    enabled: true,
    tasks: ["2", "collection"],
  });
  role.levelId = 4000;
  service.tick();
  await idle(service);
  const {
    runs,
    roles: [row],
  } = service.status();
  assert.equal(runs[0].results.collection.status, "skipped");
  assert.equal(runs[0].results["2"].status, "completed");
  assert.equal(count("system_mysharecallback"), 1);
  assert.equal(count("collection_goodslist"), 0);
  assert.equal(count("collection_claimfreereward"), 0);
  assert.match(row.locks.collection, /4001/);
  assert.equal(
    row.upcoming.collection,
    Date.parse("2026-12-21T21:40:00+08:00"),
  );
});

test("即使已授权消耗，未解锁也只检查角色，不预扣道具额度", async () => {
  const { role, run, calls } = fixture();
  role.levelId = 4;
  const result = await run({
    mode: "7",
    scheduled: true,
    slots: [{ id: "7", until: morning + 60000 }],
    plan: { ...defaults(), enabled: true, tasks: [], spend: ["box"] },
    reserve: () => assert.fail("不应预扣开箱额度"),
  });
  assert.match(result.results["7"].note, /本轮跳过/);
  assert.deepEqual(
    calls.map(({ cmd }) => cmd),
    ["role_getroleinfo"],
  );
});

test("同批其他任务失败不会重查已跳过的未解锁时段", async (t) => {
  const { service, session, role, advance, calls } = backend(t);
  role.levelId = 4000;
  await service.authorize({ ...credentials, startFree: true });
  service.configure(currentRole(service, credentials.id), {
    ...defaults(),
    enabled: true,
    tasks: ["2", "collection"],
  });
  const send = session.send;
  session.send = async (cmd, data) => {
    if (cmd === "system_mysharecallback") throw new Error("timeout");
    return send(cmd, data);
  };
  service.tick();
  await idle(service);
  const { runs } = service.status();
  assert.equal(runs[0].status, "failed");
  assert.equal(runs[0].results.collection.status, "skipped");
  const start = calls.length;
  advance(301000);
  service.tick();
  await idle(service);
  const latest = service.status().runs;
  assert.equal(latest.length, 2);
  assert.equal(latest[0].mode, "overview-sync");
  assert.equal(latest[0].reviewOf, latest[1].n);
  assert.equal(latest[0].results.collection, undefined);
  assert.deepEqual(
    calls.slice(start).map((c) => c.cmd),
    ["role_getroleinfo"],
  );
});

test("顺序开箱按一档库存批量提交，缺一次也不截成单开，已达标不再提交", async () => {
  const plan = { ...defaults(), tasks: [], spend: ["box-all"] };
  for (const [items, itemId, number] of [
    [
      { 2001: { quantity: 2 }, 2002: { count: 6 }, 2003: { quantity: 12 } },
      2002,
      6,
    ],
    [{ 2001: { quantity: 10 } }, 2001, 10],
    [{ 2001: { quantity: 21 }, 2002: { quantity: 3 } }, 2001, 10],
    [{ 2003: { quantity: 3 }, 2004: { quantity: 10 } }, 2003, 3],
    [{ 2004: { quantity: 9 }, 2005: { quantity: 20 } }, 2004, 9],
    [{ 2005: { quantity: 12 } }, 2005, 10],
  ]) {
    const f = fixture();
    f.daily.complete[7] = 2;
    f.role.items = items;
    const debits = [];
    const run = () =>
      f.run({
        plan,
        mode: "7",
        reserve: (...args) => {
          debits.push(args);
          return true;
        },
      });
    const { results } = await run();
    assert.equal(results[7].status, "completed");
    assert.match(results[7].note, new RegExp(`×${number}`));
    await run();
    assert.deepEqual(
      f.calls.filter((c) => c.cmd === "item_openbox").map((c) => c.data),
      [{ itemId, number }],
    );
    assert.deepEqual(debits, [[gameDay(morning), "box", number, number]]);
  }
  assert.equal(validPlan({ ...plan, spend: ["box", "box-all"] }), false);
});
test("一批开箱超时后即使换授权、换箱种、增加库存并重启，当日也不重发", async (t) => {
  const f = backend(t);
  const send = f.session.send;
  f.role.items = { 2001: { quantity: 3 } };
  f.session.send = async (cmd, args) => {
    if (cmd === "item_openbox") {
      f.calls.push({ cmd, data: args });
      throw new Error("timeout");
    }
    return send(cmd, args);
  };
  await f.service.authorize(credentials);
  const plan = { ...defaults(), tasks: [], enabled: true, spend: ["box"] };
  f.service.configure(currentRole(f.service, credentials.id), plan);
  f.service.enqueue(currentRole(f.service, credentials.id), "7");
  await idle(f.service);
  const next = f.restart();
  next.configure(currentRole(next, credentials.id), {
    ...plan,
    spend: ["box-all"],
  });
  f.role.items = { 2002: { quantity: 20 } };
  next.enqueue(currentRole(next, credentials.id), "7");
  await idle(next);
  assert.equal(f.count("item_openbox"), 1);
  assert.equal(next.status().runs[0].results[7].status, "skipped");
});
test("日常已达标但未核实库存扣减时保留异常", async () => {
  const f = fixture();
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    if (cmd === "item_openbox") f.role.items[2001].quantity = 100;
    return response;
  };
  const { results } = await f.run({
    mode: "7",
    plan: { ...defaults(), spend: ["box-all"] },
    reserve: () => true,
  });
  assert.equal(results[7].verifySpend, true);
  assert.equal(results[7].status, "deferred");
  assert.equal(f.count("item_openbox"), 1);
});
test("木箱授权不自动升级，顺序模式缺货、状态异常或回读不变时不跨档重试", async () => {
  const f = fixture();
  f.role.items = { 2002: { quantity: 1 }, 2005: { quantity: 3 } };
  const run = (key) =>
    f.run({
      mode: "7",
      plan: { ...defaults(), tasks: [], spend: [key] },
      reserve: () => true,
    });
  await run("box");
  assert.equal(f.count("item_openbox"), 0);
  f.role.items[2001] = { quantity: "0" };
  await run("box-all");
  assert.equal(f.count("item_openbox"), 0);
  delete f.role.items[2001];
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const result = await send(cmd, args);
    if (cmd === "item_openbox") f.daily.complete[7] = 0;
    return result;
  };
  const r = await run("box-all");
  assert.equal(r.results["7"].status, "deferred");
  assert.equal(f.count("item_openbox"), 1);
});

function bronzeCatalog(f) {
  f.raw.blackMarketOrder = Array.from({ length: 16 }, (_, i) => i + 1);
  f.raw.GoodsConf = {
    1: {
      id: 1,
      coin: 3,
      price: 400,
      costItemID: 0,
      limit: 1,
      merchandise: [{ type: 3, itemId: 2002, value: 2 }],
    },
  };
}
function marketFixture() {
  const f = fixture();
  f.role.diamond = 600;
  bronzeCatalog(f);
  f.shelf = {
    goodsList: [
      { goodsId: 1, buyCount: 0 },
      { goodsId: 2, buyCount: 0 },
    ],
  };
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const ret = await send(cmd, args);
    if (cmd === "store_goodslist") return f.shelf;
    if (cmd === "store_buy") {
      f.daily.complete[12] = 1;
      f.role.diamond -= Math.round(400 * (f.shelf.goodsList[1]?.discount ?? 1));
    }
    return ret;
  };
  f.shop = () =>
    f.run({
      mode: "12",
      plan: { ...defaults(), tasks: [], spend: ["market"] },
      reserve: () => true,
    });
  return f;
}
test("黑市首格只购买商品 1 的青铜宝箱两枚装，不刷新、不按商品编号排序、不走采购清单", async () => {
  const f = marketFixture();
  await f.shop();
  await f.shop();
  assert.deepEqual(
    f.calls.filter((c) => c.cmd.startsWith("store_")),
    [
      { cmd: "store_goodslist", data: { storeId: 1 } },
      { cmd: "store_buy", data: { goodsId: 1 } },
    ],
  );
  assert.equal(f.daily.complete[12], -1);
  for (const patch of [
    { goodsList: [] },
    { goodsList: [{ goodsId: 3, id: 2 }] },
    { goodsList: [{ goodsId: 3, storeId: 2 }] },
    {
      goodsList: [
        { goodsId: 3, position: 1 },
        { goodsId: 2, position: 1 },
      ],
    },
    { goodsList: [{ goodsId: 3, buyCount: 1 }, { goodsId: 2 }] },
    { goodsList: { 3: { id: 3 }, 2: { id: 2 } } },
    { storeId: 2 },
    { goodsList: [{ goodsId: 3, price: 500 }] },
  ]) {
    const g = marketFixture();
    Object.assign(g.shelf, patch);
    await g.shop();
    assert.equal(g.count("store_buy"), 0);
  }
  const low = marketFixture();
  low.role.diamond = 1;
  await low.shop();
  assert.equal(low.count("store_buy"), 0);
  const normal = marketFixture();
  await normal.run({
    mode: "rewards",
    plan: { ...defaults(), spend: ["market", "box-all"] },
    reserve: () => true,
  });
  assert.equal(normal.count("store_buy") + normal.count("item_openbox"), 0);
});
test("黑市购买响应丢失，跨重启不重复花费也不改买第二件", async (t) => {
  const f = backend(t);
  const s = f.service;
  f.role.diamond = 1000;
  bronzeCatalog(f);
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const reply = await send(cmd, args);
    if (cmd === "store_goodslist")
      return { goodsList: [{ goodsId: 1, buyCount: 0 }, { goodsId: 2 }] };
    if (cmd === "store_buy") throw new Error("timeout");
    return reply;
  };
  await s.authorize(credentials);
  s.configure(currentRole(s, credentials.id), {
    ...defaults(),
    tasks: [],
    enabled: true,
    spend: ["market"],
  });
  s.tick();
  await idle(s);
  assert.equal(f.count("store_buy"), 1);
  const next = f.restart();
  next.enqueue(currentRole(next, credentials.id), "12");
  await idle(next);
  assert.equal(f.count("store_buy"), 1);
});

test("到期日常尚未解锁也会核对已达标的活跃奖励", async () => {
  const f = fixture();
  f.role.levelId = 35;
  const result = await f.run({
    scheduled: true,
    slots: [{ id: "14", until: morning + 60000 }],
  });
  assert.equal(result.results["14"].status, "skipped");
  assert.equal(f.count("bottlehelper_claim"), 0);
  assert.equal(f.count("task_claimdailyreward"), 1);
  assert.equal(f.daily.complete[1], -1);
});
test("盐罐与扭蛋返回 200020 时回读确认，未确认的收获不计作成功", async () => {
  const f = fixture();
  f.role.bottleHelpers = {
    helperStopTime: morning / 1000 + 600,
    bottleHelper: { 0: { obtainCnt: 1 } },
  };
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    if (cmd === "gacha_drawreward")
      f.role.statisticsTime["gacha:free"] = f.daily.dailyTime + 1;
    if (["bottlehelper_claim", "gacha_drawreward"].includes(cmd))
      throw Object.assign(new Error("game"), { gameCode: 200020 });
    return response;
  };
  const salt = await f.run({ mode: "14" });
  assert.equal(salt.results["14"].status, "deferred");
  assert.match(salt.results["14"].note, /200020/);
  f.raw.GachaConstant = { gachaFreeNum: 1, gachaFreeDay: [2, 4, 6] };
  f.daily.dailyTime += 86400;
  const tue = { mode: "gacha", now: () => morning + 86400000 };
  await f.run(tue);
  assert.equal(f.count("gacha_drawreward"), 0);
  f.role.statistics["gacha:free"] = 0;
  assert.equal((await f.run(tue)).results.gacha.status, "completed");
  await f.run(tue);
  assert.equal(f.count("gacha_drawreward"), 1);
});

test("普通塔低余额先刷新塔信息，再以同角色回读鱼干为准，零库存不试打", async () => {
  for (const [initial, restored] of [
    [0, 0],
    [0, 2],
    [1, 4],
  ]) {
    const f = addTowers(fixture());
    f.role.tower = { id: 1, energy: initial, reward: {} };
    const send = f.session.send;
    f.session.send = async (cmd, args) => {
      const reply = await send(cmd, args);
      if (cmd === "tower_getinfo") {
        f.role.tower.energy = restored;
        return { tower: { id: 1, energy: 10 } };
      }
      return reply;
    };
    const plan = { ...defaults(), tasks: ["tower", "tower-rewards"] };
    await f.run({ plan, mode: "rewards", hosted: true });
    assert.equal(f.count("tower_getinfo"), 0);
    const { results } = await f.run({ plan, mode: "tower", hosted: true });
    assert.equal(f.count("tower_getinfo"), 1);
    assert.equal(f.count("fight_starttower"), restored);
    assert.equal(f.count("tower_buyenergy"), 0);
    assert.equal(results.tower.status, restored ? "completed" : "skipped");
  }
});

test("同时补做时先加钟、留出挂机冷却并收取，再开始长时间爬塔", async () => {
  const f = addTowers(fixture());
  let now = morning;
  f.role.tower = { id: 1, energy: 1, reward: {} };
  f.role.hangUp = {
    checkTime: now / 1000,
    lastTime: now / 1000 - 600,
    helpFriend: [],
  };
  let helped = 0;
  let received = 0;
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const reply = await send(cmd, args);
    if (cmd === "system_mysharecallback" && args.type === 2) {
      helped = now;
      const slots = f.role.hangUp.helpFriend;
      slots.push({ slot: slots.length, helpTime: 3600 });
    }
    if (cmd === "system_claimhangupreward") {
      received = now;
      f.role.hangUp.lastTime = Math.floor(now / 1000);
    }
    return reply;
  };
  const tasks = ["hangup-income", "hangup-help", "tower"];
  const outcome = await f.run({
    plan: { ...defaults(), tasks },
    scheduled: true,
    slots: tasks.map((id) => ({ id, until: morning + 60000 })),
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  });
  assert.equal(outcome.results["hangup-income"].status, "completed");
  const commands = f.calls.map((c) => c.cmd);
  assert.ok(
    commands.indexOf("system_claimhangupreward") <
      commands.indexOf("fight_starttower"),
  );
  assert.ok(helped > 0 && received - helped >= 5000);
  assert.equal(f.count("system_claimhangupreward"), 1);
  assert.equal(f.count("fight_starttower"), 1);
});

test("实服黑市商品表须确认配置首件，按浮点折扣核算，只买青铜箱两枚装", async () => {
  const f = marketFixture();
  const ids = f.raw.blackMarketOrder;
  f.shelf.goodsList = Object.fromEntries(
    ids.map((id) => [id, { buy_quantity: 0, discount: 1 }]),
  );
  const first = f.shelf.goodsList[1];
  const buy = () =>
    f.run({
      mode: "12",
      plan: { ...defaults(), tasks: [], spend: ["market-first"] },
      reserve: (_, key, n, max) => {
        assert.deepEqual([key, n, max], ["market", 1, 1]);
        return true;
      },
    });
  for (const changes of [
    { buy_quantity: 1 },
    { buy_quantity: null },
    { buy_quantity: 0, discount: 0 },
    { discount: 1.1 },
    { discount: 0.641 },
    { discount: "0.6" },
  ]) {
    Object.assign(first, changes);
    await buy();
    assert.equal(f.count("store_buy"), 0);
  }
  first.discount = 0.6000000238418579;
  f.role.diamond = 239;
  await buy();
  assert.equal(f.count("store_buy"), 0);
  f.role.diamond = 500;
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    if (cmd === "store_buy") {
      first.buy_quantity++;
    }
    return response;
  };
  const result = await f.shop();
  assert.equal(result.results["12"].status, "completed");
  await buy();
  assert.match(result.results["12"].note, /240 金砖/);
  assert.deepEqual(
    f.calls.filter((c) => c.cmd === "store_buy").map((c) => c.data),
    [{ goodsId: 1 }],
  );
  assert.equal(f.count("store_purchase"), 0);
  assert.equal(
    validPlan({ ...defaults(), spend: ["market", "market-first"] }),
    false,
  );
});

test("400122 安全回读箱种库存和进度，保留额度且不切换下一档", async () => {
  const f = fixture();
  f.role.items = { 2002: { quantity: 4 }, 2003: { quantity: 5 } };
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    if (cmd === "item_openbox") {
      f.calls.push({ cmd, data: args });
      throw Object.assign(new Error("private"), { gameCode: 400122 });
    }
    return send(cmd, args);
  };
  const result = await f.run({
    plan: { ...defaults(), tasks: [], spend: ["box-all"] },
    mode: "7",
    reserve: () => true,
  });
  assert.equal(result.results["7"].status, "blocked");
  assert.equal(f.count("item_openbox"), 1);
  assert.match(result.results["7"].note, /青铜宝箱.*400122.*库存.*未变/);
  assert.doesNotMatch(result.results["7"].note, /private/);
});

test("普通塔长轮次逐场间隔至少五秒，十场后额外休息，截止不再开战", async () => {
  const f = addTowers(fixture());
  f.role.tower = { id: 1, reward: {}, energy: 12 };
  let now = morning;
  const times = [];
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    if (cmd !== "fight_starttower") return send(cmd, args);
    times.push(now);
    f.role.tower.energy--;
    return { battleData: { result: { sponsor: { ext: { curHP: 0 } } } } };
  };
  const outcome = await f.run({
    plan: { ...defaults(), tasks: ["tower"] },
    scheduled: true,
    random: () => 0,
    slots: [{ id: "tower", until: morning + 61000 }],
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  });
  assert.equal(times.length, 11);
  assert.ok(times.slice(1).every((time, i) => time - times[i] >= 5000));
  assert.ok(times[10] - times[9] >= 10000);
  assert.equal(outcome.results.tower.status, "deferred");
  assert.equal(f.role.tower.energy, 1);
});

test("已领只认对应礼包的领取命令，列表或其他命令返回相同码仍需核对", async () => {
  for (const [mode, command, code, status] of [
    ["gift", "discount_claimreward", 1000020, "checked"],
    ["collection", "collection_claimfreereward", 12000116, "checked"],
    ["collection", "collection_goodslist", 12000116, "deferred"],
    ["collection", "collection_claimfreereward", 1000020, "deferred"],
    ["mail", "mail_claimallattachment", 900030, "skipped"],
    ["mail", "mail_claimallattachment", 1000020, "deferred"],
  ]) {
    const f = fixture();
    const send = f.session.send;
    f.session.send = async (cmd, args) => {
      if (cmd === command)
        throw Object.assign(new Error("private"), { gameCode: code });
      return send(cmd, args);
    };
    const result = await f.run({ mode });
    const item = result.results[mode];
    assert.equal(item.status, status);
    assert.equal(item.code, code);
    assert.doesNotMatch(item.note, /private/);
    if (status === "deferred") assert.doesNotMatch(item.note, /已领/);
    if (command === "collection_goodslist")
      assert.equal(f.count("collection_claimfreereward"), 0);
    assert.ok(f.count("role_getroleinfo") >= 2);
  }
});
test("邮件正常返回即结束核对，空奖励或缺少明细不再报警", async () => {
  for (const [receipt, status] of [
    [{}, "checked"],
    [{ reward: [] }, "checked"],
    [{ reward: [{ itemId: 2001, value: 1 }] }, "completed"],
  ]) {
    const f = fixture();
    const send = f.session.send;
    f.session.send = async (cmd, args) =>
      cmd === "mail_claimallattachment" ? receipt : send(cmd, args);
    const item = (await f.run({ mode: "mail" })).results.mail;
    assert.equal(item.status, status);
    if (status === "checked") assert.doesNotMatch(item.note, /核对|到账|已领/);
  }
});
test("开箱拒绝后库存变化仍要核对，保留额度且不换箱", async () => {
  const f = fixture();
  const send = f.session.send;
  let reserved = 0;
  f.session.send = async (cmd, args) => {
    if (cmd === "item_openbox") {
      f.role.items[2001].quantity--;
      throw Object.assign(new Error("game"), { gameCode: 400122 });
    }
    return send(cmd, args);
  };
  const outcome = await f.run({
    mode: "7",
    plan: { ...defaults(), spend: ["box-all"] },
    reserve: () => ++reserved === 1,
  });
  assert.equal(outcome.results[7].status, "deferred");
  assert.match(outcome.results[7].note, /库存或计数变化/);
  assert.equal(reserved, 1);
});
test("黑市商品表不完整时未购买，不预扣", async () => {
  const f = marketFixture();
  f.shelf.goodsList = { 1: { buy_quantity: 0, discount: 1 } };
  const outcome = await f.run({
    mode: "12",
    plan: { ...defaults(), spend: ["market"] },
    reserve: () => assert.fail("不应预扣"),
  });
  assert.equal(outcome.results[12].status, "blocked");
  assert.match(outcome.results[12].note, /未购买/);
  assert.equal(f.count("store_buy"), 0);
});

test("签到预检缺失时跳过，实际发出签到后无新记录仍需确认", async () => {
  const f = fixture();
  delete f.role.legionId;
  let result = await f.run({ mode: "club" });
  assert.equal(result.results.club.status, "skipped");
  assert.equal(f.count("legion_signin"), 0);
  f.role.legionId = 123;
  result = await f.run({ mode: "club" });
  assert.equal(result.results.club.status, "deferred");
  assert.equal(f.count("legion_signin"), 1);
});

test("历史 market-first 同样只买青铜箱，实扣金额不符不计成功", async () => {
  const f = marketFixture();
  f.shelf.goodsList = Object.fromEntries(
    f.raw.blackMarketOrder.map((id) => [
      id,
      { buy_quantity: 0, discount: 0.5 },
    ]),
  );
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    if (cmd === "store_buy") f.role.diamond++;
    return response;
  };
  const { results } = await f.run({
    mode: "12",
    plan: { ...defaults(), spend: ["market-first"] },
    reserve: () => true,
  });
  assert.equal(results[12].status, "deferred");
  assert.equal(results[12].verifySpend, true);
  assert.equal(f.count("store_buy"), 1);
});

test("托管梦境只在授权和解锁后选将，跨周保留阵容，概览与领奖只读梦境", async () => {
  const { raw, session, run, role, count } = fixture();
  Object.assign(raw.ConstantConf, { dreamTime: 172800, dreamUnlock: [3, 7] });
  role.dungeon = { beginTime: 0 };
  role.heroes = Object.fromEntries(
    [101, 102, 103, 104, 105, 106].map((heroId) => [
      heroId,
      { heroId, level: heroId },
    ]),
  );
  const plan = {
    ...defaults(true),
    enabled: true,
    tasks: ["dream-team", "points"],
  };
  const send = session.send;
  session.send = async (cmd, data) => {
    if (cmd === "dungeon_selecthero") {
      assert.deepEqual(data.battleTeam, {
        0: 106,
        1: 105,
        2: 104,
        3: 103,
        4: 102,
      });
      role.dungeon = {
        beginTime: dayStart - 86400,
        id: 21,
        battleTeam: Object.fromEntries(
          Object.entries(data.battleTeam).map(([slot, heroId]) => [
            slot,
            { heroId, hp: 5 },
          ]),
        ),
      };
    }
    const result = await send(cmd, data);
    return cmd === "fight_startdungeon" ? { isWin: false } : result;
  };
  for (const mode of ["sync", "weekly-sync", "overview-sync", "rewards"]) {
    const { view } = await run({ plan, mode, hosted: true });
    assert.equal(view.dream, "");
    assert.equal(view.dreamTeam, undefined);
  }
  const scheduled = {
    scheduled: true,
    plan,
    slots: [{ id: "dream-team", until: morning + 100000 }],
  };
  await run({ ...scheduled, plan: { ...plan, tasks: ["points"] } });
  role.levelId = 1000;
  await run(scheduled);
  assert.equal(count("dungeon_selecthero"), 0);
  assert.equal(count("fight_startdungeon"), 0);
  role.levelId = 1001;
  const { view } = await run(scheduled);
  assert.equal(view.dream, "本期已选将");
  assert.deepEqual(view.dreamTeam, {
    beginTime: dayStart - 86400,
    ids: [106, 105, 104, 103, 102],
    floor: 21,
  });
  const overview = await run({ plan, hosted: true, mode: "overview-sync" });
  assert.equal(overview.view.dreamTeam.reviewedAt, overview.view.updated);
  assert.equal(count("fight_startdungeon"), 1);
  role.heroes[101].level = 8000;
  await run({ plan, hosted: true, mode: "dream-team" });
  assert.equal(count("dungeon_selecthero"), 1);
  assert.equal(count("fight_startdungeon"), 2);
  Object.assign(role.dungeon, { id: -1, maxId: 200 });
  const cleared = await run({ plan, hosted: true, mode: "dream-team" });
  assert.equal(cleared.view.dreamTeam.cleared, true);
  assert.equal(count("fight_startdungeon"), 2);
  assert.equal(count("dungeon_buymerchant"), 0);
});

function setupBottles(stop) {
  const f = fixture();
  f.raw.ConstantConf.bottlehelper_worktime = 8;
  f.role.bottleHelpers = {
    helperStopTime: stop,
    bottleHelper: { 1: { obtainCnt: 1 } },
  };
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    if (cmd === "bottlehelper_start")
      f.role.bottleHelpers.helperStopTime = morning / 1000 + 28800;
    if (cmd === "bottlehelper_claim") {
      f.daily.complete[14] = 1;
      return { reward: [{ value: 1 }] };
    }
    return response;
  };
  return f;
}

test("盐罐启动后空仓不请求收取，日常仍待完成，下一轮刷新有库存再收", async () => {
  const f = setupBottles(0);
  const params = { mode: "14", hosted: true };
  f.role.bottleHelpers.bottleHelper = {
    0: { obtainCnt: 0 },
    1: { obtainCnt: 0 },
  };
  const first = await f.run(params);
  assert.equal(f.count("bottlehelper_claim"), 0);
  assert.equal(f.count("bottlehelper_getinfo"), 1);
  assert.equal(first.results["14"].status, "checked");
  assert.match(first.results["14"].note, /已启动.*空仓/);
  assert.equal(first.view.states.find((s) => s.condition === 14).remaining, 1);
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    if (cmd === "bottlehelper_getinfo") {
      assert.deepEqual(args, {});
      f.role.bottleHelpers.bottleHelper[2] = { obtainCnt: 1 };
    }
    return send(cmd, args);
  };
  const second = await f.run(params);
  assert.equal(second.results["14"].status, "completed");
  assert.equal(f.count("bottlehelper_start"), 1);
  assert.equal(f.count("bottlehelper_getinfo"), 2);
  assert.equal(f.count("bottlehelper_claim"), 1);
});

test("只开日常盐罐也会启动已停机的机器人，先回读再收取，已有进度和运行中不重启", async () => {
  for (const stop of [0, morning / 1000, morning / 1000 + 60]) {
    const f = setupBottles(stop);
    const result = await f.run({ mode: "14", hosted: true });
    assert.equal(result.results["14"].status, "completed");
    const start = stop <= morning / 1000;
    assert.equal(f.count("bottlehelper_start"), Number(start));
    if (start) {
      const index = f.calls.findIndex((t) => t.cmd === "bottlehelper_start");
      assert.deepEqual(f.calls[index].data, { bottleType: -1 });
      assert.equal(f.calls[index + 1].cmd, "role_getroleinfo");
      assert.equal(f.calls[index + 2].cmd, "bottlehelper_claim");
    }
    f.role.bottleHelpers.helperStopTime = 0;
    await f.run({ mode: "14", hosted: true });
    assert.equal(f.count("bottlehelper_start"), Number(start));
    assert.equal(f.count("bottlehelper_claim"), 1);
  }
});
test("日常盐罐在未解锁、未开启、仅同步或启动未确认时不收，双开只执行一轮", async () => {
  const f = setupBottles(0);
  await f.run({ mode: "sync", hosted: true });
  await f.run({
    mode: "all",
    hosted: true,
    plan: { ...defaults(), tasks: ["2"] },
  });
  f.role.levelId = 50;
  await f.run({ mode: "14", hosted: true });
  assert.equal(f.count("bottlehelper_start"), 0);
  assert.equal(f.count("bottlehelper_claim"), 0);
  f.role.levelId = 51;
  const plan = { ...defaults(true), tasks: ["14", "bottle-auto", "points"] };
  await f.run({
    plan,
    scheduled: true,
    slots: plan.tasks.map((id) => ({ id, until: morning + 60000 })),
  });
  assert.equal(f.count("bottlehelper_start"), 1);
  assert.equal(f.count("bottlehelper_claim"), 1);
  assert.equal(f.daily.complete[14], -1);
  const g = fixture();
  g.raw.ConstantConf.bottlehelper_worktime = 8;
  g.role.bottleHelpers = { helperStopTime: 0 };
  const result = await g.run({ mode: "14", hosted: true });
  assert.equal(result.results["14"].status, "deferred");
  assert.equal(g.count("bottlehelper_start"), 1);
  assert.equal(g.count("bottlehelper_claim"), 0);
});

test("两项 BOSS 只展示已确认的场数，俱乐部手动挑战可同步，跨日计数归零", async () => {
  const f = fixture();
  const key = "legion:boss";
  const plan = { ...defaults(true), tasks: ["daily-boss", "club-boss"] };
  f.role.legionId = 123;
  f.raw.ConstantConf.LegionBossEndTime = 84600;
  f.raw.LegionBossCostConf = { 2: { fightId: 2, fightCost: 0 } };
  f.raw.BossLoopConfig = { 1: { id: 1, monsters: [9905] } };
  f.role.statistics[key] = 1;
  f.role.statisticsTime[key] = dayStart + 100;
  const options = { plan, hosted: true, reserve: () => true };
  assert.equal((await f.run({ ...options, mode: "sync" })).view.clubBoss, 1);
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const data = await send(cmd, args);
    if (cmd === "fight_startboss" && f.count(cmd) === 1)
      return { isWin: false };
    if (cmd === "fight_startlegionboss") f.role.statistics[key]++;
    return data;
  };
  const result = await f.run(options);
  assert.equal(result.results["daily-boss"].status, "deferred");
  assert.equal(result.results["daily-boss"].battles, 1);
  assert.equal(result.results["club-boss"].battles, 2);
  assert.equal(result.view.clubBoss, 2);
  f.role.statisticsTime[key] = dayStart - 1;
  assert.equal((await f.run({ ...options, mode: "sync" })).view.clubBoss, 0);
  f.role.legionId = 0;
  assert.equal((await f.run({ ...options, mode: "sync" })).view.clubBoss, null);
});

async function bossRecheck(t, task) {
  const f = backend(t);
  f.role.legionId = 123;
  f.raw.ConstantConf.LegionBossEndTime = 84600;
  f.raw.LegionBossCostConf = {
    1: { fightId: 1, fightCost: 0 },
    2: { fightId: 2, fightCost: 0 },
  };
  f.raw.BossLoopConfig = { 1: { id: 1, monsters: [9905] } };
  await f.service.authorize(credentials);
  f.service.configure(currentRole(f.service, credentials.id), {
    ...defaults(true),
    tasks: [task],
  });
  return {
    ...f,
    async run() {
      const s = f.restart();
      s.enqueue(currentRole(s, credentials.id), task);
      await idle(s);
      return s.status().runs[0].results[task];
    },
    used(n) {
      f.role.statistics["legion:boss"] = n;
      f.role.statisticsTime["legion:boss"] = dayStart + 100;
    },
  };
}

test("咸王补查与重启共用每日三场上限，首轮丢失的回执不计作已确认", async (t) => {
  const f = await bossRecheck(t, "daily-boss");
  assert.equal((await f.run()).status, "deferred");
  const send = f.session.send;
  f.session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    return cmd === "fight_startboss" ? { isWin: false } : response;
  };
  assert.equal((await f.run()).battles, 2);
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.count("fight_startboss"), 3);
});

test("俱乐部首领补查不重发未确认的免费场次，游戏确认后才允许下一场", async (t) => {
  const f = await bossRecheck(t, "club-boss");
  assert.equal((await f.run()).status, "deferred");
  assert.equal((await f.run()).status, "deferred");
  assert.equal(f.count("fight_startlegionboss"), 1);
  f.used(1);
  assert.equal((await f.run()).status, "deferred");
  assert.equal(f.count("fight_startlegionboss"), 2);
  f.used(2);
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.count("fight_startlegionboss"), 2);
});

test("首场在游戏内手动挑战，助手第二场回执不明时重启不会重复挑战", async (t) => {
  const f = await bossRecheck(t, "club-boss");
  f.used(1);
  for (let i = 0; i < 3; i++) assert.equal((await f.run()).status, "deferred");
  assert.equal(f.count("fight_startlegionboss"), 1);
});

test("旧版俱乐部首领单次预扣可能对应第二场，升级当日不再发起挑战", async (t) => {
  const f = await bossRecheck(t, "club-boss");
  f.used(1);
  const db = new DatabaseSync(f.path);
  try {
    db.prepare("INSERT INTO spend VALUES(?,?,'club-boss',1)").run(
      String(f.role.roleId),
      gameDay(morning),
    );
  } finally {
    db.close();
  }
  assert.equal((await f.run()).status, "deferred");
  assert.equal(f.count("fight_startlegionboss"), 0);
});

test("机器人刚启动时收取被拒会保留日常缺口，下一轮不重启，回读收获后才达标", async () => {
  const f = setupBottles(0);
  const send = f.session.send;
  let rejected = false;
  f.session.send = async (cmd, args) => {
    if (!rejected && cmd === "bottlehelper_claim") {
      rejected = true;
      throw Object.assign(new Error("private"), { gameCode: 2000150 });
    }
    return send(cmd, args);
  };
  const params = { mode: "14", hosted: true };
  const first = await f.run(params);
  assert.equal(first.results["14"].status, "checked");
  assert.match(first.results["14"].note, /已启动.*2000150/);
  assert.equal(first.view.states.find((s) => s.condition === 14).remaining, 1);
  const second = await f.run(params);
  assert.equal(second.results["14"].status, "completed");
  assert.equal(f.count("bottlehelper_start"), 1);
  assert.equal(f.count("bottlehelper_stop"), 0);
});

test("21:40 只补缺失的免费礼包，重启后仍识别已确认回执和新解锁的珍宝阁", async (t) => {
  const f = backend(t);
  const { service, raw, session, role, count, advance } = f;
  role.levelId = 4000;
  raw.CardConf = { 1: { cardSpend: 0 } };
  const send = session.send;
  session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    if (cmd === "discount_claimreward" || cmd === "collection_claimfreereward")
      return { reward: [{}] };
    if (cmd === "card_claimreward")
      role.cardTime = { 1: { lastClaimTime: dayStart + 1 } };
    return response;
  };
  await service.authorize({ ...credentials, startFree: true });
  service.configure(currentRole(service, credentials.id), {
    ...defaults(true),
    enabled: true,
    tasks: ["gift", "cards", "collection"],
  });
  service.tick();
  await idle(service);
  assert.equal(count("discount_claimreward"), 1);
  assert.equal(count("card_claimreward"), 1);
  assert.equal(count("collection_claimfreereward"), 0);
  role.levelId = 4001;
  const next = f.restart();
  advance((13 * 60 + 25) * 60000);
  next.tick();
  await idle(next);
  assert.equal(count("discount_claimreward"), 1);
  assert.equal(count("card_claimreward"), 1);
  assert.equal(count("collection_claimfreereward"), 1);
  assert.match(next.status().runs[0].results.gift.note, /未重复/);
  advance(86400000);
  f.daily.dailyTime += 86400;
  next.tick();
  await idle(next);
  assert.equal(count("discount_claimreward"), 2);
  assert.equal(count("collection_claimfreereward"), 2);
});

test("盐杯按角色保存选项，活动同步与补领只读，后台只提交当场未选免费对阵", async (t) => {
  const f = backend(t);
  const { service, raw, session, count } = f;
  const start = dayStart;
  const end = dayStart + 9 * 3600;
  raw.FootballMatchScheduleConf = {
    901: {
      id: 901,
      actId: 11,
      betStart: start,
      betEnd: end,
      matchStart: end + 60,
    },
  };
  raw.ActFestivalConf = {
    11: { id: 11, actType: 32, itemId: 0, price: 0, start, end },
  };
  raw.FootballMatchConstantConf = {
    footballMatchStart: start,
    footballMatchEnd: end,
    betReward: [{ value: 300 }],
    betParticipationReward: [{ value: 100 }],
  };
  const bets = { a: { pick: 0 }, b: { pick: 2 } };
  const send = session.send;
  session.send = async (cmd, args) => {
    const reply = await send(cmd, args);
    if (cmd === "saltcup26_getbetinfo")
      return {
        roleData: { roleId: 813, betRecord: { 901: structuredClone(bets) } },
      };
    if (cmd === "saltcup26_placebet") {
      assert.deepEqual(args, { matchId: "a", pick: 3 });
      bets.a.pick = args.pick;
    }
    return reply;
  };
  await service.authorize({ ...credentials, startFree: true });
  const plan = {
    ...defaults(true),
    enabled: true,
    tasks: ["salt-cup", "camp"],
    cupPick: 3,
  };
  assert.throws(
    () =>
      service.configure(currentRole(service, credentials.id), {
        ...plan,
        cupPick: undefined,
      }),
    /无效/,
  );
  service.configure(currentRole(service, credentials.id), plan);
  const next = f.restart();
  assert.equal(next.status().roles[0].plan.cupPick, 3);
  for (const mode of ["events-sync", "overview-sync", "events", "rewards"]) {
    next.enqueue(currentRole(next, credentials.id), mode);
    await idle(next);
  }
  assert.equal(count("saltcup26_placebet"), 0);
  next.tick();
  await idle(next);
  assert.equal(count("saltcup26_placebet"), 1);
  assert.equal(next.status().runs[0].results["salt-cup"].status, "completed");
  f.advance(30 * 60000);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs[0].results["salt-cup"].status, "checked");
  assert.equal(count("saltcup26_placebet"), 1);
});

test("深海灯神同一周重启和跨天不重发未确认场次，周一重新核对资格", async (t) => {
  const f = backend(t);
  const { service, raw, role, session, count, daily } = f;
  raw.genieConf = { 5: { id: 5, maxLevel: 10 } };
  raw.ConstantConf.PearlGenieWeekLimit = 10;
  Object.assign(role, {
    season: 7,
    genie: { 5: 1 },
    genieBattleTeam: { 5: { 0: 101 } },
    heroes: { 101: { level: 1 } },
    statistics: { "pearl:genie:battle": 9 },
    statisticsTime: { "pearl:genie:battle": dayStart + 1 },
  });
  const send = session.send;
  session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    if (cmd === "fight_startgenie")
      return { battleData: { result: { isWin: false } } };
    return response;
  };
  await service.authorize({ ...credentials, startFree: true });
  service.configure(currentRole(service, credentials.id), {
    ...defaults(true),
    enabled: true,
    tasks: ["deep-auto", "weekly-points"],
  });
  service.enqueue(currentRole(service, credentials.id), "weekly");
  await idle(service);
  assert.equal(count("fight_startgenie"), 0);
  f.advance(3 * 3600000);
  service.tick();
  await idle(service);
  assert.equal(count("fight_startgenie"), 1);
  const next = f.restart();
  const advance = (days) => {
    f.advance(86400000 * days);
    daily.dailyTime += 86400 * days;
  };
  advance(1);
  next.tick();
  await idle(next);
  assert.equal(count("fight_startgenie"), 1);
  assert.equal(next.status().runs[0].results["deep-auto"].status, "deferred");
  advance(6);
  daily.weekTime += 7 * 86400;
  role.statisticsTime["pearl:genie:battle"] = daily.dailyTime + 1;
  next.tick();
  await idle(next);
  assert.equal(count("fight_startgenie"), 2);
});

test("旧计划、旧操作和缺少版本的请求都不能恢复消费授权，撤销再绑定也不复用版本", async (t) => {
  const { service: s, count, restart } = backend(t);
  const { id } = credentials;
  await s.authorize(credentials);
  const first = currentRole(s, id);
  const plan = { ...defaults(), tasks: ["2"], spend: ["box"] };
  s.configure(first, plan);
  const old = currentRole(s, id);
  s.batchPlan(old, { boxes: "off" });
  const free = currentRole(s, id);
  assert.notEqual(old.revision, free.revision);
  for (const invalid of [old, first, { id }, { ...free, gameId: "814" }]) {
    assert.throws(
      () => s.configure(invalid, { ...plan, tasks: ["2", "3"] }),
      /重新核对/,
    );
    assert.throws(() => s.batchPlan(invalid, { boxes: "box" }), /重新核对/);
    assert.throws(() => s.presence(invalid, true), /重新核对/);
    assert.throws(() => s.revoke(invalid), /重新核对/);
    assert.throws(() => s.enqueue(invalid, "all"), /重新核对/);
  }
  assert.deepEqual(s.status().roles[0].plan.spend, []);
  s.batchPlan(free, { boxes: "box" });
  assert.throws(() => s.enqueue(free, "all"), /重新核对/);
  assert.equal(s.status().runs.length, 0);
  const confirmed = currentRole(s, id);
  const next = restart();
  assert.deepEqual(currentRole(next, id), confirmed);
  next.revoke(confirmed);
  await next.authorize(credentials);
  assert.throws(() => next.enqueue(confirmed, "all"), /重新核对/);
  assert.equal(count("item_openbox"), 0);
});

test("托管批次在一个事务接收，拒绝项与已排队项在重启后均可核对", async (t) => {
  const { service: s, restart } = managedGame(t);
  await s.authorize(credentials);
  await s.authorize({ ...credentials, id: "two", token: "second-test-token" });
  const [a, b] = s.status().roles;
  s.batchPlan(b, { boxes: "box" });
  assert.throws(() => s.enqueueBatch({ roles: [a, a], mode: "sync" }), /重复/);
  assert.equal(s.status().runs.length, 0);
  const result = s.enqueueBatch({
    roles: [a, b, { id: "removed" }],
    mode: "sync",
  });
  assert.deepEqual(
    result.results.map((x) => x.ok),
    [true, false, false],
  );
  assert.match(result.results[1].error, /重新核对/);
  assert.throws(() => s.hold(a.id, "tab-a"), /排队/);
  await idle(s);
  const after = restart().status();
  assert.equal(after.runs.length, 1);
  assert.equal(after.runs[0].id, a.id);
  assert.equal(after.runs[0].batchId, result.batchId);
  assert.equal(after.runs[0].n, result.results[0].n);
  assert.deepEqual(after.batches[0].results, result.results);
});

test("只有原页面能交还，过期续租不夺回连接，回执未明时跨重启保持只读，允许提前同步", async (t) => {
  const { service: s, count, restart } = backend(t);
  const { id } = credentials;
  await s.authorize(credentials);
  s.configure(currentRole(s, id), managedPlan);
  s.hold(id, "tab-a");
  assert.throws(() => s.hold(id, "tab-b"), /其他页面/);
  assert.throws(() => s.release(id, "tab-b"), /其他页面/);
  assert.equal(s.status().roles[0].held, true);
  s.hold(id, "tab-a", true);
  assert.equal(s.release(id, "tab-a", true).synced, true);
  await idle(s);
  assert.throws(() => s.hold(id, "tab-a", true), /已结束/);
  const next = restart();
  next.tick();
  await idle(next);
  assert.equal(next.status().roles[0].needsSync, true);
  assert.equal(next.status().runs[0].mode, "overview-sync");
  assert.throws(() => next.enqueue(currentRole(next, id), "all"), /请先同步/);
  assert.equal(count("system_mysharecallback"), 0);
  next.enqueue(currentRole(next, id), "overview-sync");
  await idle(next);
  assert.equal(next.status().roles[0].needsSync, false);
  next.tick();
  await idle(next);
  assert.equal(count("system_mysharecallback"), 1);
});
test("接管页意外关闭，重启后到期先只读回查，再按原计划执行一次", async (t) => {
  const { service: s, restart, count, advance } = backend(t);
  const { id } = credentials;
  await s.authorize(credentials);
  s.configure(currentRole(s, id), managedPlan);
  s.hold(id, "closed-tab");
  advance(90000);
  const next = restart();
  const role = next.status().roles[0];
  assert.equal(role.held, false);
  assert.equal(role.needsSync, true);
  assert.throws(() => next.enqueue(role, "all"), /请先同步/);
  next.tick();
  await idle(next);
  assert.deepEqual(
    next.status().runs.map((r) => r.mode),
    ["overview-sync"],
  );
  assert.equal(next.status().roles[0].needsSync, false);
  assert.equal(count("system_mysharecallback"), 0);
  next.tick();
  await idle(next);
  assert.equal(count("system_mysharecallback"), 1);
  next.tick();
  await idle(next);
  assert.equal(count("system_mysharecallback"), 1);
});
test("暂停角色接管过期不自行登录，主动核实失败后开启托管按退避时间再同步", async (t) => {
  const { service: s, advance, count, role, restart } = backend(t);
  const { id } = credentials;
  await s.authorize(credentials);
  s.hold(id, "closed-tab");
  advance(90000);
  const reads = count("role_getroleinfo");
  s.tick();
  await idle(s);
  assert.equal(count("role_getroleinfo"), reads);
  assert.equal(s.status().roles[0].needsSync, true);
  role.dailyTask.dailyTime -= 86400;
  s.enqueue(currentRole(s, id), "overview-sync");
  await idle(s);
  assert.equal(s.status().runs[0].status, "failed");
  s.configure(currentRole(s, id), managedPlan);
  role.dailyTask.dailyTime += 86400;
  const next = restart();
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.length, 1);
  assert.equal(next.status().roles[0].needsSync, true);
  assert.equal(count("system_mysharecallback"), 0);
});
test("交还读取失败保留待同步，不发起原计划的写操作", async (t) => {
  const { service: s, role, count } = backend(t);
  await s.authorize(credentials);
  const { id } = credentials;
  s.configure(currentRole(s, id), managedPlan);
  s.hold(id, "active");
  role.dailyTask.dailyTime -= 86400;
  s.release(id, "active");
  await idle(s);
  assert.equal(s.status().roles[0].needsSync, true);
  assert.equal(s.status().runs[0].status, "failed");
  s.tick();
  await idle(s);
  assert.equal(count("system_mysharecallback"), 0);
});
test("营地交还只补基础次数缺口，单次执行不会扩大已保存的托管授权", async (t) => {
  for (const wins of [3, 2]) {
    const f = contestFixture();
    const service = createScheduler({
      path: ":memory:",
      key: Buffer.alloc(32, 8),
      now: () => f.day * 1000 + 12 * 3600000,
      configuration: async () => ({ raw: f.raw }),
      sleep,
      transport: async () => f.session,
    });
    t.after(() => service.close());
    await service.authorize(credentials);
    const { id } = credentials;
    service.configure(currentRole(service, id), {
      ...f.plan,
      enabled: true,
      tasks: ["camp-attack"],
    });
    service.hold(id, "current");
    Object.assign(f.record, { attackCnt: 9, aSuccessCnt: wins });
    service.release(id, "current");
    await idle(service);
    assert.equal(f.count("club_attack"), 0);
    assert.equal(service.status().roles[0].needsSync, false);
    service.tick();
    await idle(service);
    assert.equal(f.count("club_attack"), wins === 3 ? 0 : 1);
    const saved = { ...f.plan, tasks: ["2"], enabled: false };
    service.configure(currentRole(service, id), saved);
    const frozen = currentRole(service, id);
    assert.throws(() => service.enqueue(frozen, "camp-attack"), /先授权/);
    assert.throws(() => service.enqueue(frozen, "all", true), /临时授权/);
    Object.assign(f.record, { attackCnt: 9, aSuccessCnt: 2 });
    const previous = f.count("club_attack");
    service.enqueue(frozen, "camp-attack", true);
    await idle(service);
    assert.equal(f.count("club_attack"), previous + 1);
    assert.equal(f.count("club_taskclaim"), 0);
    assert.equal(service.status().roles[0].connection.state, "paused");
    assert.deepEqual(service.status().roles[0].plan, saved);
    assert.deepEqual(currentRole(service, id), frozen);
  }
});

test("排程配置失败有独立提示，下一轮成功后清除；管理员停用阻止旧计划", async (t) => {
  const f = fixture();
  let now = morning;
  let unavailable = true;
  const service = createScheduler({
    path: ":memory:",
    key: Buffer.alloc(32, 8),
    now: () => now,
    configuration: async () => {
      if (unavailable) throw new Error("private");
      return { raw: f.raw };
    },
    sleep,
    transport: async () => f.session,
  });
  t.after(() => service.close());
  await service.authorize(credentials);
  service.configure(currentRole(service, credentials.id), managedPlan);
  service.tick();
  await idle(service);
  await setImmediate();
  const before = service.status().roles[0];
  assert.match(before.scheduleError, /排程配置/);
  assert.equal(f.count("system_mysharecallback"), 0);
  now += 60000;
  unavailable = false;
  service.tick();
  await setImmediate();
  await idle(service);
  assert.equal(service.status().roles[0].scheduleError, undefined);
  service.suspendAll();
  const paused = service.status().roles[0];
  assert.equal(paused.plan.enabled, false);
  assert.equal(paused.plan.keepOnline, false);
  assert.equal(paused.connection.state, "paused");
  assert.throws(() => service.configure(before, managedPlan), /重新核对/);
});
test("已授权自动续期的暂停角色只在主动同步时换证，核验后保持暂停", async (t) => {
  const f = fixture();
  let expired = false;
  let exchanges = 0;
  const s = createScheduler({
    path: ":memory:",
    key: Buffer.alloc(32, 16),
    now: () => morning,
    configuration: async () => ({ raw: f.raw }),
    sleep,
    transport: async (token) => {
      if (expired && token === credentials.token)
        throw new ConnectionError(expiredLogin);
      return f.session;
    },
    exchange: async () => {
      exchanges++;
      return { roleToken: "renewed-fixture" };
    },
  });
  t.after(() => s.close());
  const { id } = credentials;
  await s.authorize(credentials);
  s.renewal(id, {
    gameId: "813",
    enabled: true,
    bin: Buffer.from("synthetic").toString("base64"),
  });
  expired = true;
  s.enqueue(currentRole(s, id), "sync");
  await idle(s);
  assert.equal(s.status().roles[0].renewal.pending, true);
  s.tick();
  await setImmediate();
  assert.equal(exchanges, 0);
  s.enqueue(currentRole(s, id), "overview-sync");
  await idle(s);
  const { roles, runs } = s.status();
  assert.equal(exchanges, 1);
  assert.equal(roles[0].renewal.pending, false);
  assert.equal(roles[0].renewal.lastAt, morning);
  assert.equal(roles[0].connection.state, "paused");
  assert.equal(roles[0].plan.keepOnline, false);
  assert.equal(roles[0].plan.enabled, false);
  assert.equal(runs[0].mode, "overview-sync");
  assert.ok(roles[0].view);
  assert.equal(f.count("item_openbox"), 0);
});

function scheduledDream(f, hp = 100) {
  Object.assign(f.raw.ConstantConf, { dreamTime: 172800, dreamUnlock: [3, 7] });
  f.role.dungeon = {
    beginTime: dayStart - 86400,
    id: 111,
    battleTeam: { 0: { heroId: 107, hp } },
  };
  return { ...defaults(), enabled: true, tasks: ["dream-team"] };
}

test("同一期梦境丢回执，重启后只读复核两次，下一时段未核实不重放，核实结束后跳过本期", async (t) => {
  const f = backend(t);
  const { service: s, role, session, count, advance } = f;
  const plan = scheduledDream(f);
  await s.authorize(credentials);
  s.configure(currentRole(s, credentials.id), plan);
  const send = session.send;
  session.send = async (cmd, args) => {
    const response = await send(cmd, args);
    if (cmd === "fight_startdungeon") throw new Error("connection lost");
    return response;
  };
  s.enqueue(currentRole(s, credentials.id), "dream-team");
  await idle(s);
  assert.equal(count("fight_startdungeon"), 1);
  const state = s.status().roles[0].pendingChecks["dream-team"];
  assert.equal(state.retryAt, morning + 60000);
  assert.equal("proof" in state, false);
  const next = f.restart();
  const tick = async (ms) => {
    advance(ms);
    next.tick();
    await idle(next);
  };
  await tick(60000);
  assert.equal(next.status().runs[0].mode, "sync");
  assert.equal(next.status().runs[0].kind, "auto");
  assert.equal(next.status().runs[0].results["dream-team"].status, "deferred");
  assert.equal(
    next.status().roles[0].pendingChecks["dream-team"].retryAt,
    morning + 360000,
  );
  await tick(300000);
  assert.equal(
    next.status().roles[0].pendingChecks["dream-team"].retryAt,
    undefined,
  );
  await tick(60000); // The unconsumed 07:48 slot may read, but must not attack.
  assert.equal(count("fight_startdungeon"), 1);
  const n = next.status().runs.length;
  await tick(60000);
  assert.equal(next.status().runs.length, n);
  role.dungeon.battleTeam[0].hp = 0;
  next.enqueue(currentRole(next, credentials.id), "overview-sync");
  await idle(next);
  const data = next.status();
  assert.equal(data.runs[0].results["dream-team"].status, "checked");
  assert.deepEqual(data.roles[0].pendingChecks, {});
  assert.equal(data.roles[0].view.dreamTeam.terminal.cleared, false);
  assert.equal(
    data.roles[0].view.dreamTeam.terminal.until,
    (dayStart + 86400) * 1000,
  );
  assert.equal(
    data.roles[0].upcoming["dream-team"],
    (dayStart + 2 * 86400 + 48 * 60) * 1000,
  );
  await tick(3600000);
  assert.equal(next.status().runs.length, data.runs.length);
  assert.equal(count("fight_startdungeon"), 1);
});

test("梦境结束状态跨重启保留，下一期开启后仍按计划评估", async (t) => {
  const f = backend(t);
  const { service: s, role, count, advance } = f;
  const plan = scheduledDream(f, 0);
  await s.authorize(credentials);
  s.configure(currentRole(s, credentials.id), plan);
  s.tick();
  await idle(s);
  assert.equal(
    s.status().roles[0].view.dreamTeam.terminal.reason,
    "本期梦境咸将均已阵亡",
  );
  const next = f.restart();
  advance(3600000);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.length, 1);
  assert.equal(count("fight_startdungeon"), 0);
  advance(2 * 86400000 - 3600000);
  role.dailyTask.dailyTime += 2 * 86400;
  role.dungeon.beginTime = role.dailyTask.dailyTime;
  role.dungeon.battleTeam[0].hp = 50;
  next.tick();
  await idle(next);
  assert.equal(count("fight_startdungeon"), 1);
});

test("混合计划中深海灯神只在选定周几复核，梦境按本期开放时间独立复核", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE roles(gameId TEXT UNIQUE); INSERT INTO roles VALUES('900')",
  );
  let now = Date.parse("2026-12-23T23:59:59+08:00");
  const checks = createBattleChecks(db, () => now);
  const plan = {
    ...defaults(),
    enabled: true,
    weekdays: [3, 5],
    tasks: ["deep-auto", "2", "dream-team"],
  };
  const deep = { roleId: "900", task: "deep-auto" };
  checks.mark("900", "deep-auto", deep);
  now += 60000; // 周四，日常计划仍启用
  assert.equal(checks.status("900", plan)["deep-auto"].retryAt, undefined);
  assert.equal(checks.claim("900", plan), false);
  assert.deepEqual(checks.proofs("900")["deep-auto"], deep);
  checks.mark("900", "dream-team", {
    roleId: "900",
    until: Date.parse("2026-12-25T00:00:00+08:00"),
  });
  now += 60000;
  assert.equal(checks.status("900", plan)["dream-team"].retryAt, now);
  assert.equal(checks.claim("900", plan), true);
  now += 86400000; // 周五，深海灯神的首次复核机会仍然保留
  assert.equal(checks.claim("900", plan), true);
  assert.equal(checks.status("900", plan)["deep-auto"].retryAt, now + 300000);
});

test("梦境本期已结束时保留证据且不消耗复核次数，同计划灯神仍可复核", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE roles(gameId TEXT UNIQUE); INSERT INTO roles VALUES('900')",
  );
  let now = morning;
  const checks = createBattleChecks(db, () => now);
  const plan = {
    ...defaults(),
    enabled: true,
    tasks: ["dream-team", "genie-auto"],
  };
  const until = morning + 3600000;
  const dream = { roleId: "900", until };
  checks.mark("900", "dream-team", dream);
  now += 60000;
  assert.equal(
    checks.status("900", plan, until)["dream-team"].retryAt,
    undefined,
  );
  assert.equal(checks.claim("900", plan, until), false);
  checks.mark("900", "genie-auto", { roleId: "900" });
  now += 60000;
  assert.equal(checks.status("900", plan, until)["genie-auto"].retryAt, now);
  assert.equal(checks.claim("900", plan, until), true);
  assert.equal(
    checks.status("900", plan)["dream-team"].retryAt,
    morning + 60000,
  );
  assert.deepEqual(checks.proofs("900")["dream-team"], dream);
});

test("深海灯神缺失胜负不重放，暂停后无自动复核，主动概览按原场次只读核实", async (t) => {
  const f = backend(t);
  const { service: s, raw, role, advance, count } = f;
  raw.genieConf = { 5: { id: 5, maxLevel: 10 } };
  raw.ConstantConf.PearlGenieWeekLimit = 10;
  Object.assign(role, {
    season: 7,
    genie: { 5: 1 },
    genieBattleTeam: { 5: { 0: 101 } },
    heroes: { 101: { level: 1 } },
    statistics: { "pearl:genie:battle": 3 },
    statisticsTime: { "pearl:genie:battle": dayStart + 1 },
  });
  await s.authorize(credentials);
  const id = credentials.id;
  const plan = { ...defaults(), enabled: true, tasks: ["deep-auto"] };
  s.configure(currentRole(s, id), plan);
  s.enqueue(currentRole(s, id), "deep-auto");
  await idle(s);
  assert.equal(count("fight_startgenie"), 1);
  assert.equal(s.status().runs[0].results["deep-auto"].status, "deferred");
  s.configure(currentRole(s, id), { ...plan, enabled: false });
  const next = f.restart();
  advance(120000);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.length, 1);
  assert.equal(
    next.status().roles[0].pendingChecks["deep-auto"].retryAt,
    undefined,
  );
  role.statistics["pearl:genie:battle"] = 4;
  next.enqueue(currentRole(next, id), "overview-sync");
  await idle(next);
  const data = next.status();
  assert.equal(data.roles[0].view.genieReview["deep-auto"], 4);
  assert.deepEqual(data.roles[0].view.genieReview.floors["deep-auto"], [2]);
  assert.equal(data.runs[0].results["deep-auto"].status, "checked");
  assert.match(data.runs[0].results["deep-auto"].note, /4\/10/);
  assert.equal(data.roles[0].plan.enabled, false);
  assert.deepEqual(data.roles[0].pendingChecks, {});
  assert.equal(count("fight_startgenie"), 1);
});

test("免费日单抽只接受显式可用记录，第二时间戳已有记录或数据异常均禁止抽取", async () => {
  for (const [stamp, other, expected] of [
    [undefined, undefined, 0],
    [0, dayStart + 86400, 0],
    [0, null, 0],
    [1, undefined, 0],
    [dayStart, 0, 1],
    [0, undefined, 1],
  ]) {
    const { role, daily, raw, run, count } = fixture();
    daily.dailyTime += 86400;
    raw.GachaConstant = { gachaFreeNum: 1, gachaFreeDay: [2, 4, 6] };
    if (stamp !== undefined) role.statistics["gacha:free"] = stamp;
    if (other !== undefined) role.statisticsTime["gacha:free"] = other;
    const { results } = await run({
      mode: "gacha",
      now: () => morning + 86400000,
    });
    assert.equal(count("gacha_drawreward"), expected);
    assert.equal(results.gacha.status, expected ? "deferred" : "skipped");
  }
});

function oldResults(f, results) {
  const db = new DatabaseSync(f.path);
  const n = db
    .prepare(
      "INSERT INTO runs(id,day,mode,kind,start,end,status,note,results) VALUES(?,?,'all','auto',?,?,'partial','旧版记录',?)",
    )
    .run(
      credentials.id,
      gameDay(morning),
      morning - 90000,
      morning - 70000,
      JSON.stringify(results),
    ).lastInsertRowid;
  db.close();
  return n;
}
const oldGenie = {
  status: "deferred",
  note: "灯神战斗结果、挑战次数或通关层数不一致，已停止",
};

test("旧灯神多项只需一次自动读取，保留当场战果未知，不重发也不消耗时段", async (t) => {
  const f = backend(t);
  const { service: s, role, calls, advance } = f;
  const id = credentials.id;
  Object.assign(role, {
    genie: { 1: 0, 2: 1, 3: 2, 4: 3, 5: 0 },
    statistics: { "genie:battle": 2, "pearl:genie:battle": 4 },
    statisticsTime: {
      "genie:battle": dayStart + 1,
      "pearl:genie:battle": dayStart + 1,
    },
  });
  await s.authorize(credentials);
  s.configure(currentRole(s, id), {
    ...managedPlan,
    tasks: ["genie-auto", "deep-auto"],
  });
  const original = { "genie-auto": oldGenie, "deep-auto": oldGenie };
  const source = oldResults(f, original);
  const next = f.restart();
  assert.deepEqual(
    next.status().roles[0].reviewTasks.sort(),
    Object.keys(original).sort(),
  );
  next.tick();
  await idle(next);
  const data = next.status();
  const account = data.roles[0];
  assert.equal(data.runs.length, 2);
  assert.equal(data.runs[0].reviewOf, source);
  assert.equal(data.runs[0].kind, "auto");
  assert.equal(data.runs[0].mode, "overview-sync");
  assert.deepEqual(data.runs[1].results, original);
  const review = taskReview({ ...account, history: data.runs }, morning);
  assert.match(review.issues["genie-auto"].note, /2\/10.*无法确认当场胜负/);
  assert.equal(review.issues["deep-auto"].historyOnly, true);
  assert.equal(account.reviewAt, undefined);
  assert.ok(account.upcoming["genie-auto"] > morning);
  advance(360000);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.length, 2);
  assert.ok(calls.every((c) => c.cmd === "role_getroleinfo"));
});

test("无法核实的旧记录最多补读两次，重启后仍受限，暂停与前台接管不启动", async (t) => {
  const f = backend(t);
  const { service: s, advance, calls } = f;
  const id = credentials.id;
  const plan = { ...managedPlan, tasks: ["genie-auto"] };
  await s.authorize(credentials);
  oldResults(f, { "genie-auto": oldGenie });
  s.tick();
  await idle(s);
  assert.equal(s.status().roles[0].reviewAt, undefined);
  s.configure(currentRole(s, id), plan);
  s.hold(id, "browser");
  s.tick();
  await idle(s);
  assert.equal(s.status().runs.length, 1);
  assert.equal(s.status().roles[0].reviewAt, undefined);
  s.release(id, "browser");
  await idle(s);
  s.tick();
  await idle(s);
  assert.equal(s.status().roles[0].reviewAt, morning + 300000);
  const start = calls.length;
  const next = f.restart();
  advance(299999);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.filter((r) => r.reviewOf).length, 1);
  advance(1);
  next.tick();
  await idle(next);
  assert.equal(next.status().roles[0].reviewAt, undefined);
  advance(600000);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs.filter((r) => r.reviewOf).length, 2);
  assert.ok(calls.slice(start).every((c) => c.cmd === "role_getroleinfo"));
});

test("交还后断线或新进度未返回，自动同步成功之前始终禁止写入，恢复后只执行原计划", async (t) => {
  const f = backend(t);
  const { service: s, advance, role, count } = f;
  const { id } = credentials;
  await s.authorize(credentials);
  s.configure(currentRole(s, id), managedPlan);
  s.hold(id, "browser");
  s.release(id, "browser", true);
  await idle(s);
  assert.equal(s.status().roles[0].reviewAt, morning + 60000);
  const next = f.restart();
  role.dailyTask.dailyTime -= 86400;
  advance(60000);
  next.tick();
  await idle(next);
  assert.equal(next.status().runs[0].status, "failed");
  assert.equal(next.status().roles[0].needsSync, true);
  assert.equal(next.status().roles[0].reviewAt, morning + 360000);
  role.dailyTask.dailyTime += 86400;
  advance(299999);
  next.tick();
  await idle(next);
  assert.equal(next.status().roles[0].needsSync, true);
  advance(1);
  next.tick();
  await idle(next);
  assert.equal(next.status().roles[0].needsSync, false);
  assert.equal(next.status().roles[0].reviewAt, undefined);
  assert.equal(count("system_mysharecallback"), 0);
  next.tick();
  await idle(next);
  assert.equal(count("system_mysharecallback"), 1);
  assert.equal(count("fight_startgenie"), 0);
});

test("已发未明的免费单抽自动读到今日已用后消除异常，未抽和消耗未知仍保留原意", async (t) => {
  const f = backend(t);
  const { service: s, role, calls } = f;
  await s.authorize(credentials);
  s.configure(currentRole(s, credentials.id), {
    ...managedPlan,
    tasks: ["gacha"],
  });
  oldResults(f, { gacha: { status: "deferred", note: "免费次数待核对" } });
  role.statisticsTime["gacha:free"] = dayStart + 500;
  s.tick();
  await idle(s);
  const { roles, runs } = s.status();
  const review = taskReview({ ...roles[0], history: runs }, morning);
  assert.equal(review.issues.gacha, undefined);
  assert.equal(roles[0].reviewAt, undefined);
  assert.ok(calls.every((c) => c.cmd === "role_getroleinfo"));
});

test("托管业务调用每次重新抽取间隔，跨角色也保留上次发送时间", async () => {
  const f = fixture();
  const pacing = {};
  let at = morning;
  let index = 0;
  const gaps = [];
  const options = {
    hosted: true,
    pacing,
    mode: "sync",
    random: () => [0, 0.999999, 0.5][index++],
    now: () => at,
    sleep: async (ms) => {
      gaps.push(ms);
      at += ms;
    },
  };
  for (let i = 0; i < 4; i++) {
    f.role.roleId++;
    await f.run(options);
  }
  assert.deepEqual(gaps, [1800, 3200, 2500]);
});

test("限流后同工作台其余角色留在队列，冷却可查看、可取消、到期续做", async (t) => {
  const f = fixture();
  let at = morning;
  const attempts = [];
  const s = createScheduler({
    path: ":memory:",
    key: Buffer.alloc(32, 3),
    now: () => at,
    random: () => 0.5,
    sleep: async (ms) => {
      at += ms;
    },
    configuration: async () => ({ raw: f.raw }),
    transport: async (token) => ({
      close() {},
      async send(cmd) {
        const id = Number(token.slice(-1));
        attempts.push([id, cmd, at]);
        if (cmd === "system_mysharecallback" && id === 1)
          throw Object.assign(new Error("busy"), { gameCode: 200400 });
        return { role: { ...structuredClone(f.role), roleId: id } };
      },
    }),
  });
  t.after(() => s.close());
  for (const id of ["1", "2", "3"]) {
    await s.authorize({ ...credentials, id, token: `test-token-${id}` });
    s.configure(currentRole(s, id), { ...defaults(), tasks: ["2"] });
  }
  attempts.length = 0;
  s.enqueueBatch({
    roles: ["1", "2", "3"].map((id) => currentRole(s, id)),
    mode: "2",
  });
  await setImmediate();
  const until = at + 330000;
  assert.equal(s.status().cooldownUntil, until);
  assert.ok(attempts.every(([id]) => id === 1));
  assert.equal(s.status().runs.filter((r) => r.status === "queued").length, 2);
  s.stop("3");
  at = until - 1;
  s.tick();
  await setImmediate();
  assert.ok(attempts.every(([id]) => id === 1));
  at = until;
  s.tick();
  await idle(s);
  assert.equal(s.status().cooldownUntil, undefined);
  assert.deepEqual(
    attempts
      .filter(([, cmd]) => cmd === "system_mysharecallback")
      .map(([id]) => id),
    [1, 2],
  );
  assert.equal(s.status().runs.find((r) => r.id === "3").status, "stopped");
});

test("购买前独立刷新当期价格，不沿用日常快照，失败不占消费额度", async () => {
  const f = marketFixture();
  f.shelf.goodsList = Object.fromEntries(
    f.raw.blackMarketOrder.map((id) => [
      id,
      { buy_quantity: 0, discount: 0.5 },
    ]),
  );
  const plan = { ...defaults(), tasks: [], spend: ["market"] };
  let loads = 0;
  let reserved = 0;
  const opts = {
    mode: "12",
    plan,
    reserve: () => {
      reserved++;
      return true;
    },
    loadMarket: async () => {
      loads++;
      return {};
    },
  };
  const missing = await f.run(opts);
  assert.equal(missing.results["12"].status, "blocked");
  assert.equal(reserved, 0);
  assert.equal(f.count("store_buy"), 0);
  const fresh = structuredClone(f.raw);
  delete f.raw.GoodsConf;
  delete f.raw.blackMarketOrder;
  const result = await f.run({
    ...opts,
    loadMarket: async () => {
      loads++;
      return fresh;
    },
  });
  assert.equal(result.results["12"].status, "completed");
  assert.match(result.results["12"].note, /200 金砖/);
  assert.equal(loads, 2);
  assert.equal(f.count("store_goodslist"), 2);
  assert.equal(f.count("store_buy"), 1);
  assert.equal(reserved, 1);
});

test("查完货架后等待期间取消，不占额度、不发购买", async () => {
  const f = marketFixture();
  let stopped = false;
  const options = {
    mode: "12",
    plan: { ...defaults(), tasks: [], spend: ["market"] },
    sleep: async () => {
      if (f.count("store_goodslist")) stopped = true;
    },
    check: () => {
      if (stopped) throw new Error("stopped");
    },
    reserve: () => assert.fail("reserved after cancel"),
  };
  await assert.rejects(f.run(options), /stopped/);
  assert.equal(f.count("store_buy"), 0);
});

test("查价后报价过期或工作台收到限流时不提交购买，不占用额度", async () => {
  for (const limited of [false, true]) {
    const f = marketFixture();
    let at = morning;
    const pacing = {};
    const run = f.run({
      mode: "12",
      plan: { ...defaults(), tasks: [], spend: ["market"] },
      pacing,
      now: () => at,
      sleep: async (ms) => {
        at += ms;
        if (f.count("store_goodslist")) {
          if (limited) pacing.cooldownUntil = at + 300000;
          else at += 31000;
        }
      },
      reserve: () => assert.fail("unexpected market reservation"),
    });
    if (limited) await assert.rejects(run, /游戏限流/);
    else assert.match((await run).results["12"].note, /报价已过期/);
    assert.equal(f.count("store_buy"), 0);
  }
});

test("等待角色回读使用独立的更长间隔，等待后仍校验游戏日", async () => {
  for (const [random, gap] of [
    [0, 2500],
    [0.999999, 4500],
  ]) {
    const f = fixture();
    f.session.lastRoleAt = morning;
    let at = morning;
    const options = {
      hosted: true,
      mode: "sync",
      now: () => at,
      random: () => random,
      sleep: async (ms) => {
        at += ms;
      },
    };
    await f.run(options);
    assert.equal(at, morning + gap);
    at = morning;
    await assert.rejects(
      f.run({
        ...options,
        sleep: async () => {
          at += 86400000;
        },
      }),
      /游戏日/,
    );
    assert.equal(f.count("role_getroleinfo"), 1);
  }
});

test("系统限流帧保留限流分类，关闭连接不泄露回执内容", async () => {
  class Socket {
    constructor() {
      queueMicrotask(() => this.onopen());
    }
    send() {
      this.onmessage({
        data: JSON.stringify({
          cmd: "_sys/error",
          code: 200400,
          error: "private",
        }),
      });
    }
    close() {}
  }
  const socket = await connect("fake", Socket);
  await assert.rejects(socket.send("role_getroleinfo"), { gameCode: 200400 });
  const err = await socket.closed;
  assert.equal(err.gameCode, 200400);
  assert.doesNotMatch(err.message, /private/);
});

test("日常附带的积分与活跃奖励等待后已过时段时不再提交", async () => {
  const f = fixture();
  f.daily.complete = { 1: -1, 2: 1 };
  let at = morning;
  await f.run({
    scheduled: true,
    plan: { ...defaults(), tasks: ["2", "points", "weekly-points"] },
    slots: [{ id: "2", until: morning + 1000 }],
    now: () => at,
    sleep: async (ms) => {
      at += ms;
    },
    random: () => 0,
  });
  assert.equal(f.count("task_claimdailypoint"), 0);
  assert.equal(f.count("task_claimdailyreward"), 0);
  assert.equal(f.count("task_claimweekreward"), 0);
});

test("定时变异塔先补章奖，逐场结算，再领取本轮刚达标的任务奖", async () => {
  const { run, raw, session, calls, count } = addTowers(fixture());
  const tasks = ["evo-fight", "evo-tower-rewards", "weird-tower-tasks"];
  Object.assign(raw.ConstantConf, {
    evoTowerEnergyMax: 10,
    evoTowerEnergyUp: 1800,
  });
  raw.EvoTowerTaskConf = Array.from({ length: 9 }, (_, i) => ({
    Id: i + 1,
    evoTowerTaskType: i < 3 ? 1 : 2,
    taskPara: 3,
  }));
  const tower = {
    towerId: 10,
    rewardTowerId: 0,
    energy: 2,
    taskMap: { 261221: { 1: 1 } },
    taskClaimMap: { 261221: {} },
    legionTaskMap: {},
    legionTaskClaimMap: {},
  };
  const send = session.send;
  session.send = async (cmd, data) => {
    const response = await send(cmd, data);
    if (cmd === "evotower_getinfo") return { evoTower: structuredClone(tower) };
    if (cmd === "evotower_claimreward") tower.rewardTowerId++;
    if (cmd === "evotower_readyfight") return { isWin: tower.energy === 2 };
    if (cmd === "evotower_fight") {
      tower.energy--;
      tower.towerId += data.winNum;
      tower.taskMap[261221][1]++;
    }
    if (cmd === "evotower_claimtask")
      tower.taskClaimMap[261221][data.taskId] = true;
    return response;
  };
  const { results } = await run({
    plan: { ...defaults(true), enabled: true, tasks },
    scheduled: true,
    slots: tasks.map((id) => ({ id, at: morning, until: morning + 600000 })),
  });
  assert.equal(results["evo-fight"].status, "completed");
  assert.equal(count("evotower_claimreward"), 1);
  assert.deepEqual(
    calls
      .filter(({ cmd }) => cmd === "evotower_fight")
      .map((c) => c.data.winNum),
    [1, 0],
  );
  assert.equal(count("evotower_claimtask"), 1);
  assert.equal(results["weird-tower-tasks"].status, "completed");
});

test("托管竞技场与灯神领券在计数和时间戳不配对时不使用资源，超额回读不计为免费完成", async () => {
  for (const [mode, key, cmd] of [
    ["13", "area:arena:last", "fight_startareaarena"],
    ["tickets", "genie:sweep:buy", "genie_buysweep"],
  ]) {
    for (const [count, stamp, increment, expected, expectedStatus] of [
      [3, undefined, 1, 0, "deferred"],
      [3, 0, 1, 0, "deferred"],
      [undefined, dayStart, 1, 0, "deferred"],
      [3, dayStart + 86400, 1, 0, "deferred"],
      [3, dayStart - 1, 1, 3, "completed"],
      [2, dayStart, 1, 1, "completed"],
      [2, dayStart, 2, 1, "deferred"],
      [1, dayStart, 2, 1, "deferred"],
      [1, dayStart, 0, 1, "deferred"],
    ]) {
      const f = fixture();
      f.raw.ModuleConf = { 10034: { condition: [{ type: 1, value: 3001 }] } };
      f.raw.genieSweepConf = {
        1: { price: 0 },
        2: { price: 0 },
        3: { price: 0 },
      };
      if (count !== undefined) f.role.statistics[key] = count;
      if (stamp !== undefined) f.role.statisticsTime[key] = stamp;
      const send = f.session.send;
      let writes = 0;
      f.session.send = async (name, ...args) => {
        if (name === cmd) {
          writes++;
          const before =
            f.role.statisticsTime[key] >= dayStart ? f.role.statistics[key] : 0;
          f.role.statistics[key] = before + increment;
          f.role.statisticsTime[key] = dayStart + 1;
          return {};
        }
        return send(name, ...args);
      };
      const result = await f.run({
        mode,
        scheduled: true,
        slots: [{ id: mode, at: morning, until: morning + 60000 }],
      });
      assert.equal(writes, expected, `${mode} · ${count} · ${stamp}`);
      assert.equal(result.results[mode].status, expectedStatus);
      if (increment > 1) {
        const review = taskReview(
          {
            view: result.view,
            locks: result.view.locks,
            history: [
              {
                start: morning,
                status: "partial",
                mode,
                results: result.results,
              },
            ],
          },
          morning,
        );
        assert.equal(review.issues[mode].verifySpend, true);
      }
    }
  }
});

test("福利签到只核实当天真实领取时间，扩展时间或未来时间均不能作为领取凭据", async () => {
  for (const [stamp, confirmed] of [
    [dayStart - 1, false],
    [dayStart + 86400, false],
    [dayStart + 1, true],
  ]) {
    const f = fixture();
    f.role.signInReward = {
      lastClaimTime: dayStart - 1,
      endTime: dayStart + 86400,
    };
    const send = f.session.send;
    f.session.send = async (cmd, ...args) => {
      if (cmd === "system_signinreward")
        f.role.signInReward.lastClaimTime = stamp;
      return send(cmd, ...args);
    };
    const result = await f.run({ mode: "signin" });
    assert.equal(f.count("system_signinreward"), 1);
    assert.equal(
      result.results.signin.status,
      confirmed ? "completed" : "deferred",
    );
    assert.equal(
      (result.view.confirmedTasks ?? []).includes("signin"),
      confirmed,
    );
  }
});

test("游戏窗口原子接管，续租跨重启，重复交还与旧页面不会抢回连接", async (t) => {
  const { service: s, restart, advance } = backend(t);
  const id = credentials.id;
  const gameId = await s.authorize(credentials);
  s.configure(currentRole(s, id), managedPlan);
  s.hold(id, "local");
  const game = { from: "local", gameId };
  assert.throws(
    () => s.hold(id, "window", false, { ...game, gameId: "99999" }),
    /角色与托管/,
  );
  assert.throws(() => s.hold("alias", "window", false, game), /托管记录/);
  s.hold(id, "window", false, game);
  assert.throws(() => s.release(id, "local"), /其他页面/);
  assert.throws(() => s.hold(id, "local", true), /其他页面/);
  advance(60000);
  const next = restart();
  next.hold(id, "window", true, game);
  advance(60000);
  next.tick();
  await idle(next);
  assert.equal(next.status().roles[0].held, true);
  assert.equal(next.status().runs.length, 0);
  assert.equal(next.release(id, "window").synced, true);
  await idle(next);
  assert.equal(next.status().runs[0].mode, "overview-sync");
  assert.throws(() => next.hold(id, "window", true, game), /已结束/);
});
test("未托管的游戏窗口保护授权，关闭或过期后允许托管", async (t) => {
  const { service: s, advance } = backend(t);
  const id = credentials.id;
  const game = { from: "local", gameId: "813" };
  s.hold(id, "window", false, game);
  await assert.rejects(s.authorize(credentials), /前台/);
  await assert.rejects(
    s.authorize({ ...credentials, id: "alias", roleId: "813" }),
    /前台/,
  );
  s.release(id, "window");
  s.hold(id, "other", false, game);
  advance(91000);
  assert.throws(() => s.hold(id, "other", true, game), /已结束/);
  await s.authorize(credentials);
});

test("撤销托管后仍保护已打开的游戏窗口，关闭后允许再次授权", async (t) => {
  const { service: s, restart } = backend(t);
  const { id } = credentials;
  const gameId = await s.authorize(credentials);
  const game = { from: "local", gameId };
  s.hold(id, "frame", false, game);
  s.revoke(currentRole(s, id));
  const next = restart();
  next.hold(id, "frame", true, game);
  await assert.rejects(
    next.authorize({ ...credentials, id: "alias", roleId: gameId }),
    /前台/,
  );
  next.release(id, "frame");
  await next.authorize(credentials);
});
