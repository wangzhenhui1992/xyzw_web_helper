import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
import { connect } from "../automation/session.js";
import { defaults, gameDay, goals, validPlan } from "../src/tasks/plan.js";
import { runPlan } from "../src/tasks/run.js";
import { g_utils } from "../src/utils/bonProtocol.js";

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
      if (cmd === "item_openbox")
        daily.complete[7] = (daily.complete[7] || 0) + data.number;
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
        daily.complete[13] = 1;
      }
      return {};
    },
  };
  const run = (opts) =>
    runPlan({
      session,
      plan: defaults(),
      config: raw,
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
test("开箱严格补差与授权，库存不足不写，未确认的请求不自动重试", async () => {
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
  const send = session.send;
  session.send = async (cmd, data) => {
    const r = await send(cmd, data);
    if (cmd === "item_openbox") throw new Error("timeout");
    return r;
  };
  await assert.rejects(run({ mode: "7", plan, reserve }), /timeout/);
  assert.deepEqual(reserved, [[gameDay(morning), "box", 2, 3]]);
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
function backend(t) {
  const dir = mkdtempSync(join(tmpdir(), "xyzw-test-"));
  const path = join(dir, "state.sqlite");
  const f = fixture();
  let now = morning;
  const options = {
    key: Buffer.alloc(32, 17),
    path,
    sleep,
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
  service.configure(credentials.id, {
    ...defaults(),
    enabled: true,
    tasks: ["2"],
    times: ["07:00", "08:00", "09:00"],
  });
  service.tick();
  service.tick();
  assert.throws(() => service.enqueue(credentials.id, "sync"), /排队/);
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
  service.configure(id, { ...defaults(), enabled: true, tasks: ["2"] });
  service.hold(id);
  service.tick();
  assert.throws(() => service.enqueue(id, "sync"), /前台/);
  assert.equal(service.status().runs.length, 0);
  advance(91000);
  service.tick();
  service.revoke(id);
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
  service.configure(id, plan);
  service.enqueue(id, "4");
  await idle(service);
  assert.equal(count("hero_recruit"), 1);
  service.revoke(id);
  const s = restart();
  await s.authorize(credentials);
  s.configure(id, plan);
  s.enqueue(id, "4");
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
        { key: "demo-access" },
        "",
        "https://untrusted.invalid",
      )
    ).status,
    403,
  );
  assert.equal((await request("login", { key: "bad" })).status, 401);
  const login = await request("login", { key: "demo-access" });
  assert.deepEqual(await login.json(), { ok: true });
  assert.match(login.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  const session = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("authorize", credentials, session)).status, 200);
  const status = await (await request("status", {}, session)).json();
  assert.equal(status.roles[0].gameId, "813");
  assert.equal(status.roles[0].secret, undefined);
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
        Cookie: cookie,
        Authorization: "Bearer should-never-leave",
      },
      body: JSON.stringify(data),
    });
  assert.equal((await post(path, {})).status, 401);
  const login = await post("/api/automation/login", { key: "demo" });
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
