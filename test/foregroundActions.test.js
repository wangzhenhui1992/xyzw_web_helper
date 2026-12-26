import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { computed, ref } from "vue";
import { openByPoints, planBoxPoints } from "../src/utils/batch/boxPoints.js";
import { createTasksArena } from "../src/utils/batch/tasksArena.js";
import { climbEvoTower } from "../src/utils/foregroundEvoFight.js";
import { activityOpen, monthInfo } from "../src/utils/gameWindows.js";
import { monthlyProgress, topUpMonthly } from "../src/utils/monthlyTopUp.js";
import { roleOperation } from "../src/utils/roleOperation.js";

const time = Date.parse("2026-11-15T12:00+08:00");
const openTime = Date.parse("2026-11-01T00:00+08:00") / 1000;
const sleep = async () => {};
const tokenId = "A";
function fixture(handle) {
  const role = {
    roleId: 123,
    levelId: 4001,
    level: 6000,
    items: { 1007: { quantity: 3 }, 1011: { quantity: 30 } },
  };
  const state = { team: 1, stopped: false, time };
  const calls = [];
  const tokenStore = {
    closeWebSocketConnection() {},
    setBattleVersion() {},
    async sendMessageWithPromise(id, cmd, params) {
      assert.equal(id, tokenId);
      calls.push({ cmd, params });
      if (cmd === "fight_startlevel") return { battleData: { version: 123 } };
      if (cmd === "role_getroleinfo") return { role: structuredClone(role) };
      if (cmd === "presetteam_getinfo")
        return { presetTeamInfo: { useTeamId: state.team } };
      if (cmd === "presetteam_saveteam") state.team = params.teamId;
      return handle(cmd, params, state, role) ?? {};
    },
  };
  const opts = {
    tokenId,
    tokenStore,
    role,
    roleId: 123,
    stopped: () => state.stopped,
    now: () => state.time,
    sleep,
  };
  return {
    ...opts,
    state,
    calls,
    operation: roleOperation(opts),
    sent: (cmd) => calls.filter((c) => c.cmd === cmd).map((c) => c.params),
  };
}
const fish = (n) => ({
  activity: { myMonthInfo: { 2: { openTime, num: n } } },
});
const arena = (n) => ({ activity: { myArenaInfo: { openTime, num: n } } });
test("月度进度只接受同角色、本月、已到期的有效计数", () => {
  for (const state of [
    null,
    { num: 4 },
    { openTime, num: -1 },
    { openTime: openTime - 1, num: 1 },
    { openTime: time / 1000 + 1, num: 0 },
    { roleId: 999, openTime, num: 1 },
  ]) {
    assert.equal(
      monthlyProgress({ myArenaInfo: state }, "arena", time, 123),
      null,
    );
  }
  assert.deepEqual(monthlyProgress(arena(0).activity, "arena", time, 123), {
    openTime,
    num: 0,
  });
});
test("月度补齐缺失初始进度、回读缺失、倒退或换期时不扩大补齐数量", async () => {
  for (const type of ["fish", "arena"]) {
    const f = fixture(() => ({ activity: {} }));
    await assert.rejects(
      topUpMonthly({ ...f, type, formation: 2 }),
      /月度进度/,
    );
    assert.deepEqual(
      f.calls.map((c) => c.cmd),
      ["activity_get"],
    );
  }
  for (const after of [
    { activity: {} },
    fish(158),
    fish(159),
    fish(161),
    { activity: { myMonthInfo: { 2: { openTime: openTime + 1, num: 160 } } } },
  ]) {
    let n = 0;
    const f = fixture((cmd) =>
      cmd === "activity_get" ? (n++ ? after : fish(159)) : {},
    );
    await assert.rejects(topUpMonthly({ ...f, type: "fish" }), /月度进度/);
    assert.deepEqual(
      f.sent("artifact_lottery").map((p) => p.lotteryNumber),
      [1],
    );
  }
});
test("钓鱼按北京时间逐批核实，含免费次数时仍不超初始缺口", async () => {
  let current = 145;
  const f = fixture((cmd, p) => {
    if (cmd === "activity_get") return fish(current);
    if (cmd === "artifact_lottery") current += p.lotteryNumber;
  });
  f.role.statisticsTime = { "artifact:normal:lottery:time": 0 };
  const out = await topUpMonthly({ ...f, type: "fish" });
  assert.equal(out.status, "completed");
  assert.deepEqual(
    f.sent("artifact_lottery").map((p) => p.lotteryNumber),
    [1, 1, 1, 10, 2],
  );
  assert.equal(current, 160);
  await assert.rejects(
    topUpMonthly({ ...f, type: "fish", previous: { openTime, num: 190 } }),
    /刷新/,
  );
});
test("竞技场达标和门票不足无需切阵，空目标或查询超时停止整轮并还原", async () => {
  for (const reason of [
    "done",
    "no-ticket",
    "empty",
    "timeout",
    "no-progress",
    "stop",
    "other",
  ]) {
    const f = fixture((cmd, p, s) => {
      if (cmd === "activity_get") return arena(reason === "done" ? 240 : 1);
      if (cmd === "arena_getareatarget") {
        if (reason === "timeout") throw new Error("timeout");
        if (reason === "stop") s.stopped = true;
        if (reason === "other") s.team = 3;
        if (reason === "no-progress") return { roleId: 2 };
      }
    });
    if (reason === "no-ticket") f.role.items[1007].quantity = 0;
    const run = topUpMonthly({ ...f, type: "arena", formation: 2 });
    if (["done", "no-ticket"].includes(reason)) {
      assert.equal(
        (await run).status,
        reason === "done" ? "completed" : "pending",
      );
      assert.equal(f.sent("presetteam_saveteam").length, 0);
    } else {
      await assert.rejects(run, /timeout|目标|停止|进度/);
      assert.equal(f.sent("arena_getareatarget").length, 1);
      assert.equal(
        f.sent("fight_startareaarena").length,
        reason === "no-progress" ? 1 : 0,
      );
      assert.equal(f.state.team, reason === "other" ? 3 : 1);
      assert.deepEqual(
        f.sent("presetteam_saveteam").map((p) => p.teamId),
        reason === "other" ? [2] : [2, 1],
      );
    }
  }
});
test("竞技场进度按回读增长补齐，游戏日或连接切换后不再出战", async () => {
  for (const mode of ["normal", "day", "socket"]) {
    let score = 117;
    const f = fixture((cmd, p, s) => {
      if (cmd === "activity_get") return arena(score);
      if (cmd === "arena_getareatarget") {
        if (mode === "day") s.time += 86400000;
        if (mode === "socket")
          f.tokenStore.wsConnections = { A: { client: {} } };
        return { roleId: 2 };
      }
      if (cmd === "fight_startareaarena") score += score === 117 ? 1 : 2;
    });
    const run = topUpMonthly({ ...f, type: "arena" });
    if (mode === "normal") assert.equal((await run).status, "completed");
    else await assert.rejects(run, /连接|游戏日/);
    assert.equal(
      f.sent("fight_startareaarena").length,
      mode === "normal" ? 2 : 0,
    );
  }
});
test("批量月度入口缺少数据时保留待核实、释放连接，绝不执行补齐", async () => {
  const f = fixture(() => ({ activity: {} }));
  const value = (value) => ({ value });
  const tokenStatus = value({});
  let releases = 0;
  const tasks = createTasksArena({
    ...f,
    selectedTokens: value(["A"]),
    tokens: value([{ id: "A", name: "A", roleId: 123 }]),
    tokenStatus,
    isRunning: value(false),
    shouldStop: value(false),
    currentRunningTokenId: value(""),
    delayConfig: {},
    currentSettings: { arenaFormation: 2 },
    ensureConnection() {},
    releaseConnectionSlot() {
      releases++;
    },
    addLog() {},
  });
  await tasks.batchTopUpArena();
  assert.equal(tokenStatus.value.A, "pending");
  await tasks.batchTopUpFish();
  assert.equal(tokenStatus.value.A, "pending");
  assert.equal(releases, 2);
  for (const cmd of [
    "fight_startlevel",
    "artifact_lottery",
    "fight_startareaarena",
    "presetteam_saveteam",
  ])
    assert.equal(f.sent(cmd).length, 0);
});
const config = {
  EvoTowerScheduleConf: {
    1: {
      id: 1,
      evoTowerStart: time / 1000 - 60,
      evoTowerEnd: time / 1000 + 60,
      evoGachaStart: time / 1000 - 60,
      evoGachaEnd: time / 1000 + 3600,
    },
  },
  ModuleConf: {
    10137: {
      condition: [
        { type: 1, value: 4001 },
        { type: 32, value: 0 },
      ],
    },
  },
  ConstantConf: { evoTowerEnergyMax: 10, evoTowerEnergyUp: 1800 },
  EvoTowerReward: { 1: { id: 1 } },
  EvoTowerTaskConf: Array.from({ length: 9 }, (_, i) => ({
    Id: i + 1,
    evoTowerTaskType: i < 3 ? 1 : 2,
    taskPara: 10,
  })),
};
test("前台怪异塔按本场战报提交胜负并遵守上限，错误或不明回执不结算", async () => {
  for (const mode of [
    "win",
    "loss",
    "timeout",
    "none",
    "version",
    "conflict",
    "role",
    "schedule",
    "stop",
    "stale",
  ]) {
    const tower = {
      towerId: 0,
      rewardTowerId: 0,
      energy: 3,
      roleId: 123,
      scheduleId: 1,
      taskMap: {},
      taskClaimMap: {},
    };
    const f = fixture((cmd, p, s) => {
      if (cmd === "evotower_getinfo")
        return { evoTower: structuredClone(tower) };
      if (cmd === "evotower_readyfight") {
        if (mode === "timeout") throw new Error("timeout");
        if (mode === "none") return {};
        if (mode === "stop") s.stopped = true;
        return {
          roleId: mode === "role" ? 999 : 123,
          scheduleId: mode === "schedule" ? 999 : 1,
          isWin: mode !== "loss",
          battleData: {
            version: mode === "version" ? 321 : 123,
            result: { isWin: mode !== "loss" && mode !== "conflict" },
          },
        };
      }
      if (cmd === "evotower_fight" && mode !== "stale") {
        tower.towerId += p.winNum;
        tower.energy--;
      }
    });
    const run = climbEvoTower({ ...f, config, maxFights: 1, formation: 2 });
    if (mode === "timeout" || mode === "stop")
      await assert.rejects(run, /timeout|停止/);
    else
      assert.equal(
        (await run).status,
        ["win", "loss"].includes(mode) ? "completed" : "deferred",
        mode,
      );
    assert.equal(f.state.team, 1);
    assert.deepEqual(
      f.sent("evotower_fight").map((p) => p.winNum),
      mode === "loss" ? [0] : ["win", "stale"].includes(mode) ? [1] : [],
      mode,
    );
    assert.equal(f.sent("evotower_readyfight").length, 1);
  }
});
test("前台计划的已确认上限随计划保存，旧计划和更改过的上限拒绝自动执行", async () => {
  const src = readFileSync(
    new URL("../src/views/BatchDailyTasks.vue", import.meta.url),
    "utf8",
  );
  const block = (a, b) =>
    src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const selected = { value: [] };
  const runs = [];
  const errors = [];
  const api = runInNewContext(
    `${block("function scopeOf", "function capturePlan") + block("async function executeScheduledTask", "// 注: boxTypeOptions")};({scopeOf,executeScheduledTask})`,
    {
      capturePlan: (task) => ({
        towerLimit: task.towerLimit,
        batch: {},
        roles: [],
        steps: ["climbWeirdTower"],
      }),
      executingTaskIds: { value: [] },
      scheduledTasks: selected,
      dispatchPlan: (p) => runs.push(p.towerLimit),
      planError: (e) => errors.push(e),
    },
  );
  const task = { id: 1, towerLimit: 1 };
  selected.value.push(task);
  await api.executeScheduledTask(task);
  task.approved = api.scopeOf({
    towerLimit: 1,
    batch: {},
    roles: [],
    steps: ["climbWeirdTower"],
  });
  await api.executeScheduledTask(task);
  task.towerLimit = 100;
  await api.executeScheduledTask(task);
  assert.deepEqual(runs, [1]);
  assert.equal(errors.length, 2);
});
test("同一页面随北京时间更新竞技场和怪异塔窗口，寻宝可晚于爬塔结束", () => {
  const at = ref(Date.parse("2026-12-25T05:59:00+08:00"));
  const arena = computed(() => activityOpen("batchTopUpArena", at.value));
  const tower = computed(() => activityOpen("climbWeirdTower", at.value));
  assert.equal(arena.value, false);
  at.value += 120000;
  assert.equal(arena.value, true);
  assert.equal(tower.value, false);
  at.value = Date.parse("2026-12-25T12:20:00+08:00");
  assert.equal(tower.value, true);
  assert.equal(activityOpen("climbWeirdTower", time + 60000, config), false);
  assert.equal(
    activityOpen("batchClaimFreeEnergy", time + 60000, config),
    true,
  );
  assert.equal(
    activityOpen("batchTopUpArena", Date.parse("2026-12-25T22:00:00+08:00")),
    false,
  );
  assert.deepEqual(monthInfo(Date.parse("2028-02-29T00:00:00+08:00")), {
    day: 29,
    days: 29,
  });
});
test("积分开箱预留木箱并组合剩余缺口，开箱后按真实库存扣减核对", async () => {
  for (const stale of [false, true]) {
    const f = fixture((cmd, p, s, role) => {
      if (cmd === "item_openbox" && !stale)
        role.items[p.itemId].quantity -= p.number;
    });
    f.role.items = { 2001: { quantity: 300 }, 2002: { quantity: 10 } };
    const run = openByPoints({ ...f, target: 200, delay: 0 });
    if (stale) {
      await assert.rejects(run, /扣减未确认/);
      assert.equal(f.sent("item_openbox").length, 1);
    } else {
      assert.equal(await run, 200);
      assert.equal(f.role.items[2001].quantity, 200);
      assert.equal(f.role.items[2002].quantity, 0);
    }
  }
  assert.throws(
    () => planBoxPoints({ 2001: { quantity: 201 }, 2003: { quantity: 5 } }, 10),
    /无法精确/,
  );
  assert.deepEqual(
    planBoxPoints(
      {
        2001: { quantity: 210 },
        2002: { quantity: 1 },
        2003: { quantity: 1 },
        2004: { quantity: 1 },
      },
      90,
    ).map((v) => v.count),
    [10, 1, 1, 1],
  );
});
