import assert from "node:assert/strict";
import { test } from "node:test";
import { runMoreEvents } from "../src/tasks/moreEvents.js";
import { createPeriodicActivityTasks } from "../src/utils/periodicActivityTasks.js";
import { createPeriodicResourceTasks } from "../src/utils/periodicResourceTasks.js";

const start = Date.parse("2026-12-25T12:00:00+08:00");
const end = start + 3600000;
const window = { start: start / 1000, end: end / 1000 };
const season = {
  id: 20,
  evoTowerStart: start / 1000,
  evoTowerEnd: end / 1000,
  evoGachaStart: start / 1000,
  evoGachaEnd: end / 1000,
};
const error = () => Object.assign(new Error("操作过快"), { gameCode: 200400 });
function fixture() {
  const row = { type: 3, itemId: 1001, value: 2 };
  const pass = {
    dailyTime: start / 1000,
    complete: { 101: 1, 102: 1, 103: 1, 104: 1 },
    taskClaimed: { 104: true },
  };
  const goods = {
    id: 41,
    activityID: 4,
    price: 0,
    costItemID: 0,
    paymentType: 0,
    limit: 1,
    relation: 0,
    merchandise: [row],
  };
  const config = {
    ModuleConf: {
      10137: {
        condition: [
          { type: 1, value: 4001 },
          { type: 32, value: 0 },
        ],
      },
    },
    ConstantConf: { evoTowerEnergyMax: 10, evoTowerEnergyUp: 1800 },
    EvoTowerScheduleConf: { 20: season },
    EvoTowerReward: { 1: { id: 1 }, 2: { id: 2 } },
    EvoTowerTaskConf: Object.fromEntries(
      [3, 6, 10, 5, 10, 10, 10, 10, 5].map((taskPara, i) => [
        i + 1,
        { Id: i + 1, evoTowerTaskType: i < 3 ? 1 : 2, taskPara },
      ]),
    ),
    ActMergeProgressConf: {
      251212201: {
        id: 251212201,
        actId: 251212,
        mergeItemId: 2,
        reward: [row],
      },
      251212202: {
        id: 251212202,
        actId: 251212,
        mergeItemId: 3,
        reward: [row],
      },
    },
    ActMergeBoardConf: { 251212: { actId: 251212, actMergeFestivalType: 1 } },
    ActFestivalConf: {
      1: { id: 1, actType: 9, battlePassType: 1, ...window },
      4: { id: 4, actType: 4, ...window },
      5: { id: 5, actType: 5, ...window },
    },
    BattlePassMissionConf: Object.fromEntries(
      [1, 0, 2, 1, 1].map((periodType, i) => [
        101 + i,
        { id: 101 + i, actId: 1, periodType, completeValue: 1, expPoints: 100 },
      ]),
    ),
    BattlePassConf: {
      1: { id: 1, actId: 1, level: 1, exp: 200, freeReward: [row] },
    },
    ActMerchandiseConf: { 41: goods },
    CardConf: {
      4001: { id: 4001, activityID: 11, cardDay: 7, cardRewardDaily: [row] },
      4002: { id: 4002, activityID: 11, cardDay: 30, cardRewardDaily: [row] },
    },
    MissionConf: {
      1: { id: 1, actId: 5, missionType: 1, missionNum: 80 },
      2: { id: 2, actId: 5, missionType: 2, missionNum: 100 },
    },
    NightMare: { 1: { id: 1, useItem: 5054 }, 9: { id: 9, useItem: 37009 } },
    NightMareMonster: {
      1: { bossId: 1, hidden: 0, unlockSeason: 3, weekReward: [row] },
      2: { bossId: 2, hidden: 0, unlockSeason: 3, weekReward: [row] },
      11: { bossId: 11, hidden: 1, unlockSeason: 7, weekReward: [row] },
      12: { bossId: 12, hidden: 0, unlockSeason: 7, weekReward: [row] },
    },
  };
  const board = {
    actId: 251212,
    actType: 1,
    taskMap: { 251212201: 1, 251212202: 1 },
    taskClaimMap: { 251212202: 1 },
    freeEnergy: 1,
  };
  const tower = {
    scheduleId: 20,
    roleId: 21,
    towerId: 0,
    energy: 7,
    rewardTowerId: 0,
    taskMap: { 261225: { 1: 3 } },
    taskClaimMap: {},
    legionTaskMap: {},
    legionTaskClaimMap: {},
  };
  const activity = {
    warOrderActivityInfo: { 1: pass },
    commonActivityInfo: { 4: {}, 5: { task: { 1: 80, 2: 40 } } },
  };
  const role = {
    roleId: 21,
    season: 3,
    level: 5000,
    levelId: 8000,
    items: {
      1001: { quantity: 1 },
      5054: { quantity: 3 },
      37009: { quantity: 1 },
    },
    cardTime: {},
  };
  const writes = [];
  const reads = [];
  const reserved = new Set();
  const ctx = {
    role,
    roleId: "21",
    now: () => start,
    config,
    battleVersion: 240528,
    plan: { tasks: ["evo-fight", "evo-tower-rewards"] },
    reserve: (key, amount, max) => {
      assert.equal(amount, 1);
      assert.equal(max, 1);
      if (reserved.has(key)) return false;
      reserved.add(key);
      return true;
    },
    readRole: async () => structuredClone(role),
    loadConfig: async () => config,
    read: async (cmd, args, guard) => {
      guard?.();
      reads.push(cmd);
      if (cmd === "mergebox_getinfo")
        return { mergeBox: structuredClone(board) };
      if (cmd === "evotower_getinfo")
        return { evoTower: structuredClone(tower) };
      if (["activity_get", "activity_warorderget"].includes(cmd))
        return { activity: structuredClone(activity) };
      throw new Error(cmd);
    },
    write: async (cmd, args, guard) => {
      guard?.();
      writes.push([cmd, args]);
      if (cmd === "activity_warordertaskclaim")
        pass.taskClaimed[args.missionId] = true;
      else if (cmd === "mergebox_claimmergeprogress")
        board.taskClaimMap[args.taskId] = true;
      else if (
        cmd === "activity_warorderrewardclaim" ||
        cmd === "activity_commonbuygoods"
      ) {
        role.items[1001].quantity += 2;
        return { reward: [row] };
      } else if (cmd === "card_claimreward")
        role.cardTime[args.cardId].lastClaimTime = start / 1000;
      else if (cmd === "evotower_readyfight")
        return { battleData: { result: { isWin: false } } };
      else if (cmd === "evotower_fight") {
        tower.energy--;
        tower.towerId += args.winNum;
      } else if (cmd === "evotower_claimreward") tower.rewardTowerId++;
      else throw new Error(cmd);
      return {};
    },
  };
  return {
    ctx,
    role,
    config,
    pass,
    goods,
    board,
    tower,
    activity,
    reads,
    writes,
    run: (id) => runMoreEvents(id, { ...ctx, role: structuredClone(role) }),
  };
}

test("A08/A09 待领奖给出各自截止时间，已过期或跨日的回读不能成为可领奖", async () => {
  for (const entry of [
    ...createPeriodicActivityTasks(),
    ...createPeriodicResourceTasks(),
  ].filter((t) => ["weird-tower-free", "weird-tower-tasks"].includes(t.id))) {
    const f = fixture();
    f.ctx.inspectOnly = true;
    const res = await entry.run(f.ctx);
    assert.equal(res.status, "claimable");
    assert.equal(res.until, end);
    const read = f.ctx.read;
    f.ctx.read = async (...args) => {
      const result = await read(...args);
      f.ctx.now = () => end;
      return result;
    };
    assert.equal((await entry.run(f.ctx)).status, "deferred");
    assert.equal(f.writes.length, 0);
  }
});
test("A08/A09 限流即停止并透传原错误", async () => {
  for (const entry of [
    ...createPeriodicActivityTasks(),
    ...createPeriodicResourceTasks(),
  ].filter((t) => ["weird-tower-free", "weird-tower-tasks"].includes(t.id))) {
    const f = fixture();
    const expected = error();
    f.ctx.write = async () => {
      throw expected;
    };
    await assert.rejects(entry.run(f.ctx), (e) => e === expected);
  }
});
test("A08/A09 同一赛期内也要核对游戏日和角色身份", async () => {
  for (const entry of [
    ...createPeriodicActivityTasks(),
    ...createPeriodicResourceTasks(),
  ].filter((t) => ["weird-tower-free", "weird-tower-tasks"].includes(t.id))) {
    for (const stale of ["date", "role"]) {
      const f = fixture();
      const next = end + 86400000;
      f.config.EvoTowerScheduleConf[20] = {
        ...season,
        evoGachaEnd: next / 1000,
        evoTowerEnd: next / 1000,
      };
      const read = f.ctx.read;
      f.ctx.read = async (...args) => {
        const result = await read(...args);
        if (stale === "date") f.ctx.now = () => next - 100;
        else (result.evoTower ?? result.mergeBox).roleId = 77;
        return result;
      };
      assert.equal((await entry.run(f.ctx)).status, "deferred", entry.id);
      assert.equal(f.writes.length, 0);
    }
  }
});
test("通行证只领本活动当日和本期已达标任务，独立领取等级物品", async () => {
  const f = fixture();
  const res = await f.run("pass-daily");
  assert.equal(res.status, "completed");
  assert.deepEqual(f.writes, [
    ["activity_warordertaskclaim", { actId: 1, missionId: 101 }],
    ["activity_warordertaskclaim", { actId: 1, missionId: 102 }],
    ["activity_warorderrewardclaim", { actId: 1 }],
  ]);
  assert.equal(
    f.reads.filter((c) => c === "activity_warorderget").length >= 3,
    true,
  );
  await f.run("pass-daily");
  assert.equal(f.writes.length, 3);
});
test("通行证资格、时段、日标记和回读必须有效", async () => {
  for (const change of [
    (f) => delete f.activity.warOrderActivityInfo[1],
    (f) => (f.ctx.now = () => end),
    (f) => (f.pass.dailyTime -= 86400),
    (f) => delete f.pass.taskClaimed,
    (f) => (f.config.ActFestivalConf[1].actType = 4),
  ]) {
    const f = fixture();
    change(f);
    await f.run("pass-daily");
    assert.equal(f.writes.length, 0);
  }
  const f = fixture();
  f.ctx.write = async (cmd) => {
    f.writes.push(cmd);
    return {};
  };
  assert.equal((await f.run("pass-daily")).status, "deferred");
  assert.deepEqual(f.writes, ["activity_warordertaskclaim"]);
});
test("读模式不发任何奖励或战斗命令", async () => {
  for (const id of [
    "pass-daily",
    "merge-rewards",
    "free-events",
    "weekly-rewards",
    "nightmare-rewards",
    "evo-fight",
  ]) {
    const f = fixture();
    f.ctx.inspectOnly = true;
    const res = await f.run(id);
    assert.ok(res.reason);
    assert.equal(f.writes.length, 0, id);
    if (["pass-daily", "merge-rewards"].includes(id)) {
      assert.equal(res.status, "claimable");
      assert.equal(res.until, end);
    }
  }
});
test("寻宝按同棋盘配置任务键领已合成档，不动道具；回读须同一棋盘", async () => {
  const f = fixture();
  f.board.taskMap[999] = 1;
  assert.equal((await f.run("merge-rewards")).status, "completed");
  assert.deepEqual(f.writes, [
    ["mergebox_claimmergeprogress", { actType: 1, taskId: 251212201 }],
  ]);
  assert.equal((await f.run("merge-rewards")).status, "skipped");
  const g = fixture();
  g.ctx.write = async () => {
    g.board.actId = 1;
    g.board.taskClaimMap[251212201] = true;
  };
  assert.equal((await g.run("merge-rewards")).status, "deferred");
  const h = fixture();
  delete h.board.taskClaimMap;
  assert.equal((await h.run("merge-rewards")).status, "deferred");
  assert.equal(h.writes.length, 0);
  for (const mutate of [
    (x) => (x.board.scheduleId = 21),
    (x) => (x.board.roleId = 777),
    (x) => (x.config.ActMergeBoardConf[251212].actMergeFestivalType = 2),
  ]) {
    const x = fixture();
    mutate(x);
    assert.equal((await x.run("merge-rewards")).status, "deferred");
    assert.equal(x.writes.length, 0);
  }
});
test("活动奖励与变异塔在发送前等待期间过期，不能触发写入", async () => {
  for (const id of [
    "pass-daily",
    "merge-rewards",
    "free-events",
    "evo-fight",
  ]) {
    const f = fixture();
    let now = start;
    f.ctx.now = () => now;
    const send = f.ctx.write;
    f.ctx.write = async (...args) => {
      now = end;
      return send(...args);
    };
    const res = await f.run(id);
    assert.equal(res.status, "deferred", id);
    assert.equal(f.writes.length, 0, id);
  }
});
test("免费活动按当前角色与零价单件领取，拒绝付费商品、补签、抽奖和过期卡", async () => {
  const f = fixture();
  Object.assign(f.role.cardTime, {
    4001: { endTime: start / 1000 + 300, lastClaimTime: 0 },
    4002: { endTime: start / 1000 - 1, lastClaimTime: 0 },
  });
  const res = await f.run("free-events");
  assert.equal(res.status, "completed");
  assert.deepEqual(f.writes.map(([c]) => c).sort(), [
    "activity_commonbuygoods",
    "card_claimreward",
  ]);
  assert.equal(
    f.writes.find(([c]) => c === "card_claimreward")[1].cardId,
    4001,
  );
  await f.run("free-events");
  assert.equal(f.writes.length, 2);
  for (const field of [
    "price",
    "costItemID",
    "paymentType",
    "relation",
    "limit",
  ]) {
    const g = fixture();
    g.goods[field] = 2;
    await g.run("free-events");
    assert.equal(g.writes.length, 0);
  }
  const h = fixture();
  delete h.activity.commonActivityInfo[4];
  await h.run("free-events");
  assert.equal(h.writes.length, 0);
});
test("轮换周和十殿只核对可验证的进度，不消费枕头、不声称到账", async () => {
  const f = fixture();
  const r = await f.run("weekly-rewards");
  assert.match(r.reason, /招募.*80/);
  assert.match(r.reason, /宝箱.*40/);
  const n = await f.run("nightmare-rewards");
  assert.match(n.reason, /美梦.*3/);
  assert.match(n.reason, /2 个首领/);
  f.role.season = 7;
  assert.match((await f.run("nightmare-rewards")).reason, /3 个首领/);
  f.role.season = 2;
  assert.equal((await f.run("nightmare-rewards")).status, "skipped");
  assert.equal(f.writes.length, 0);
});
test("免费卡缺失或错误的时间戳不能代领，不影响单独核验的零价礼包", async () => {
  for (const card of [
    { endTime: end, lastClaimTime: 0 },
    { endTime: end / 1000, lastClaimTime: (start + 60000) / 1000 },
    { lastClaimTime: 0 },
  ]) {
    const f = fixture();
    f.role.cardTime[4001] = card;
    const res = await f.run("free-events");
    assert.deepEqual(f.writes, [["activity_commonbuygoods", { goodsId: 41 }]]);
    assert.match(res.reason, /核实领取 1 项/);
    assert.match(res.reason, /卡.*待确认/);
  }
});
test("免费商品回执与库存变化缺一不可，领取不确定时本日不能重复", async () => {
  for (const missing of ["reply", "inventory"]) {
    const f = fixture();
    const send = f.ctx.write;
    f.ctx.write = async (...args) => {
      const reply = await send(...args);
      if (missing === "inventory") f.role.items[1001].quantity -= 2;
      return missing === "reply" ? {} : reply;
    };
    assert.equal((await f.run("free-events")).status, "deferred");
    await f.run("free-events");
    assert.equal(f.writes.length, 1);
  }
});
test("变异塔逐战结算真实胜负，每五战让出队列", async () => {
  const f = fixture();
  let turns = 0;
  f.ctx.yieldTurn = async () => {
    turns++;
    return true;
  };
  const res = await f.run("evo-fight");
  assert.equal(res.status, "completed");
  assert.equal(res.tower.energy, 0);
  assert.equal(turns, 1);
  assert.equal(f.writes.filter(([cmd]) => cmd === "evotower_fight").length, 7);
  for (const [cmd, args] of f.writes.filter(
    ([cmd]) => cmd === "evotower_fight",
  ))
    assert.deepEqual(args, { battleNum: 1, winNum: 0 }, cmd);
});
test("变异塔单次获胜达到整章，仅按授权领取；不得购买、换阵或猜测胜负", async () => {
  const f = fixture();
  Object.assign(f.tower, { towerId: 9, energy: 1 });
  const send = f.ctx.write;
  f.ctx.write = async (...args) => {
    const reply = await send(...args);
    if (args[0] === "evotower_readyfight") reply.battleData.result.isWin = true;
    return reply;
  };
  const res = await f.run("evo-fight");
  assert.equal(res.status, "completed");
  assert.deepEqual(f.writes, [
    ["evotower_readyfight", {}],
    ["evotower_fight", { battleNum: 1, winNum: 1 }],
    ["evotower_claimreward", {}],
  ]);
  const g = fixture();
  g.ctx.write = async (cmd) => {
    g.writes.push(cmd);
    return { battleData: { result: {} } };
  };
  assert.equal((await g.run("evo-fight")).status, "deferred");
  assert.deepEqual(g.writes, ["evotower_readyfight"]);
});
test("变异塔未授权、无鱼干、待领章奖无领奖授权、赛期或角色不符时不出战", async () => {
  for (const change of [
    (f) => (f.ctx.plan.tasks = []),
    (f) => (f.tower.energy = 0),
    (f) => {
      f.ctx.plan.tasks = ["evo-fight"];
      f.tower.towerId = 10;
    },
    (f) => (f.tower.roleId = 22),
    (f) => (f.tower.scheduleId = 21),
    (f) => (f.ctx.now = () => end),
    (f) => (f.role.levelId = 4000),
  ]) {
    const f = fixture();
    change(f);
    await f.run("evo-fight");
    assert.equal(f.writes.length, 0);
  }
});
test("变异塔只按实际回读使用整章补给的鱼干，进度持续上报", async () => {
  for (const grant of ["evotower_fight", "evotower_claimreward"]) {
    const f = fixture();
    Object.assign(f.tower, { towerId: 9, energy: 1 });
    const send = f.ctx.write;
    const updates = [];
    f.ctx.onProgress = (tower, note) => updates.push({ tower, note });
    let granted = false;
    f.ctx.write = async (...args) => {
      const reply = await send(...args);
      if (args[0] === "evotower_readyfight")
        reply.battleData.result.isWin = !granted;
      if (args[0] === grant && !granted) {
        f.tower.energy += 10;
        granted = true;
      }
      return reply;
    };
    const res = await f.run("evo-fight");
    assert.equal(res.status, "completed");
    assert.deepEqual(res.tower, {
      cleared: 10,
      energy: 0,
      pending: 0,
      total: 20,
    });
    assert.equal(updates.length, 12);
    assert.deepEqual(updates.at(-1).tower, res.tower);
    assert.match(updates.at(-1).note, /11 场，通过 1 层/);
  }
});
test("准备回执所属角色、版本或赛期不符，不发结算", async () => {
  for (const patch of [
    { evoTower: { roleId: 22 } },
    { evoTower: { scheduleId: 21 } },
    { battleData: { version: 7, result: { isWin: true } } },
  ]) {
    const f = fixture();
    f.ctx.write = async (cmd) => {
      f.writes.push(cmd);
      return { battleData: { result: { isWin: true } }, ...patch };
    };
    assert.equal((await f.run("evo-fight")).status, "deferred");
    assert.deepEqual(f.writes, ["evotower_readyfight"]);
  }
});
test("变异塔未确认扣鱼干或轮转后进度变更即停，操作过快透传", async () => {
  const f = fixture();
  const send = f.ctx.write;
  f.ctx.write = async (...args) => {
    const r = await send(...args);
    if (args[0] === "evotower_fight") f.tower.energy++;
    return r;
  };
  assert.equal((await f.run("evo-fight")).status, "deferred");
  assert.equal(f.writes.length, 2);
  const g = fixture();
  g.ctx.yieldTurn = async () => {
    g.tower.energy++;
    return true;
  };
  assert.equal((await g.run("evo-fight")).status, "deferred");
  assert.equal(g.writes.length, 10);
  const h = fixture();
  h.ctx.write = async () => {
    throw error();
  };
  await assert.rejects(h.run("evo-fight"), { gameCode: 200400 });
});

test("重新核对时章奖已被其它会话领取，不计入本轮也不再挑战", async () => {
  const f = fixture();
  f.tower.towerId = 10;
  const read = f.ctx.read;
  f.ctx.read = async (...args) => {
    if (f.reads.length) f.tower.rewardTowerId = 1;
    return read(...args);
  };
  const res = await f.run("evo-fight");
  assert.equal(res.status, "deferred");
  assert.equal(f.writes.length, 0);
  assert.doesNotMatch(res.reason, /领取 1 份/);
});

test("变异塔兼容顶层胜负，冲突或格式异常的回执不结算", async () => {
  for (const [reply, win] of [
    [{ isWin: true }, 1],
    [{ isWin: false }, 0],
    [{ isWin: false, battleData: { result: { isWin: true } } }],
    [{ isWin: 1, battleData: { result: { isWin: true } } }],
    [{ isWin: true, roleId: 999 }],
    [{ isWin: false, scheduleId: 999 }],
  ]) {
    const f = fixture();
    f.tower.energy = 1;
    const send = f.ctx.write;
    f.ctx.write = async (...args) => {
      const result = await send(...args);
      return args[0] === "evotower_readyfight" ? reply : result;
    };
    const res = await f.run("evo-fight");
    assert.equal(res.status, win === undefined ? "deferred" : "completed");
    assert.deepEqual(
      f.writes.slice(1),
      win === undefined
        ? []
        : [["evotower_fight", { battleNum: 1, winNum: win }]],
    );
  }
});

test("变异塔结算后首次读到旧快照时只补读一次，不重复开战", async () => {
  const f = fixture();
  f.tower.energy = 1;
  const initial = structuredClone(f.tower);
  const read = f.ctx.read;
  f.ctx.read = async (...args) => {
    const reply = await read(...args);
    return f.reads.length === 2 ? { evoTower: initial } : reply;
  };
  const res = await f.run("evo-fight");
  assert.equal(res.status, "completed");
  assert.equal(res.tower.energy, 0);
  assert.equal(f.reads.length, 3);
  assert.equal(f.writes.length, 2);
});

test("变异塔多章补给逐份核对，按本轮实际领取数报告，前台场次上限保留补给", async () => {
  const f = fixture();
  f.ctx.config.EvoTowerReward[3] = { id: 3 };
  Object.assign(f.tower, { towerId: 23, rewardTowerId: 0, energy: 0 });
  const write = f.ctx.write;
  f.ctx.write = async (...args) => {
    const reply = await write(...args);
    if (args[0] === "evotower_claimreward") f.tower.energy += 10;
    return reply;
  };
  f.ctx.maxFights = 1;
  const completed = [];
  f.ctx.afterFight = async (n) => completed.push(n);
  const result = await f.run("evo-fight");
  assert.equal(result.status, "completed");
  assert.equal(result.tower.energy, 19);
  assert.deepEqual(completed, [1]);
  assert.match(result.reason, /领取 2 份章奖/);
  assert.deepEqual(
    f.writes.map(([cmd]) => cmd),
    [
      "evotower_claimreward",
      "evotower_claimreward",
      "evotower_readyfight",
      "evotower_fight",
    ],
  );
});

test("变异塔补给异常或待领两章中一章在核验前被领，停止后续写入", async () => {
  for (const action of ["other", "gain"]) {
    const f = fixture();
    Object.assign(f.tower, { towerId: 20, rewardTowerId: 0, energy: 0 });
    const read = f.ctx.read;
    f.ctx.read = async (...args) => {
      if (action === "other" && f.reads.length === 1) f.tower.rewardTowerId++;
      return read(...args);
    };
    const write = f.ctx.write;
    f.ctx.write = async (...args) => {
      const result = await write(...args);
      f.tower.energy += 20;
      return result;
    };
    const result = await f.run("evo-fight");
    assert.equal(result.status, "deferred");
    assert.doesNotMatch(result.reason, /领取 2 份章奖/);
    assert.equal(f.writes.length, action === "other" ? 0 : 1);
    if (action === "gain")
      assert.match(result.reason, /领取 1 份章奖.*补给待核实/);
  }
});
