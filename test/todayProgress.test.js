import assert from "node:assert/strict";
import { test } from "node:test";
import * as plan from "../src/tasks/plan.js";
import * as results from "../src/tasks/results.js";
import * as taskReviewModule from "../src/tasks/taskReview.js";
import * as unlocks from "../src/tasks/unlocks.js";
import * as heroes from "../src/utils/HeroList.js";
import { loadModule } from "./helpers/loadModule.js";

const { taskReview, cycleColumns, cycleCell, canRunCycle } = await loadModule(
  new URL("../src/tasks/cycleProgress.js", import.meta.url),
  {
    "@/tasks/catalog": { cycleWindow: () => ({}) },
    "@/tasks/plan": plan,
    "@/utils/HeroList.js": heroes,
    "./taskReview.js": taskReviewModule,
    "@/tasks/unlocks.js": unlocks,
  },
);
const now = Date.parse("2026-12-22T15:00:00+08:00");
const outcome = (status, note = status) => ({ status, note });
function record(mode, status, results = {}, ago = 1000) {
  return { mode, status, results, start: now - ago, note: "读取失败" };
}
function progress(history, data = {}, busy = false) {
  const view = { updated: now, ...data };
  const row = {
    ...data,
    locks: data.locks ?? {},
    history,
    busy,
    view,
    weekView: view,
    plan: data.plan ?? plan.defaults(),
    managed: true,
  };
  return { ...row, ...taskReview(row, now) };
}

test("每项异常保留至该项已核实，后续无关成功、跳过和普通同步不会清除", () => {
  const history = [
    record("gift", "done", { gift: outcome("completed") }, 0),
    record("mail", "done", { mail: outcome("skipped") }, 10),
    record("sync", "done", {}, 20),
    record(
      "all",
      "partial",
      {
        gift: outcome("sent"),
        mail: outcome("deferred"),
        club: outcome("deferred"),
      },
      100,
    ),
    record("study", "failed"),
  ];
  const row = progress(history, { locks: { club: "未解锁" } });
  assert.deepEqual(Object.keys(row.issues).sort(), ["mail", "study"]);
  assert.equal(row.issues.study.note, "读取失败");
  history.unshift(
    record(
      "all",
      "done",
      { study: outcome("completed"), mail: outcome("checked") },
      0,
    ),
  );
  assert.deepEqual(
    Object.keys(progress(history, { locks: { club: "未解锁" } }).issues),
    [],
  );
});

test("任务和积分领取按不同 ID 核实，竞技场第一场达标不等于免费三场已完成", () => {
  const history = [
    record("all", "partial", {
      4: outcome("deferred"),
      13: outcome("deferred"),
      "claim-48": outcome("sent"),
      "claim-49": outcome("deferred"),
    }),
  ];
  const states = [
    { id: 48, condition: 4, status: "claimable" },
    { id: 49, condition: 13, status: "claimed" },
  ];
  const row = progress(history, { states, arena: 1 });
  assert.deepEqual(Object.keys(row.issues).sort(), ["13", "claim-48"]);
  states[0].status = "claimed";
  assert.deepEqual(
    Object.keys(progress(history, { states, arena: 3 }).issues),
    [],
  );
});

test("过期活动状态和上期通行证不再占用待核实或待领奖", () => {
  const at = now - 4000;
  const row = progress(
    [record("peach", "partial", { peach: outcome("deferred") }, 5000)],
    {
      passes: {
        peach: { at, until: now, ...outcome("deferred") },
        "evo-tower-rewards": { at, until: now - 1, ...outcome("claimable") },
        "pass-weekly": { at: plan.weekStart(now) - 1, ...outcome("claimable") },
        "weird-tower-tasks": { at, until: now + 1, ...outcome("claimable") },
      },
    },
  );
  assert.deepEqual(Object.keys(row.passes), ["weird-tower-tasks"]);
  assert.deepEqual(Object.keys(row.issues), []);
  assert.equal(row.latest.peach, undefined);
});

test("塔上次中断后保留层数但不显示执行中，其他任务运行也不会掩盖中断", () => {
  const at = now - 1000;
  const tower = { cleared: 30, total: 100, pending: 1, energy: 4 };
  const data = {
    passes: { "tower-rewards": { at, tower, ...outcome("running", "执行中") } },
  };
  const column = cycleColumns.find((c) => c.id === "tower-rewards");
  const run = record("tower", "failed", {
    tower: outcome("running", "执行中"),
  });
  for (const row of [
    progress([run], data),
    progress(
      [record("mail", "running", { mail: outcome("running") }, 0), run],
      data,
      true,
    ),
    progress([], data),
  ]) {
    const cell = cycleCell(row, column, now);
    assert.equal(cell.short, "30层");
    assert.equal(cell.label, "暂未确认");
    assert.doesNotMatch(cell.tip, /执行中/);
    assert.equal(Object.keys(row.issues).length, 1);
  }
  const row = progress([{ ...run, status: "running" }], data, true);
  assert.equal(cycleCell(row, column, now).label, "执行中");
  assert.deepEqual(Object.keys(row.issues), []);
});

test("新增单独授权只允许托管角色，原有本机一次性挑战和竞猜保持可用", () => {
  const row = { plan: plan.defaults(), local: true, managed: false, locks: {} };
  for (const id of ["camp-attack", "apex-guess"])
    assert.equal(canRunCycle(row, id), true);
  for (const id of ["tower", ...plan.hostedIds]) {
    assert.equal(canRunCycle(row, id), false);
    const allowed = {
      ...row,
      managed: true,
      plan: { ...row.plan, tasks: [id] },
    };
    assert.equal(canRunCycle(allowed, id), true);
    assert.equal(
      canRunCycle({ ...allowed, locks: { [id]: "未解锁" } }, id),
      false,
    );
  }
});

test("同步后同项仍可领时保留上次失败，同时展示可领取，核实完成后清除", () => {
  const history = [
    record(
      "overview-sync",
      "done",
      { peach: outcome("claimable", "可领取 1 项") },
      10,
    ),
    record("peach", "failed", { peach: outcome("deferred", "回执超时") }, 100),
  ];
  const data = {
    passes: { peach: { ...outcome("claimable", "可领取 1 项"), at: now } },
  };
  const row = progress(history, data);
  assert.equal(row.issues.peach?.note, "回执超时");
  const column = cycleColumns.find((c) => c.id === "peach");
  const cell = cycleCell(row, column, now);
  assert.equal(cell.label, "可领取");
  assert.match(cell.tip, /回执超时/);
  data.passes.peach.status = "completed";
  assert.equal(progress(history, data).issues.peach, undefined);
});

test("旧记录把已领、只读和保护跳过移出待确认，明确未执行的项目单列", () => {
  const old = (note) => outcome("deferred", note);
  const history = [
    record("all", "partial", {
      7: old(
        "木质宝箱 ×1 · 游戏拒绝请求（400122） · 库存和任务计数未变，已保留额度，本轮不再开箱",
      ),
      12: old(
        "游戏未提供首格位置，未购买。可在托管计划中改选「黑市第 1 件 · 青铜宝箱 ×2」",
      ),
      mail: outcome("sent", "请求已返回，到账待核对"),
      "bottle-auto": old("游戏拒绝请求（2000150）"),
      "free-fish": old("未确认普通鱼竿库存为零，为避免消耗已暂停"),
      "genie-fight": old(
        "魏 16/17、蜀 17/17、吴 14/17、群 17/17 · 今日免费扫荡 4/4 · 每日最多 10 场，剩余挑战次数请在游戏内核对",
      ),
      "deep-fight": old(
        "深海 6/10 · 本周免费扫荡 1/1 · 每周最多 10 场，剩余挑战次数请在游戏内核对",
      ),
    }),
    record(
      "all",
      "partial",
      { study: old("题目与当前官方题库不符，停止答题") },
      3000,
    ),
    {
      ...record("all", "failed", {}, 6000),
      note: "操作过快，稍后再试（200400）",
    },
    record(
      "all",
      "partial",
      {
        gift: old("游戏拒绝请求（1000020）"),
        collection: old("游戏拒绝请求（12000116）"),
      },
      8000,
    ),
  ];
  const original = structuredClone(history);
  const row = progress(history, {
    plan: { ...plan.defaults(), spend: ["market"] },
  });
  assert.deepEqual(Object.keys(row.issues).sort(), ["bottle-auto"]);
  assert.deepEqual(Object.keys(row.actions).sort(), ["7", "study"]);
  assert.equal(row.latest["12"].status, "skipped");
  assert.doesNotMatch(row.latest["12"].note, /改选/);
  assert.match(row.actions[7].note, /400122/);
  assert.equal(row.latest.mail.status, "checked");
  for (const id of ["gift", "collection", "deep-fight", "genie-fight"])
    assert.equal(row.latest[id].status, "checked");
  assert.equal(row.latest["free-fish"].status, "skipped");
  assert.equal(
    progress(history, { plan: { ...plan.defaults(), spend: ["market-first"] } })
      .actions["12"],
    undefined,
  );
  assert.deepEqual(history, original);
  assert.deepEqual(Object.keys(progress(history.slice(-1)).issues), []);
});

test("限流只清除有新进展的整轮提示，不清除具体操作未确认或无关失败", () => {
  const throttle = {
    ...record("all", "failed"),
    note: "操作过快，稍后再试（200400）",
  };
  assert.ok(progress([throttle]).issues.all);
  assert.ok(progress([record("sync", "failed", {}, 0), throttle]).issues.all);
  const later = record("3", "done", { 3: outcome("completed") }, 0);
  assert.equal(progress([later, throttle]).issues.all, undefined);
  assert.ok(progress([later, record("all", "failed")]).issues.all);
  assert.ok(
    progress([
      later,
      { ...throttle, results: { tower: outcome("deferred", throttle.note) } },
    ]).issues.tower,
  );
});

test("保护跳过、首格未买或相同错误码不能掩盖此前未知的写入结果", () => {
  const history = [
    record(
      "all",
      "partial",
      {
        12: outcome("blocked", "未购买"),
        gift: outcome("skipped", "今日已领奖（1000020）"),
        collection: outcome("deferred", "游戏拒绝请求（1000020）"),
        "free-fish": outcome("skipped", "已跳过"),
        "genie-fight": outcome("deferred", "魏 1/17 · 今日免费扫荡 待核对"),
      },
      0,
    ),
    record("all", "partial", {
      12: outcome("deferred", "购买未确认，今日不再购买"),
      7: outcome("deferred", "游戏拒绝请求（400122）"),
      gift: outcome("sent"),
      "free-fish": outcome("deferred", "普通竿库存变化，暂停捕获"),
    }),
  ];
  const row = progress(history);
  assert.deepEqual(Object.keys(row.issues).sort(), [
    "12",
    "7",
    "collection",
    "free-fish",
    "genie-fight",
  ]);
  assert.match(row.issues[12].note, /购买未确认/);
  assert.equal(row.actions[12], undefined);
});

test("拒绝加入资格与签到预检同时兼容旧批次和活动格，写入后签到待核对仍保留", () => {
  const camp = outcome("deferred", "游戏拒绝请求（2300070）");
  const club = outcome("deferred", "签到状态未知");
  const run = record("all", "partial", { camp, club });
  const data = { passes: { camp: { ...camp, at: now } } };
  const row = progress([run], data);
  assert.deepEqual(Object.keys(row.issues), []);
  assert.equal(row.passes.camp.status, "skipped");
  assert.equal(row.passes.camp.at, now);
  assert.equal(results.reviewRun(run).status, "done");
  const previous = record(
    "club",
    "partial",
    { club: outcome("deferred", "签到待核对") },
    3000,
  );
  assert.equal(progress([run, previous], data).issues.club.note, "签到待核对");
});

test("旧首格位置提醒归档，不能用每日积分消除库存或扣款不符的提示", () => {
  const old = record("all", "partial", {
    12: outcome(
      "blocked",
      "游戏未提供首格位置，未购买。可在托管计划中改选「黑市第 1 件 · 青铜宝箱 ×2」",
    ),
  });
  assert.equal(results.reviewRun(old).status, "done");
  const discrepancy = {
    ...outcome("deferred", "消耗回读不符"),
    verifySpend: true,
  };
  const row = progress(
    [record("all", "partial", { 7: discrepancy, 12: discrepancy }, 0), old],
    { states: [7, 12].map((condition) => ({ condition, status: "claimed" })) },
  );
  assert.deepEqual(Object.keys(row.issues), ["7", "12"]);
});

test("梦境列使用独立推进权限，展示已选人数、阵容和层数", () => {
  const column = cycleColumns.find((c) => c.id === "dream");
  assert.equal(column.readOnly, false);
  assert.equal(column.actionId, "dream-team");
  const row = progress([], {
    dream: "",
    plan: { ...plan.defaults(), tasks: ["dream-team"] },
  });
  assert.equal(cycleCell(row, column, now).label, "待选将");
  row.view.dream = "本期已选将";
  row.view.dreamTeam = { ids: [107, 108, 109, 110, 111], floor: 9 };
  const selected = cycleCell(row, column, now);
  assert.equal(selected.enabled, true);
  assert.match(
    selected.tip,
    /已选 5 人.*第 9 层.*吕布、华佗、甄姬、黄月英、孙策/,
  );
  row.plan.tasks = [];
  assert.equal(cycleCell(row, column, now).enabled, false);
});

test("梦境只有同角色新快照确认通关才解除层数待核对", () => {
  const column = cycleColumns.find((c) => c.id === "dream");
  const history = [
    record("dream-team", "partial", {
      "dream-team": outcome("deferred", "本期梦境层数待核对"),
    }),
  ];
  const data = {
    dream: "本期已选将",
    dreamTeam: { ids: [107, 108, 109, 110, 111], floor: -1 },
  };
  assert.ok(progress(history, data).issues["dream-team"]);
  data.dreamTeam.cleared = true;
  const row = progress(history, data);
  assert.equal(row.issues["dream-team"], undefined);
  const cell = cycleCell(row, column, now);
  assert.equal(cell.short, "已通关");
  assert.match(cell.note, /已通关.*吕布/);
});

test("咸王与俱乐部 BOSS 在日常区域独立展示，未开启和未解锁可区分", () => {
  const ids = cycleColumns.map((c) => c.id);
  for (const id of ["daily-boss", "club-boss"]) {
    assert.ok(
      ids.includes(id) && ids.indexOf(id) < ids.indexOf("weekly-points"),
    );
    assert.equal(ids.filter((key) => key === id).length, 1);
    const column = cycleColumns.find((c) => c.id === id);
    const row = progress([]);
    assert.equal(cycleCell(row, column, now).short, "未启用");
    row.plan.tasks.push(id);
    assert.equal(cycleCell(row, column, now).enabled, true);
    row.locks[id] = "主线需到第 201 关";
    const locked = cycleCell(row, column, now);
    assert.equal(locked.short, "未解锁");
    assert.equal(locked.enabled, false);
    assert.match(locked.tip, /201/);
  }
});

test("咸王只累计当日确认的场数，遇到未知回执时保留进度，不能将已用额度视为完成", () => {
  const id = "daily-boss";
  const column = cycleColumns.find((c) => c.id === id);
  const enabled = { plan: { ...plan.defaults(), tasks: [id] } };
  const history = [
    record(
      id,
      "done",
      { [id]: outcome("skipped", "今日咸王挑战额度已用完或未获授权") },
      1,
    ),
    record(
      id,
      "partial",
      { [id]: { ...outcome("deferred", "战斗回执未确认"), battles: 1 } },
      2,
    ),
    record(
      "all",
      "done",
      { [id]: outcome("completed", "已核实本轮咸王挑战 1 场") },
      3,
    ),
  ];
  const cell = cycleCell(progress(history, enabled), column, now);
  assert.equal(cell.short, "2/3");
  assert.equal(cell.tone, "");
  assert.equal(cell.label, "暂未确认");
  assert.match(cell.tip, /2\/3.*战斗回执未确认/);
  const complete = cycleCell(
    progress(
      [
        record(
          id,
          "done",
          { [id]: { ...outcome("completed"), battles: 2 } },
          1,
        ),
        history[2],
      ],
      enabled,
    ),
    column,
    now,
  );
  assert.equal(complete.short, "3/3");
  assert.equal(complete.tone, "good");
});

test("俱乐部 BOSS 以当日回读的免费场数为准，历史场数不会累加", () => {
  const id = "club-boss";
  const column = cycleColumns.find((c) => c.id === id);
  const enabled = { plan: { ...plan.defaults(), tasks: [id] } };
  const history = [
    record(id, "partial", { [id]: { ...outcome("deferred"), battles: 1 } }),
  ];
  const partial = progress(history, { ...enabled, clubBoss: 1 });
  assert.equal(cycleCell(partial, column, now).short, "1/2");
  const finished = progress(history, { ...enabled, clubBoss: 2 });
  assert.equal(finished.issues[id], undefined);
  assert.equal(cycleCell(finished, column, now).short, "2/2");
  const historical = progress(
    [
      record("all", "done", {
        [id]: outcome("completed", "军团首领免费次数已确认 2/2"),
      }),
    ],
    enabled,
  );
  assert.equal(cycleCell(historical, column, now).short, "2/2");
  const skipped = progress(
    [record("all", "done", { [id]: outcome("skipped", "未确认俱乐部资格") })],
    { ...enabled, clubBoss: null },
  );
  assert.equal(cycleCell(skipped, column, now).short, "已跳过");
});

test("篝火阵容未解锁显示需处理及具体原因，单纯重查可挑战不会抹掉提示", () => {
  const id = "camp-attack";
  const column = cycleColumns.find((c) => c.id === id);
  const note =
    "挑战 1/10 · 出战阵容 2 为空或未解锁，请检查游戏阵容或修改托管计划";
  const history = [
    record("all", "partial", { [id]: outcome("blocked", note) }),
    record(
      id,
      "failed",
      { [id]: outcome("deferred", "任务未能完成，请同步进度后查看执行记录") },
      2000,
    ),
  ];
  for (const item of [
    outcome("blocked", note),
    outcome("available", "挑战 1/10"),
  ]) {
    const row = progress(history, { passes: { [id]: { ...item, at: now } } });
    const cell = cycleCell(row, column, now);
    assert.equal(cell.short, "需处理");
    assert.equal(cell.tone, "warn");
    assert.equal(cell.note, note);
    assert.match(cell.tip, /出战阵容 2 为空或未解锁/);
  }
});

test("历史邮件正常响应无需再核对，真实超时和业务拒绝仍保留", () => {
  for (const note of [
    "请求已返回，到账待核对",
    "游戏未返回奖励明细，请在游戏邮箱核对附件",
    "奖励列表为空，请在游戏邮箱核对附件",
  ]) {
    const run = record("mail", "partial", { mail: outcome("sent", note) });
    assert.deepEqual(Object.keys(progress([run]).issues), []);
    assert.equal(results.reviewRun(run).status, "done");
  }
  for (const item of [
    outcome("deferred", "游戏回执超时"),
    outcome("sent", "其他回执"),
    { ...outcome("deferred", "游戏拒绝请求"), code: 1000020 },
  ]) {
    const run = record("mail", "partial", { mail: item });
    assert.equal(progress([run]).issues.mail.note, item.note);
    assert.equal(results.reviewRun(run).status, "partial");
  }
});

test("盐杯格只允许已配置竞猜选项的托管角色提交，显示本场进度", () => {
  const column = cycleColumns.find((c) => c.id === "salt-cup");
  assert.equal(column.readOnly, false);
  const row = progress([], {
    passes: {
      "salt-cup": {
        status: "available",
        note: "已选 1/3 场 · 仅查询",
        at: now,
      },
    },
  });
  const cell = cycleCell(row, column, now);
  assert.equal(cell.enabled, false);
  assert.equal(cell.short, "1/3");
  assert.equal(cell.label, "可竞猜");
  row.plan = { ...row.plan, tasks: ["salt-cup"], cupPick: 2 };
  assert.equal(cycleCell(row, column, now).enabled, true);
  assert.equal(
    canRunCycle({ ...row, managed: false, local: true }, "salt-cup"),
    false,
  );
});

test("营地挑战回执未知时，只有重新核实个人场次才能继续", () => {
  const lost = record("camp-attack", "partial", {
    "camp-attack": outcome("deferred"),
  });
  const rewards = record("camp", "done", { camp: outcome("checked") }, 5);
  assert.ok(progress([rewards, lost]).issues["camp-attack"]);
  const fresh = record(
    "camp-attack",
    "done",
    { "camp-attack": outcome("available", "挑战 9/10 · 胜 2/3") },
    1,
  );
  assert.equal(
    progress([fresh, rewards, lost]).issues["camp-attack"],
    undefined,
  );
});

test("同角色梦境全员阵亡后结束本期，灯神独立待核，历史回执不改写", () => {
  const dream = "dream-team";
  const genie = "genie-auto";
  const history = [
    record(
      dream,
      "done",
      { [dream]: outcome("skipped", "本期梦境咸将均已阵亡") },
      100,
    ),
    record("all", "partial", {
      [dream]: outcome("deferred", "梦境战斗结果待核对"),
      [genie]: outcome(
        "deferred",
        "灯神战斗结果、挑战次数或通关层数不一致，已停止",
      ),
    }),
  ];
  const data = { dream: "本期已选将", dreamTeam: { ids: [107], floor: 111 } };
  const row = progress(history, data);
  const cell = cycleCell(
    row,
    cycleColumns.find((c) => c.id === "dream"),
    now,
  );
  assert.equal(cell.full, true);
  assert.match(cell.tip, /111.*阵亡/);
  assert.equal(row.issues[dream], undefined);
  assert.ok(row.issues[genie]);
  const after = progress(history, {
    ...data,
    genieReview: { at: now, [genie]: 1 },
  });
  assert.equal(after.issues[genie].historyOnly, true);
  assert.match(after.issues[genie].note, /1\/10.*缺少战前数据/);
  assert.equal(history[1].results[dream].status, "deferred");
  assert.equal(history[1].results[genie].historyOnly, undefined);
});

test("后续通用同步不冒认战斗成功，跨日待核证据显示下次系统复查时间", () => {
  const info = {
    at: now - 86400000,
    retryAt: now + 60000,
    note: "深海灯神等待读取",
  };
  const read = (pendingChecks) =>
    taskReview(
      {
        history: [record("sync", "done")],
        view: { updated: now },
        locks: {},
        pendingChecks,
      },
      now,
    );
  const row = read({ "deep-auto": info });
  assert.equal(row.issues["deep-auto"].retryAt, info.retryAt);
  assert.equal(row.issues["deep-auto"].status, "deferred");
  assert.deepEqual(Object.keys(read({}).issues), []);
  const missing = progress(
    [
      record("dream-team", "partial", {
        "dream-team": outcome("deferred", "梦境战斗结果待核对"),
      }),
    ],
    { dream: "本期已选将", dreamTeam: { ids: [107], floor: 111 } },
  );
  assert.ok(missing.issues["dream-team"]);
  assert.equal(missing.dreamEnded, null);
});

test("单抽未执行和答题未提交归入提示，但不能覆盖先前已发未确认的请求", () => {
  const last = record("all", "partial", {
    gacha: outcome("deferred", "免费单抽记录缺失，未抽取"),
    study: outcome(
      "blocked",
      "第 4 题（题号 284）与官方题库不符，未提交答案，今日不重开",
    ),
  });
  const row = progress([last]);
  assert.deepEqual(Object.keys(row.notices).sort(), ["gacha", "study"]);
  assert.deepEqual(Object.keys(row.issues), []);
  assert.deepEqual(Object.keys(row.actions), []);
  const earlier = record(
    "gacha",
    "partial",
    { gacha: outcome("deferred", "免费次数待核对") },
    3000,
  );
  const conflict = progress([last, earlier]);
  assert.equal(conflict.issues.gacha.note, "免费次数待核对");
});

test("旧梦境需本期有效主动回读，当前阵容优先于旧阵亡记录，未决场次仍保留", () => {
  const id = "dream-team";
  const history = [
    record(
      id,
      "done",
      { [id]: outcome("skipped", "本期梦境咸将均已阵亡") },
      100,
    ),
    record(id, "partial", {
      [id]: outcome("deferred", "已核实选将 5 名 · 梦境战斗结果待核对"),
    }),
  ];
  const team = { beginTime: now / 1000 - 3600, floor: 111, ids: [107] };
  const read = (extra, pendingChecks) =>
    progress(history, {
      dream: "本期已选将",
      dreamTeam: { ...team, ...extra },
      pendingChecks,
    });
  assert.equal(read().dreamEnded, null);
  assert.ok(!read().issues[id].historyOnly);
  for (const extra of [{ ids: [] }, { floor: 0 }, { reviewedAt: now - 2000 }])
    assert.ok(!read({ reviewedAt: now, ...extra }).issues[id].historyOnly);
  const checked = read({ reviewedAt: now });
  assert.equal(checked.issues[id].historyOnly, true);
  assert.match(checked.issues[id].note, /111.*无法确认当场胜负/);
  assert.ok(
    !read({ reviewedAt: now }, { [id]: { at: now } }).issues[id].historyOnly,
  );
});

test("无可信次数不降级旧灯神，有战前凭据时沿用逐场核对", () => {
  const id = "genie-auto";
  const history = [
    record("all", "partial", {
      [id]: outcome(
        "deferred",
        "本轮已核实 1 场，通过 1 层 · 灯神战斗结果、挑战次数或通关层数不一致，已停止",
      ),
    }),
  ];
  const read = (count, pendingChecks) =>
    progress(history, {
      genieReview: { at: now, [id]: count, floors: { [id]: [1, 2, 3, 4] } },
      pendingChecks,
    }).issues[id];
  assert.ok(!read(null).historyOnly);
  assert.ok(!read(2, { [id]: { at: now } }).historyOnly);
  assert.equal(read(2).historyOnly, true);
  assert.match(read(2).note, /2\/10.*1\/2\/3\/4 层/);
});

test("复查只提示已排程的具体项目，保留原有次数，不把普通异常标成需处理", () => {
  const id = "daily-boss";
  const row = progress(
    [
      record(id, "partial", {
        [id]: { ...outcome("deferred", "本场结果未知"), battles: 1 },
      }),
    ],
    {
      plan: { ...plan.defaults(), enabled: true, tasks: [id] },
      reviewAt: now + 60000,
      reviewTasks: [id],
    },
  );
  const column = cycleColumns.find((c) => c.id === id);
  assert.equal(cycleCell(row, column, now).label, "等待同步");
  assert.equal(cycleCell(row, column, now).short, "1/3");
  row.reviewTasks = ["gacha"];
  assert.equal(cycleCell(row, column, now).label, "暂未确认");
  row.reviewTasks = [id];
  row.plan.enabled = false;
  assert.equal(cycleCell(row, column, now).label, "暂未确认");
});
