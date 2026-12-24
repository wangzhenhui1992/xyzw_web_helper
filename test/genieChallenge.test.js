import assert from "node:assert/strict";
import test from "node:test";
import { runFreeDaily } from "../src/tasks/freeDaily.js";
import { verifyGenie } from "../src/tasks/genieChallenge.js";

const monday = Date.parse("2026-12-21T00:00:00+08:00") / 1000;
const day = monday + 2 * 86400;
const daily = "genie:battle";
const weekly = "pearl:genie:battle";

function fixture(deep = false) {
  const id = deep ? "deep-auto" : "genie-auto";
  const key = deep ? weekly : daily;
  const calls = [];
  const attempts = new Set();
  const role = {
    roleId: 42,
    levelId: 6200,
    season: 7,
    dailyTask: { dailyTime: day, weekTime: monday },
    statistics: { [key]: 8, "genie:daily:free:5": 1 },
    statisticsTime: { [key]: day, "genie:daily:free:5": day },
    genie: { 1: 0, 2: 16, 3: 8, 4: -1, 5: 4 },
    genieBattleTeam: { 1: { 0: 101, 3: 102 }, 3: { 2: 105 }, 5: { 4: 101 } },
    genieLordWeapon: { 1: 3 },
    geniePet: { 1: "42" },
    heroes: { 101: { level: 9 }, 102: { level: 11 }, 105: { level: 5 } },
  };
  const ctx = {
    role,
    roleId: "42",
    now: () => (day + 36000) * 1000,
    plan: { tasks: [id] },
    config: {
      ConstantConf: { genieDailyChance: 10, PearlGenieWeekLimit: 10 },
      genieConf: Object.fromEntries(
        [1, 2, 3, 4, 5].map((n) => [n, { id: n, maxLevel: n === 5 ? 10 : 17 }]),
      ),
    },
    battleVersion: 42,
    reserve(k, amount, max) {
      assert.equal(amount, 1);
      assert.equal(max, 1);
      if (attempts.has(k)) return false;
      attempts.add(k);
      return true;
    },
    readRole: async () => structuredClone(role),
    async write(cmd, args, guard) {
      guard?.();
      assert.equal(cmd, "fight_startgenie");
      calls.push(args);
      return effect(args);
    },
  };
  function fight({ genieId }, won = false) {
    const used =
      role.statisticsTime[key] >= (deep ? monday : day)
        ? role.statistics[key]
        : 0;
    role.statistics[key] = used + 1;
    role.statisticsTime[key] = day + 36000;
    if (won) role.genie[genieId]++;
    return { battleData: { version: 42, result: { isWin: won } } };
  }
  let effect = fight;
  return {
    ctx,
    role,
    calls,
    attempts,
    fight,
    set(fn) {
      effect = fn;
    },
    run: () => runFreeDaily(id, ctx),
  };
}

test("四阵营共用每日挑战额度，复用各自已保存的阵容、玩具和宠物，战败后轮换", async () => {
  const f = fixture();
  f.set((args) => f.fight(args, args.genieId === 3));
  const result = await f.run();
  assert.equal(result.status, "completed");
  assert.match(result.reason, /2 场.*1 层/);
  assert.deepEqual(f.calls, [
    {
      battleTeam: { 0: 101, 3: 102 },
      genieId: 1,
      lordWeaponId: 3,
      petUId: "42",
    },
    { battleTeam: { 2: 105 }, genieId: 3, lordWeaponId: 0, petUId: "" },
  ]);
  assert.deepEqual([...f.attempts], ["genie-auto:8", "genie-auto:9"]);
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.calls.length, 2);
});

test("深海周一重置，保留本周挑战和扫荡的独立计数，通关即停", async () => {
  const f = fixture(true);
  f.role.statisticsTime[weekly] = monday;
  f.role.statistics[daily] = 10;
  f.role.genie[5] = 8;
  f.set((args) => f.fight(args, true));
  assert.equal((await f.run()).status, "completed");
  assert.deepEqual([...f.attempts], ["deep-auto:8"]);
  assert.equal(f.calls[0].genieId, 5);
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.calls.length, 1);
  const g = fixture(true);
  g.role.statisticsTime[weekly] = monday - 1;
  assert.equal((await g.run()).status, "completed");
  assert.equal(g.calls.length, 10);
});

test("新鲜完整统计映射同时缺少挑战键可从零开始，单边缺失、异常记录或缺少配置不能开打", async () => {
  const f = fixture();
  delete f.role.statistics[daily];
  delete f.role.statisticsTime[daily];
  assert.equal((await f.run()).status, "completed");
  assert.equal(f.calls.length, 10);
  for (const edit of [
    ({ role }) => delete role.statistics[daily],
    ({ role }) => delete role.statisticsTime[daily],
    ({ role }) => delete role.statistics,
    ({ role }) => delete role.statisticsTime,
    ({ role }) => {
      role.statistics = {};
      role.statisticsTime = {};
    },
    ({ role }) => (role.statisticsTime[daily] = 123),
    ({ role }) => (role.statisticsTime[daily] = day + 40000),
    ({ role }) => (role.statisticsTime[daily] = 0),
    ({ role }) => (role.statistics[daily] = -1),
    ({ role }) => (role.statistics[daily] = 11),
    ({ role }) => (role.statistics[daily] = "3"),
    ({ ctx }) => delete ctx.config.genieConf,
    ({ ctx }) => (ctx.config.ConstantConf.genieDailyChance = 11),
    ({ ctx }) => (ctx.config.genieConf[1].maxLevel = 18),
    ({ ctx }) =>
      (ctx.readRole = async () => ({ statistics: {}, statisticsTime: {} })),
    ({ ctx }) => (ctx.readRole = async () => ({ ...ctx.role, roleId: 111 })),
  ]) {
    const g = fixture();
    edit(g);
    assert.equal((await g.run()).status, "deferred");
    assert.equal(g.calls.length, 0);
  }
});

test("无自动战斗授权、只读同步、无适用阵容、低赛季及未解锁深海均不发起挑战", async () => {
  for (const edit of [
    ({ ctx }) => (ctx.inspectOnly = true),
    ({ ctx }) => (ctx.plan.tasks = ["deep-fight"]),
    ({ role }) => (role.genieBattleTeam = {}),
    ({ role }) => (role.genieBattleTeam[5] = { 5: 101 }),
    ({ role }) => (role.genieBattleTeam[5] = { 0: 101, 1: 101 }),
    ({ role }) => (role.genieBattleTeam[5] = { 0: 888 }),
    ({ role }) => (role.season = 6),
    ({ role }) => (role.levelId = 6000),
    ({ role }) => (role.genie[5] = 9),
  ]) {
    const f = fixture(true);
    edit(f);
    assert.equal((await f.run()).status, "skipped");
    assert.equal(f.calls.length, 0);
    assert.equal(f.attempts.size, 0);
  }
  const f = fixture();
  f.role.season = 6;
  f.role.genie = { 1: 14, 2: 14, 3: 14, 4: 14 };
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.calls.length, 0);
});

test("挑战无回执、回读计数异常或通关层数不符不追发，保留该次数", async () => {
  const f = fixture();
  f.set(() => ({ battleData: { result: { isWin: false } } }));
  assert.equal((await f.run()).status, "deferred");
  assert.equal((await f.run()).status, "deferred");
  assert.equal(f.calls.length, 1);
  for (const change of [
    (g) => g.role.statistics[daily]++,
    (g) => g.role.genie[1]++,
    (_, b) => b.battleData.version++,
    (_, b) => delete b.battleData.result,
    (g) => (g.role.dailyTask.dailyTime += 86400),
  ]) {
    const g = fixture();
    g.set((args) => {
      const b = g.fight(args);
      change(g, b);
      return b;
    });
    assert.equal((await g.run()).status, "deferred");
    assert.equal(g.calls.length, 1);
  }
});

test("出战前重新读取当期额度，轮转期间有其他操作就停止", async () => {
  const f = fixture();
  f.ctx.role = structuredClone(f.role);
  f.role.statistics[daily] = 10;
  assert.equal((await f.run()).status, "skipped");
  assert.equal(f.calls.length, 0);
  const g = fixture();
  g.role.statistics[daily] = 0;
  g.ctx.yieldTurn = async () => {
    g.role.statistics[daily]++;
    return true;
  };
  assert.equal((await g.run()).status, "deferred");
  assert.equal(g.calls.length, 5);
});

test("只读授权展示日周挑战计数，不能以扫荡次数充当挑战，也不能触发写入", async () => {
  const f = fixture(true);
  f.ctx.plan.tasks = ["genie-fight", "deep-fight"];
  f.role.statistics[daily] = 3;
  f.role.statisticsTime[daily] = day;
  const dailyStatus = await runFreeDaily("genie-fight", f.ctx);
  const weeklyStatus = await runFreeDaily("deep-fight", f.ctx);
  assert.match(dailyStatus.reason, /今日挑战 3\/10/);
  assert.match(weeklyStatus.reason, /本周挑战 8\/10/);
  assert.match(weeklyStatus.reason, /仅核对，免费挑战需单独开启/);
  assert.equal(f.attempts.size, 0);
  assert.equal(f.calls.length, 0);
});

test("深海挑战需核对当周边界，赛季未知仅在有相应通关证据时出战", async () => {
  const f = fixture(true);
  f.role.dailyTask.weekTime -= 7 * 86400;
  assert.equal((await f.run()).status, "deferred");
  assert.equal(f.calls.length, 0);
  const g = fixture(true);
  delete g.role.season;
  g.role.genie = { 1: 14, 5: -1 };
  assert.equal((await g.run()).status, "skipped");
  g.role.genie[1] = 15;
  assert.equal((await g.run()).status, "completed");
  assert.equal(g.calls.length, 2);
});

test("取消排队不占用深海次数，已发出的无回执请求不重放", async () => {
  const f = fixture(true);
  const write = f.ctx.write;
  f.ctx.write = async () => {
    throw new Error("取消排队");
  };
  await assert.rejects(f.run, /取消排队/);
  assert.equal(f.attempts.size, 0);
  f.ctx.write = write;
  f.set(() => {
    throw new Error("连接中断");
  });
  await assert.rejects(f.run, /连接中断/);
  assert.equal((await f.run()).status, "deferred");
  assert.equal(f.calls.length, 1);
  assert.deepEqual([...f.attempts], ["deep-auto:8"]);
});

function persisted(deep = false) {
  const f = fixture(deep);
  const changes = [];
  const delays = [];
  f.ctx.markPending = (proof) => {
    const stored = JSON.parse(JSON.stringify(proof));
    assert.deepEqual(stored, proof);
    changes.push(stored);
    f.ctx.pending = stored;
  };
  f.ctx.sleep = async (ms) => delays.push(ms);
  return {
    ...f,
    changes,
    delays,
    verify: () => verifyGenie(f.ctx.pending, f.role, f.ctx.now()),
  };
}

test("灯神只为尚未更新的进度补读一次，守卫预占后留证，核对成功才清除", async () => {
  for (const won of [true, false]) {
    const f = persisted();
    f.role.statistics[daily] = 9;
    const stale = structuredClone(f.role);
    let reads = 0;
    f.ctx.readRole = async () =>
      structuredClone(++reads === 2 ? stale : f.role);
    f.set((args) => {
      assert.equal(f.ctx.pending.outcome, "pending");
      assert.deepEqual([...f.attempts], ["genie-auto:9"]);
      return f.fight(args, won);
    });
    assert.equal((await f.run()).status, "completed");
    assert.equal(reads, 3);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(
      f.changes.map((p) => p?.outcome),
      ["pending", won ? "won" : "lost", undefined],
    );
    assert.equal(f.delays.length, 1);
    assert.equal(f.ctx.pending, null);
  }
});

test("灯神回读持续滞后暂停，同角色核实后本轮只报进度，不追发下一场", async () => {
  const f = persisted();
  f.set(() => ({ isWin: true }));
  let result = await f.run();
  assert.equal(result.status, "deferred");
  assert.match(result.reason, /魏国.*次数.*8/);
  assert.equal(f.delays.length, 1);
  result = await f.run();
  assert.equal(result.status, "deferred");
  assert.equal(f.calls.length, 1);
  f.fight(f.calls[0], true);
  const check = f.verify();
  assert.equal(check.status, "checked");
  assert.match(check.reason, /9\/10/);
  assert.equal((await f.run()).status, "checked");
  assert.equal(f.ctx.pending, null);
  assert.equal(f.calls.length, 1);
});

test("灯神冲突按原因提示，不因重读成功放宽战报校验，不记录角色资料和原始回执", async () => {
  for (const [edit, pattern] of [
    [(f, r) => (r.isWin = true), /胜负.*冲突/],
    [(f, r) => r.battleData.version++, /版本/],
    [(f, r) => (r.battleData.result.isWin = "synthetic-secret"), /胜负.*格式/],
    [(f) => f.role.genie[3]++, /吴国/],
    [(f) => f.role.statistics[daily]++, /次数.*10/],
    [(f) => f.role.genie[1]++, /战败.*层/],
  ]) {
    const f = persisted();
    f.role.name = "synthetic-name";
    f.set((args) => {
      const reply = f.fight(args);
      reply.private = "synthetic-token";
      edit(f, reply);
      return reply;
    });
    const result = await f.run();
    assert.equal(result.status, "deferred");
    assert.match(result.reason, pattern);
    assert.doesNotMatch(
      JSON.stringify([result, f.changes]),
      /synthetic|battleTeam|heroes|statisticsTime/,
    );
    assert.equal(f.delays.length, 0);
    assert.equal(f.verify().status, "deferred");
    assert.equal((await f.run()).status, "deferred");
    assert.equal(f.calls.length, 1);
  }
});

test("灯神回执丢失或胜负缺失时仅核对同角色同周期可证实的次数与层数", async () => {
  for (const lost of [true, false]) {
    const f = persisted();
    f.set(() => {
      if (lost) throw new Error("连接中断");
      return { battleData: { result: {} } };
    });
    if (lost) await assert.rejects(f.run, /连接中断/);
    else assert.match((await f.run()).reason, /胜负/);
    assert.equal(f.verify().status, "deferred");
    const proof = f.ctx.pending;
    assert.equal(proof.outcome, lost ? "pending" : "missing");
    f.fight(f.calls[0], true);
    for (const other of [
      { ...f.role, roleId: 77 },
      { ...f.role, genie: null },
      { ...f.role, levelId: 2 },
      { ...f.role, statisticsTime: null },
    ])
      assert.equal(verifyGenie(proof, other, f.ctx.now()).status, "deferred");
    assert.equal(f.verify().status, "checked");
    assert.match(f.verify().reason, /无法确认该场胜负/);
    assert.equal((await f.run()).status, "checked");
    assert.equal(f.calls.length, 1);
  }
});

test("灯神旧记录只能由同角色的新日或新周过期，天数变化不解除深海保护", async () => {
  for (const deep of [false, true]) {
    const f = persisted(deep);
    f.set(() => ({ isWin: false }));
    await f.run();
    const old = f.ctx.now();
    f.ctx.now = () => old + 86400000;
    assert.equal(f.verify().status, "deferred");
    f.role.dailyTask.dailyTime += 86400;
    assert.equal(f.verify().status, deep ? "deferred" : "expired");
    f.ctx.now = () => old + 7 * 86400000;
    f.role.dailyTask.dailyTime += 6 * 86400;
    if (deep) assert.equal(f.verify().status, "deferred");
    f.role.dailyTask.weekTime += 7 * 86400;
    assert.equal(f.verify().status, "expired");
    f.role.roleId = 123;
    assert.equal(f.verify().status, "deferred");
    assert.equal((await f.run()).status, "deferred");
    assert.equal(f.calls.length, 1);
  }
});

test("深海灯神次数已增加而通关层数延迟时只补读，接管角色切换后不能解除保护", async () => {
  for (const swapped of [false, true]) {
    const f = persisted(true);
    f.role.statistics[weekly] = 9;
    f.set((args) => {
      f.fight(args);
      return { isWin: true, battleData: { result: { isWin: true } } };
    });
    f.ctx.sleep = async () => {
      f.role.genie[5]++;
      if (swapped) f.role.roleId = 55;
    };
    const result = await f.run();
    assert.equal(result.status, swapped ? "deferred" : "completed");
    assert.equal(f.calls.length, 1);
    if (swapped) {
      assert.match(result.reason, /身份/);
      assert.equal(f.ctx.pending.roleId, "42");
      assert.equal(f.verify().status, "deferred");
    } else assert.equal(f.ctx.pending, null);
  }
});

test("灯神预占被拒绝不写待核对记录，错误任务或无效证据也不能重打", async () => {
  const f = persisted();
  f.attempts.add("genie-auto:8");
  assert.equal((await f.run()).status, "deferred");
  assert.deepEqual(f.changes, []);
  f.attempts.clear();
  for (const proof of [
    { task: "deep-auto", roleId: "42" },
    { task: "genie-auto", roleId: "42", day },
    { task: "genie-auto", roleId: "55" },
  ]) {
    f.ctx.pending = proof;
    assert.equal((await f.run()).status, "deferred");
    assert.deepEqual(f.changes, []);
    assert.equal(f.calls.length, 0);
  }
});
