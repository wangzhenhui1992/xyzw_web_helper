import assert from "node:assert/strict";
import test from "node:test";
import { dreamTerminal, verifyDream } from "../src/tasks/dreamSelection.js";
import { runFreeDaily } from "../src/tasks/freeDaily.js";

const sunday = Date.parse("2026-12-20T00:00:00+08:00") / 1000;
const day = 86400;
const rules = { dreamTime: 172800, dreamUnlock: [3, 7] };

function fixture() {
  const role = {
    roleId: 88,
    levelId: 1001,
    dailyTask: { dailyTime: sunday },
    dungeon: {
      id: 10,
      beginTime: sunday + 60,
      battleTeam: { 0: { heroId: 106, hp: 0 }, 2: { heroId: 107, hp: 80 } },
    },
  };
  const calls = [];
  const ctx = {
    roleId: "88",
    battleVersion: 55,
    config: { ConstantConf: rules },
    now: () => (role.dailyTask.dailyTime + 3600) * 1000,
    markPending: (proof) => {
      ctx.pending = JSON.parse(JSON.stringify(proof));
    },
    write: async (cmd, body, guard) => {
      assert.equal(cmd, "fight_startdungeon");
      assert.deepEqual(body, { heroId: 107, battleVersion: 55 });
      guard();
      assert.equal(ctx.pending.roleId, "88");
      assert.equal(ctx.pending.floor, role.dungeon.id);
      calls.push("fight");
      return ctx.reply?.();
    },
    readRole: async () => {
      calls.push("read");
      ctx.update?.();
      return structuredClone(role);
    },
    sleep: async (ms) => {
      assert.ok(ms > 0);
      calls.push("delay");
    },
  };
  return {
    ctx,
    role,
    calls,
    run: () =>
      runFreeDaily("dream-team", { ...ctx, role: structuredClone(role) }),
  };
}

test("梦境胜负支持顶层和战报内布尔值，层数延迟只追加一次只读核对", async () => {
  for (const reply of [
    { isWin: true },
    { battleData: { version: 55, result: { isWin: true } } },
    { isWin: true, battleData: { result: { isWin: true } } },
  ]) {
    const { ctx, role, calls, run } = fixture();
    ctx.reply = () => reply;
    ctx.update = () => {
      if (calls.includes("delay")) role.dungeon.id = 11;
    };
    assert.equal((await run()).status, "completed");
    assert.deepEqual(calls, ["fight", "read", "delay", "read"]);
    assert.equal(ctx.pending, null);
  }
});

test("梦境战败后再读一次，保持原层才确认，矛盾战报和错误版本不自动采信", async () => {
  const f = fixture();
  f.ctx.reply = () => ({ battleData: { result: { isWin: false } } });
  assert.match((await f.run()).reason, /战败/);
  assert.deepEqual(f.calls, ["fight", "read", "delay", "read"]);
  assert.equal(f.ctx.pending, null);
  for (const reply of [
    { isWin: false },
    { isWin: "false" },
    { isWin: true, battleData: { result: { isWin: false } } },
    { battleData: { version: 56, result: { isWin: true } } },
  ]) {
    const { ctx, role, calls, run } = fixture();
    ctx.reply = () => reply;
    ctx.update = () => {
      role.dungeon.id = 11;
    };
    assert.equal((await run()).status, "deferred");
    assert.equal((await run()).status, "deferred");
    assert.deepEqual(calls, ["fight", "read"]);
    assert.ok(ctx.pending);
  }
});

test("梦境胜负缺失仅核实可证实的当前层或阵亡，本轮不再挑战", async () => {
  for (const state of ["unchanged", "advanced", "dead"]) {
    const { ctx, role, calls, run } = fixture();
    role.dungeon.id = 11;
    ctx.reply = () => ({ battleData: { result: {} } });
    ctx.update = () => {
      if (state === "advanced") role.dungeon.id = 12;
      if (state === "dead") role.dungeon.battleTeam[2].hp = 0;
    };
    const result = await run();
    assert.equal(result.status, state === "unchanged" ? "deferred" : "checked");
    assert.doesNotMatch(result.reason, /获胜|胜利/);
    assert.equal(!!ctx.pending, state === "unchanged");
    assert.deepEqual(calls, ["fight", "read", "delay", "read"]);
  }
});

test("梦境战后角色、槽位、阵容、层数或期次不符即停，不能跨号或跨时段补发", async () => {
  for (const mutate of [
    (r) => {
      r.roleId = 89;
    },
    (r) => {
      r.dungeon.beginTime++;
    },
    (r) => {
      r.dungeon.id = 12;
    },
    (r) => {
      r.dungeon.battleTeam[2].heroId = 110;
    },
    (r) => {
      r.dungeon.battleTeam[1] = r.dungeon.battleTeam[2];
      delete r.dungeon.battleTeam[2];
    },
    (r) => {
      delete r.dungeon.battleTeam[2].hp;
    },
  ]) {
    const { ctx, role, calls, run } = fixture();
    ctx.reply = () => ({ isWin: true });
    ctx.update = () => {
      role.dungeon.id = 11;
      mutate(role);
    };
    assert.equal((await run()).status, "deferred");
    role.dailyTask.dailyTime += day;
    assert.equal((await run()).status, "deferred");
    assert.deepEqual(calls, ["fight", "read"]);
    assert.ok(ctx.pending);
  }
});

test("梦境出战失联保留战前依据，跨周同一期只读核对，层数推进后仍不立即追发", async () => {
  const { ctx, role, calls, run } = fixture();
  ctx.reply = () => {
    throw new Error("连接中断");
  };
  await assert.rejects(run, /连接中断/);
  const saved = structuredClone(ctx.pending);
  role.dailyTask.dailyTime += day;
  assert.equal((await run()).status, "deferred");
  role.dungeon.id++;
  assert.equal((await run()).status, "checked");
  assert.equal(ctx.pending, null);
  assert.deepEqual(calls, ["fight"]);
  assert.equal(
    verifyDream(saved, { ...role, roleId: 89 }, ctx.now()).status,
    "deferred",
  );
});

test("梦境战报和回读之间中断，保留明确战败，层数增加时仍不能解除", async () => {
  const { ctx, role, calls, run } = fixture();
  ctx.reply = () => ({ isWin: false });
  ctx.update = () => {
    throw new Error("读取失败");
  };
  await assert.rejects(run, /读取失败/);
  role.dungeon.id++;
  assert.equal((await run()).status, "deferred");
  assert.deepEqual(calls, ["fight", "read"]);
});

test("只有可信游戏日越过本期结束时间才允许处理下一期梦境", async () => {
  const { ctx, role, calls, run } = fixture();
  ctx.reply = () => ({});
  assert.equal((await run()).status, "deferred");
  const wednesday = sunday + day * 3;
  const nextTime = (wednesday + 3600) * 1000;
  assert.equal(verifyDream(ctx.pending, role, nextTime).status, "deferred");
  role.dailyTask.dailyTime = wednesday;
  role.dungeon.beginTime = wednesday + 5;
  assert.equal(verifyDream(ctx.pending, role, nextTime).status, "expired");
  ctx.reply = () => ({ isWin: false });
  assert.equal((await run()).status, "completed");
  assert.equal(calls.filter((x) => x === "fight").length, 2);
});

test("梦境终态按北京时间开放日计算截止，周日跨周、周一晚进入、周三和新配置均一致", () => {
  for (const [entered, opened, days] of [
    [0, 0, [3, 7]],
    [1, 0, [3, 7]],
    [3, 3, [3, 7]],
    [4, 3, [3, 7]],
    [6, 5, [5]],
  ]) {
    const { role } = fixture();
    role.dailyTask.dailyTime = sunday + entered * day;
    role.dungeon.beginTime = role.dailyTask.dailyTime + 21 * 3600;
    const now = (role.dungeon.beginTime + 1) * 1000;
    const config = { ...rules, dreamUnlock: days };
    assert.equal(dreamTerminal(role, now, config), null);
    role.dungeon.battleTeam[2].hp = 0;
    const result = dreamTerminal(role, now, config);
    assert.equal(result.cleared, false);
    assert.equal(result.until, (sunday + (opened + 2) * day) * 1000);
    assert.equal(dreamTerminal(role, result.until, config), null);
    delete role.dungeon.battleTeam[2].hp;
    assert.equal(dreamTerminal(role, now, config), null);
    Object.assign(role.dungeon, { id: -1, maxId: 200 });
    assert.equal(dreamTerminal(role, now, config).cleared, true);
    role.dungeon.maxId = 199;
    assert.equal(dreamTerminal(role, now, config), null);
  }
});
