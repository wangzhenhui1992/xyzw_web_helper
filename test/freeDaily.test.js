import assert from "node:assert/strict";
import test from "node:test";
import { runFreeDaily } from "../src/tasks/freeDaily.js";
import { dreamSelectionSkipReason } from "../src/utils/dailyTaskState.js";

const day = Date.parse("2026-12-23T00:00:00+08:00") / 1000; // 周三
const fish = "artifact:normal:lottery:time";

function fixture() {
  const now = day + 3600;
  const role = {
    roleId: 88,
    levelId: 1001,
    dailyTask: { dailyTime: day, complete: {} },
    legionId: 123,
    statistics: {},
    statisticsTime: {},
    items: { 1011: { quantity: 0 } },
    hangUp: { checkTime: now, lastTime: now - 15, helpFriend: [] },
    bottleHelpers: {
      helperStopTime: now - 1,
      bottleHelper: { 0: { obtainCnt: 1 } },
    },
    study: { beginTime: day - 3 * 86400, maxCorrectNum: 10 },
    dungeon: { beginTime: day, battleTeam: { 0: 107 }, levelId: 15 },
  };
  const questions = Array.from({ length: 10 }, (_, i) => ({
    id: i + 201,
    question: `题${i}`,
    correctOption: (i % 2) + 1,
  }));
  const config = {
    ConstantConf: {
      stayRewardTime: 5,
      bottlehelper_worktime: 8,
      LegionBossEndTime: 84600,
      DailyFreeFishing: 3,
      fishingCommonTicketId: 1011,
      studyDailyChance: 3,
      studyQuestionNum: 10,
      dreamUnlock: [3, 7],
      dreamTime: 172800,
      genieDailyChance: 10,
      PearlGenieWeekLimit: 10,
    },
    BossLoopConfig: { 3: { id: 3, monsters: [9902] } },
    genieConf: Object.fromEntries(
      [1, 2, 3, 4, 5].map((id) => [id, { id, maxLevel: id === 5 ? 10 : 17 }]),
    ),
    LegionBossCostConf: {
      1: { fightId: 1, fightCost: 0 },
      2: { fightId: 2, fightCost: 0 },
      3: { fightId: 3, fightCost: 40 },
    },
    StudyActConf: {
      1: { id: 1, actType: 1, startTime: day - 86400, endTime: day + 86400 },
    },
    StudyConf: Object.fromEntries(questions.map((q) => [q.id, q])),
    StudyRewardConf: Object.fromEntries(
      questions.map((_, i) => [
        i + 1,
        { id: i + 1, actId: 1, periodType: 2, correctNum: i + 1 },
      ]),
    ),
  };
  const monthly = { openTime: day - 86400, num: 20 };
  const calls = [];
  const used = {};
  const ctx = {
    role,
    roleId: "88",
    battleVersion: 55,
    now: () => now * 1000,
    config,
    sleep: async () => {},
    readRole: async () => structuredClone(role),
    async read(cmd, args) {
      assert.equal(cmd, "activity_get");
      assert.deepEqual(args, {});
      return { activity: { myMonthInfo: { 2: { ...monthly } } } };
    },
    reserve(key, amount, max) {
      if ((used[key] ?? 0) + amount > max) return false;
      used[key] = (used[key] ?? 0) + amount;
      return true;
    },
    async write(cmd, params = {}, guard) {
      guard?.();
      calls.push([cmd, params]);
      return this.effect?.(cmd, params) ?? {};
    },
  };
  const run = (id) =>
    runFreeDaily(id, {
      ...ctx,
      role: structuredClone(role),
      write: ctx.write.bind(ctx),
    });
  return { ctx, role, calls, run, questions, now, monthly };
}

test("挂机加钟按四个实时槽位补齐，单次未确认就停止", async () => {
  const { ctx, role, calls, run } = fixture();
  assert.equal((await run("hangup-help")).status, "deferred");
  assert.equal(calls.length, 1);
  ctx.effect = () =>
    role.hangUp.helpFriend.push({
      slot: role.hangUp.helpFriend.length,
      helpTime: 600,
    });
  assert.equal((await run("hangup-help")).status, "completed");
  assert.equal((await run("hangup-help")).status, "skipped");
  assert.equal(calls.length, 5);
  assert.ok(
    calls.every(([cmd, p]) => cmd === "system_mysharecallback" && p.type === 2),
  );
  delete role.hangUp.helpFriend;
  assert.equal((await run("hangup-help")).status, "deferred");
  assert.equal(calls.length, 5);
});

test("持续收挂机不受日常已领奖影响，冷却中不重发", async () => {
  const { ctx, role, run, now, calls } = fixture();
  role.dailyTask.complete[5] = -1;
  ctx.effect = () => {
    role.hangUp.lastTime = now;
  };
  assert.equal((await run("hangup-income")).status, "completed");
  assert.equal((await run("hangup-income")).status, "skipped");
  assert.deepEqual(calls, [["system_claimhangupreward", {}]]);
});

test("盐罐机器人仅到期后启动，运行中不停止，收罐不依赖日常积分", async () => {
  const { ctx, role, run, now, calls } = fixture();
  role.dailyTask.complete[14] = -1;
  ctx.effect = (cmd) => {
    if (cmd === "bottlehelper_start")
      role.bottleHelpers.helperStopTime = now + 28800;
    if (cmd === "bottlehelper_claim") return { reward: [{ value: 1 }] };
  };
  assert.equal((await run("bottle-auto")).status, "completed");
  assert.equal((await run("bottle-auto")).status, "completed");
  assert.deepEqual(calls, [
    ["bottlehelper_start", { bottleType: -1 }],
    ["bottlehelper_claim", {}],
    ["bottlehelper_claim", {}],
  ]);
  delete role.bottleHelpers.helperStopTime;
  assert.equal((await run("bottle-auto")).status, "deferred");
  assert.equal(calls.length, 3);
});

test("持续收罐只在有库存时请求收取，缺失和错误数据不能当作空仓", async () => {
  for (const [warehouse, expected] of [
    [{}, "checked"],
    [{ 2: { obtainCnt: 0 } }, "checked"],
    [{ 1: {} }, "checked"],
    [{ 1: { obtainCnt: null } }, "deferred"],
    [undefined, "deferred"],
    [{ 1: { obtainCnt: -1 } }, "deferred"],
    [{ 1: { obtainCnt: "1" } }, "deferred"],
  ]) {
    const { ctx, role, run, now, calls } = fixture();
    role.bottleHelpers.helperStopTime = now + 500;
    role.bottleHelpers.bottleHelper = warehouse;
    role.dailyTask.complete[14] = -1;
    let refreshed = 0;
    ctx.read = async (cmd, args) => {
      assert.equal(cmd, "bottlehelper_getinfo");
      assert.deepEqual(args, {});
      refreshed++;
      return {};
    };
    const result = await run("bottle-auto");
    assert.equal(result.status, expected);
    assert.equal(refreshed, 1);
    assert.equal(calls.length, 0);
    assert.doesNotMatch(result.reason, /已收取/);
  }
});

test("盐罐收到 2000150 时分开记录启动和收取，回读前后状态且不重试", async () => {
  for (const stage of ["start", "claim"]) {
    const { ctx, role, run, now, calls } = fixture();
    role.dailyTask.complete[14] = -1;
    let reads = 0;
    ctx.readRole = async () => {
      reads++;
      return structuredClone(role);
    };
    ctx.effect = (cmd) => {
      if (cmd === `bottlehelper_${stage}`)
        throw Object.assign(new Error("private"), { gameCode: 2000150 });
      role.bottleHelpers.helperStopTime = now + 28800;
    };
    const outcome = await run("bottle-auto");
    assert.equal(outcome.status, "deferred");
    assert.match(
      outcome.reason,
      stage === "start" ? /启动.*2000150.*停机/ : /收罐.*2000150.*运行中/,
    );
    assert.doesNotMatch(outcome.reason, /private|已收取|暂无|已领/);
    assert.equal(calls.length, stage === "start" ? 1 : 2);
    assert.equal(reads, calls.length);
  }
});

test("盐罐收取被拒后只能核对本次新增日常，不能据此断言奖励到账", async () => {
  const { ctx, role, run, now, calls } = fixture();
  role.bottleHelpers.helperStopTime = now + 28800;
  ctx.effect = () => {
    role.dailyTask.complete[14] = 1;
    throw Object.assign(new Error("game"), { gameCode: 2000150 });
  };
  const outcome = await run("bottle-auto");
  assert.equal(outcome.status, "checked");
  assert.match(outcome.reason, /2000150.*日常.*达标/);
  assert.doesNotMatch(outcome.reason, /到账|已收取/);
  assert.deepEqual(calls, [["bottlehelper_claim", {}]]);
});

test("咸王按轮换出战，不换阵，每日最多发三次，战斗回执缺失立即停止", async () => {
  const { ctx, calls, run } = fixture();
  assert.equal((await run("daily-boss")).status, "deferred");
  assert.equal(calls.length, 1);
  ctx.effect = () => ({ isWin: false });
  await run("daily-boss");
  await run("daily-boss");
  assert.equal(calls.length, 3);
  for (const call of calls)
    assert.deepEqual(call, [
      "fight_startboss",
      { bossId: 9902, battleVersion: 55 },
    ]);
});

test("军团首领仅挑战今日未用的前两次免费次数，逐次回读", async () => {
  const { ctx, role, calls, run } = fixture();
  const key = "legion:boss";
  role.statistics[key] = 4;
  role.statisticsTime[key] = day - 1;
  ctx.effect = () => {
    role.statisticsTime[key] = day;
    role.statistics[key] = calls.length;
  };
  assert.equal((await run("club-boss")).status, "completed");
  assert.equal((await run("club-boss")).status, "skipped");
  assert.deepEqual(calls, [
    ["fight_startlegionboss", { battleVersion: 55 }],
    ["fight_startlegionboss", { battleVersion: 55 }],
  ]);
});

test("首领任务在队列中取消或进入结算期，不会预扣下次补查的挑战次数", async () => {
  for (const id of ["daily-boss", "club-boss"]) {
    const { ctx, run } = fixture();
    let reserved = 0;
    ctx.reserve = () => ++reserved === 1;
    ctx.write = async () => {
      throw new Error("排队已取消");
    };
    await assert.rejects(run(id), /排队已取消/);
    assert.equal(reserved, 0);
  }
});

test("首领补查发现俱乐部当日场数回退，不把旧读数当作可用免费次数", async () => {
  const { role, ctx, calls, run } = fixture();
  role.statistics["legion:boss"] = 1;
  role.statisticsTime["legion:boss"] = day;
  ctx.readRole = async () => ({
    ...structuredClone(role),
    statistics: {},
    statisticsTime: {},
  });
  assert.equal((await run("club-boss")).status, "deferred");
  assert.equal(calls.length, 0);
});

test("军团首领缺失状态、价格变化、结算时段、无军团或无版本不发战斗", async () => {
  for (const mutate of [
    ({ role }) => delete role.statisticsTime,
    ({ role }) => {
      role.statistics["legion:boss"] = 1;
    },
    ({ config }) => {
      config.LegionBossCostConf[1].fightCost = 1;
    },
    (ctx) => {
      ctx.now = () => (day + 84600) * 1000;
    },
    ({ role }) => {
      role.legionId = 0;
    },
    (ctx) => {
      ctx.battleVersion = undefined;
    },
  ]) {
    const { ctx, calls, run } = fixture();
    mutate(ctx);
    await run("club-boss");
    assert.equal(calls.length, 0);
  }
});

test("普通捕获只在明确无普通竿时执行，拿到鱼竿立即停止", async () => {
  const { ctx, role, calls, run, monthly } = fixture();
  role.statistics[fish] = day - 1;
  role.statisticsTime[fish] = day - 1;
  ctx.effect = () => {
    role.statisticsTime[fish] = day;
    role.statistics[fish] = day;
    monthly.num++;
    if (calls.length === 2) role.items[1011].quantity = 1;
  };
  assert.equal((await run("free-fish")).status, "deferred");
  assert.equal(calls.length, 2);
  await run("free-fish");
  delete role.items[1011];
  await run("free-fish");
  assert.equal(calls.length, 2);
  assert.ok(
    calls.every(
      ([cmd, p]) =>
        cmd === "artifact_lottery" &&
        p.lotteryNumber === 1 &&
        p.type === 1 &&
        p.newFree,
    ),
  );
});

test("普通捕获最多尝试首批三次，时间戳不充当已用次数", async () => {
  const { ctx, role, calls, run, monthly } = fixture();
  role.statistics[fish] = day;
  role.statisticsTime[fish] = day;
  assert.equal((await run("free-fish")).status, "skipped");
  role.statistics[fish] = 1;
  role.statisticsTime[fish] = day - 1;
  await run("free-fish");
  assert.equal(calls.length, 0);
  role.statistics[fish] = day - 1;
  ctx.effect = () => {
    role.statistics[fish] = day;
    role.statisticsTime[fish] = day;
    monthly.num++;
  };
  assert.equal((await run("free-fish")).status, "completed");
  await run("free-fish");
  assert.equal(calls.length, 3);
});

test("无法排除用竿时明确跳过，区分有库存、缺少记录和字段冲突", async () => {
  for (const [item, reason] of [
    [{ quantity: 4 }, /普通鱼竿.*4/],
    [undefined, /未确认/],
    [{ quantity: 0, count: 1 }, /未确认/],
    [{ quantity: 0, id: 1012 }, /未确认/],
  ]) {
    const { ctx, role, run, calls } = fixture();
    role.statisticsTime[fish] = day - 1;
    role.items[1011] = item;
    ctx.reserve = () => assert.fail("不占用尝试额度");
    const outcome = await run("free-fish");
    assert.equal(outcome.status, "skipped");
    assert.match(outcome.reason, reason);
    assert.equal(calls.length, 0);
  }
});

test("未确认时间戳或月进度不发起捕获，月进度未增长或跨期不追加", async () => {
  for (const scenario of ["timestamp", "month", "unchanged", "rolled"]) {
    const { ctx, role, calls, run, monthly } = fixture();
    if (scenario !== "timestamp") role.statisticsTime[fish] = day - 1;
    if (scenario === "month") delete monthly.num;
    ctx.effect = () => {
      role.statisticsTime[fish] = day;
      if (scenario === "rolled") {
        monthly.num++;
        monthly.openTime++;
      }
    };
    assert.equal((await run("free-fish")).status, "deferred");
    assert.equal(
      calls.length,
      ["unchanged", "rolled"].includes(scenario) ? 1 : 0,
    );
  }
});

test("大冲关只答当日首场，逐题精确匹配并按本周新过关数领奖", async () => {
  const { ctx, role, calls, run, questions, now } = fixture();
  ctx.effect = (cmd, p) => {
    if (cmd === "study_startgame") {
      Object.assign(role.study, { id: 17, beginTime: now, maxCorrectNum: 0 });
      return { role: { study: role.study }, questionList: questions };
    }
    if (cmd === "study_answer") {
      const question = questions[role.study.maxCorrectNum++];
      assert.deepEqual(p, {
        id: 17,
        questionId: [question.id],
        option: [question.correctOption],
      });
    }
    if (cmd === "study_claimreward") return { reward: [{ value: 1 }] };
  };
  assert.equal((await run("study")).status, "completed");
  assert.equal((await run("study")).status, "skipped");
  assert.equal(calls.length, 21);
});

test("大冲关同一题号可精确匹配官方中文字段，保留题号和官方答案", async () => {
  const { ctx, role, calls, run, questions, now } = fixture();
  questions[0].chinese = "官方中文题面？";
  ctx.effect = (cmd) => {
    if (cmd === "study_startgame") {
      Object.assign(role.study, { id: 17, beginTime: now, maxCorrectNum: 0 });
      return {
        role: { study: role.study },
        questionList: [
          { id: questions[0].id, question: " 官方中文题面？\n" },
          ...questions.slice(1),
        ],
      };
    }
    if (cmd === "study_answer") role.study.maxCorrectNum++;
    if (cmd === "study_claimreward") return { reward: [{ value: 1 }] };
  };
  assert.equal((await run("study")).status, "completed");
  assert.deepEqual(calls[1], [
    "study_answer",
    { id: 17, questionId: [201], option: [1] },
  ]);
});

test("大冲关本周满分、今天已答、状态未知都不重开，题库不匹配不猜答案", async () => {
  const { ctx, role, calls, run, questions, now } = fixture();
  role.study.beginTime = day - 1;
  await run("study");
  role.study = { beginTime: day, maxCorrectNum: 2 };
  await run("study");
  delete role.study.beginTime;
  await run("study");
  assert.equal(calls.length, 0);
  role.study.beginTime = day - 1;
  ctx.config.periodicConfigVersion = "study-test-01";
  ctx.effect = () => ({
    role: { study: { id: 17, beginTime: now } },
    questionList: [
      { ...questions[0], question: "其他问题" },
      ...questions.slice(1),
    ],
  });
  const outcome = await run("study");
  assert.equal(outcome.status, "blocked");
  assert.match(outcome.reason, /第 1 题.*未提交/);
  assert.doesNotMatch(outcome.reason, /其他问题/);
  assert.match(outcome.reason, /题文不符.*配置 study-test-01/);
  assert.equal(calls.length, 1);
});

test("大冲关任一题答案冲突或选项变化时整场不答，不依赖题号或模糊关键词", async () => {
  for (const change of [
    { question: "题9（错误）" },
    { question: "题1" },
    { questionType: 2 },
    { correctOption: 1 },
    { optionA: "付费选项" },
  ]) {
    const { ctx, run, calls, questions, now } = fixture();
    ctx.effect = () => ({
      role: { study: { id: 17, beginTime: now } },
      questionList: [...questions.slice(0, 9), { ...questions[9], ...change }],
    });
    const outcome = await run("study");
    assert.equal(outcome.status, "blocked");
    assert.match(outcome.reason, /第 10 题/);
    assert.match(outcome.reason, /题文不符|题型不符|选项不符|答案标记不符/);
    assert.doesNotMatch(outcome.reason, /付费选项|题9（错误）/);
    assert.equal(calls.length, 1);
  }
});

test("梦境不足五人不锁阵，保留本期已有单将，首败停止", async () => {
  const { ctx, role, calls, run } = fixture();
  role.dungeon.beginTime = day - 86400;
  await run("dream-team");
  assert.equal(calls.length, 0);
  role.dungeon.beginTime = day;
  ctx.effect = () => ({ isWin: false });
  await run("dream-team");
  assert.deepEqual(calls, [
    ["fight_startdungeon", { heroId: 107, battleVersion: 55 }],
  ]);
});

function dreamFixture() {
  const f = fixture();
  f.role.heroes = Object.fromEntries(
    [101, 102, 103, 104, 105, 106].map((heroId) => [
      heroId,
      { heroId, level: heroId },
    ]),
  );
  f.role.dungeon = {
    beginTime: day - 86400,
    battleTeam: { 0: { heroId: 107, hp: 50 } },
    id: 14,
  };
  f.ctx.effect = (cmd, { battleTeam }) => {
    if (cmd === "dungeon_selecthero") {
      f.role.dungeon = {
        beginTime: day,
        id: 1,
        battleTeam: Object.fromEntries(
          Object.entries(battleTeam).map(([k, heroId]) => [
            k,
            { heroId, hp: 55 },
          ]),
        ),
      };
    } else return { isWin: false };
  };
  return f;
}

test("新一期梦境只提交排名前五，回读一致才开战，重做不重新选将", async () => {
  const { run, calls, role } = dreamFixture();
  assert.equal((await run("dream-team")).status, "completed");
  assert.deepEqual(calls, [
    [
      "dungeon_selecthero",
      { battleTeam: { 0: 106, 1: 105, 2: 104, 3: 103, 4: 102 } },
    ],
    ["fight_startdungeon", { heroId: 106, battleVersion: 55 }],
  ]);
  role.dungeon.battleTeam[0].hp = 0;
  await run("dream-team");
  assert.deepEqual(calls.slice(2), [
    ["fight_startdungeon", { heroId: 105, battleVersion: 55 }],
  ]);
  for (const hero of Object.values(role.dungeon.battleTeam)) hero.hp = 0;
  assert.equal((await run("dream-team")).status, "skipped");
  assert.equal(calls.length, 3);
});

test("梦境选将回读缺位、错人或跨期时不战斗也不重试", async () => {
  for (const change of [
    (d) => delete d.battleTeam[4],
    (d) => (d.battleTeam[0].heroId = 107),
    (d) => (d.beginTime = day - 86400),
  ]) {
    const { ctx, role, run, calls } = dreamFixture();
    const effect = ctx.effect;
    ctx.effect = (...args) => {
      effect(...args);
      change(role.dungeon);
    };
    assert.equal((await run("dream-team")).status, "deferred");
    assert.equal(calls.length, 1);
  }
});

test("梦境已选冲突只回读，不覆盖他处提交的不同阵容", async () => {
  const { ctx, role, run, calls } = dreamFixture();
  ctx.effect = () => {
    role.dungeon.beginTime = day;
    throw Object.assign(new Error("本期已选将"), { gameCode: 2600040 });
  };
  assert.equal((await run("dream-team")).status, "skipped");
  assert.equal(calls.length, 1);
});

test("梦境选将后按实服 id 逐层核实，当轮最多 8 层", async () => {
  const { ctx, role, run, calls } = dreamFixture();
  const effect = ctx.effect;
  ctx.effect = (cmd, p) => {
    if (cmd === "dungeon_selecthero") return effect(cmd, p);
    role.dungeon.id++;
    return { isWin: true };
  };
  assert.match((await run("dream-team")).reason, /8 层/);
  assert.equal(calls.length, 9);
  assert.match((await run("dream-team")).reason, /2 层/);
  assert.equal(calls.length, 11);
});

test("挑战次数未能可靠区分时不发起灯神战斗或替换为扫荡", async () => {
  const { run, calls } = fixture();
  for (const id of ["genie-fight", "deep-fight"])
    assert.equal((await run(id)).status, "deferred");
  assert.equal(calls.length, 0);
});

test("灯神按阵营展示通关层数，分别核对日扫荡与周扫荡，不将次数混入挑战", async () => {
  const { role, run, calls } = fixture();
  role.genie = { 1: 0, 2: 9, 3: 16, 4: -1, 5: 4 };
  role.statisticsTime["genie:daily:free:1"] = day;
  role.statisticsTime["genie:daily:free:2"] = day - 1;
  role.statisticsTime["genie:daily:free:5"] = day - 1;
  role.statistics["genie:daily:free:5"] = 1;
  const daily = await run("genie-fight");
  assert.equal(daily.status, "checked");
  assert.match(daily.reason, /魏 1\/17.*蜀 10\/17.*吴 17\/17.*群 0\/17/);
  assert.match(daily.reason, /今日免费扫荡 1\/3/);
  const weekly = await run("deep-fight");
  assert.match(weekly.reason, /深海 5\/10.*本周免费扫荡 1\/1/);
  assert.equal(weekly.status, "checked");
  assert.match(weekly.reason, /仅核对，免费挑战需单独开启/);
  role.genie[5] = 9;
  assert.equal((await run("deep-fight")).status, "checked");
  assert.equal(calls.length, 0);
});

test("核对当日咸王的战斗信息，版本或首领不匹配时不追加", async () => {
  const { ctx, run, calls } = fixture();
  ctx.effect = () => ({
    battleData: {
      version: 55,
      options: { bossId: calls.length === 1 ? 9902 : 9904 },
      result: { isWin: false },
    },
  });
  assert.equal((await run("daily-boss")).status, "deferred");
  assert.equal(calls.length, 2);
});

test("涉及额外消耗可能的项目先复核最新状态，旧快照不能开启第二场", async () => {
  const { ctx, run, role, calls } = fixture();
  role.statistics[fish] = 0;
  role.statisticsTime[fish] = day;
  ctx.readRole = async () => ({
    ...structuredClone(role),
    study: { beginTime: day, maxCorrectNum: 4 },
    items: { 1011: { quantity: 2 } },
    statistics: { "legion:boss": 2, [fish]: 1 },
    statisticsTime: { "legion:boss": day, [fish]: day },
  });
  for (const id of ["study", "free-fish", "club-boss"]) await run(id);
  assert.equal(calls.length, 0);
});

test("门槛判定后排队跨过 23:30 时不出战，保留结算时段提示", async () => {
  const { ctx, run, calls } = fixture();
  ctx.reserve = () => assert.fail("进入结算期前未发起挑战，不能占用额度");
  const write = ctx.write.bind(ctx);
  let at = ctx.now();
  ctx.now = () => at;
  ctx.write = async (...args) => {
    at = (day + 84600) * 1000;
    return write(...args);
  };
  assert.equal((await run("club-boss")).status, "skipped");
  assert.equal(calls.length, 0);
});

test("传递断线和限流，不重放写入", async () => {
  const { ctx, run, calls } = fixture();
  const error = Object.assign(new Error("limit"), { gameCode: 200400 });
  ctx.effect = () => {
    throw error;
  };
  await assert.rejects(run("bottle-auto"), error);
  assert.equal(calls.length, 1);
});

test("只读检查不会预扣额度或发起操作，灯神仍可显示进度", async () => {
  const { ctx, role, calls, run } = fixture();
  ctx.inspectOnly = true;
  ctx.reserve = () => assert.fail("只读核对不能预扣");
  role.genie = { 1: 1, 5: 2 };
  for (const id of [
    "hangup-help",
    "hangup-income",
    "bottle-auto",
    "daily-boss",
    "club-boss",
    "free-fish",
    "study",
    "dream-team",
  ])
    assert.equal((await run(id)).status, "skipped");
  assert.match((await run("genie-fight")).reason, /魏 2\/17/);
  assert.match((await run("deep-fight")).reason, /深海 3\/10/);
  assert.equal(calls.length, 0);
});

test("灯神扫荡时间无效时只展示层数，不能断定次数未用", async () => {
  const { role, run } = fixture();
  role.genie = { 1: 2 };
  role.statisticsTime["genie:daily:free:1"] = null;
  const result = await run("genie-fight");
  assert.equal(result.status, "deferred");
  assert.match(result.reason, /魏 3\/17.*免费扫荡 待核对/);
  role.genie[5] = 9;
  role.statisticsTime["genie:daily:free:5"] = null;
  assert.equal((await run("deep-fight")).status, "deferred");
});

test("答题回包与本轮日期不符时立即停止", async () => {
  const { ctx, run, calls, questions } = fixture();
  ctx.effect = () => ({
    role: { study: { id: 23, beginTime: day - 1 } },
    questionList: questions,
  });
  assert.equal((await run("study")).status, "deferred");
  assert.equal(calls.length, 1);
});

test("梦境拒绝未解锁、过期、跨号及血量不明的阵容", async () => {
  for (const setup of [
    (role) => (role.levelId = 1000),
    (role) => (role.isNewBee = true),
    (role) => (role.dungeon.beginTime = day + 86400),
    (role) => delete role.roleId,
    (role) => (role.dailyTask.dailyTime = day - 86400),
  ]) {
    const { role, calls, run } = dreamFixture();
    setup(role);
    await run("dream-team");
    assert.equal(calls.length, 0);
  }
  for (const change of [
    (role) => (role.roleId = 89),
    (role) => delete role.dungeon.battleTeam[0].hp,
    (role) => (role.dungeon.battleTeam[0].heroId = 105),
  ]) {
    const { ctx, role, calls, run } = dreamFixture();
    ctx.readRole = async () => {
      change(role);
      return role;
    };
    assert.equal((await run("dream-team")).status, "deferred");
    assert.equal(calls.length, 1);
  }
});

test("梦境未开放日无需入场数据，开放日必须有当日服务器时钟", () => {
  const config = { dreamTime: 172800, dreamUnlock: [3, 7] };
  assert.equal(
    dreamSelectionSkipReason(
      { dailyTask: { dailyTime: day - 86400 } },
      config,
      undefined,
    ),
    "今天未开放",
  );
  const role = { dailyTask: { dailyTime: day }, dungeon: { beginTime: 0 } };
  assert.equal(dreamSelectionSkipReason(role, config, undefined), null);
  assert.equal(
    dreamSelectionSkipReason(role, config, (day + 86400) * 1000),
    null,
  );
  assert.equal(dreamSelectionSkipReason(role, config, day * 1000), "");
});

test("梦境选将后层号 -1 且最高 200 层已通关，其他未知层号不能推定通关", async () => {
  const { ctx, role, calls, run } = dreamFixture();
  const select = ctx.effect;
  ctx.effect = (cmd, p) => {
    select(cmd, p);
    Object.assign(role.dungeon, { id: -1, maxId: 200 });
  };
  const first = await run("dream-team");
  assert.equal(first.status, "completed");
  assert.match(first.reason, /选将 5 名.*已通关/);
  assert.equal((await run("dream-team")).status, "checked");
  role.dungeon.maxId = 199;
  assert.equal((await run("dream-team")).status, "deferred");
  assert.equal(calls.length, 1);
});

test("梦境最后一层胜利时核实通关标记，游戏已通关回执也停止挑战", async () => {
  for (const outcome of ["win", "closed", "unknown"]) {
    const { ctx, role, calls, run } = dreamFixture();
    role.dungeon = {
      beginTime: day,
      id: 200,
      maxId: 199,
      battleTeam: { 0: { heroId: 107, hp: 50 } },
    };
    ctx.effect = () => {
      if (outcome !== "unknown")
        Object.assign(role.dungeon, { id: -1, maxId: 200 });
      if (outcome === "win") return { isWin: true };
      throw Object.assign(new Error("梦境已通关"), { gameCode: 2600050 });
    };
    const result = await run("dream-team");
    if (outcome === "unknown") assert.equal(result.status, "deferred");
    else assert.match(result.reason, /已通关/);
    assert.equal(calls.length, 1);
  }
});

test("每日咸王无奖励时按有效战报确认参战，缺失或冲突时只保留已核实场数", async () => {
  for (const last of [
    {},
    { sponsor: { ext: { curHP: -1 } } },
    { accept: { ext: { curHP: "0" } } },
  ]) {
    const { ctx, calls, run } = fixture();
    ctx.effect = () => ({
      battleData: {
        options: { bossId: 9902 },
        version: 55,
        result: [
          { sponsor: { ext: { curHP: 0 } } },
          { accept: { ext: { curHP: 142 } } },
          last,
        ][calls.length - 1],
      },
    });
    const outcome = await run("daily-boss");
    assert.equal(outcome.status, "deferred");
    assert.equal(outcome.battles, 2);
    assert.match(outcome.reason, /缺少战斗结果/);
  }
});
