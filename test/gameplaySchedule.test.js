import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createTimetable } from "../automation/timetable.js";
import { defaults, options, validPlan } from "../src/tasks/plan.js";
import { buildCalendar, selectSchedule } from "../src/tasks/schedule.js";
const at = (time, day = 22) => Date.parse(`2026-12-${day}T${time}:00+08:00`);
const zero = at("00:00");
const plan = { ...defaults(), enabled: true };
const all = {
  ...plan,
  tasks: options.map((t) => t.id),
  cupPick: 1,
  spend: ["box", "recruit"],
};
const config = {
  ConstantConf: {
    arenaStarTime: 21600,
    arenaOverTime: 79200,
    arenaMaxFreeNum: 3,
  },
  GachaConstant: { gachaFreeDay: [2, 4, 6], gachaFreeNum: 1 },
  ClubWarScheduleConf: [{ startDate: "2026/12/22", endDate: "2026/12/28" }],
  ClubWarConstantConf: { matchDayBattleTime: [36000, 79200] },
  FootballMatchScheduleConf: [
    {
      id: 901,
      betStart: at("11:00") / 1000,
      betEnd: at("14:00") / 1000,
      matchStart: at("15:00") / 1000,
    },
  ],
  ApexScheduleConf: [
    {
      id: 7,
      ApexStage: 4,
      season: 2,
      round: 2,
      advanceNum: 32,
      serverDate: "2026/12/22",
      fightTime: 68400,
      endTime: 71100,
    },
    {
      id: 8,
      ApexStage: 5,
      season: 2,
      round: 2,
      advanceNum: 16,
      serverDate: "2026/12/22",
      fightTime: 77400,
      endTime: 80100,
    },
  ],
  PayLoadScheduleConf: [{ serverDate: "2026/12/22" }],
  PayLoadConstant: { matchStartTime: 20, totalTime: 1800 },
  LegacyScheduleConf: [
    { id: 1, legacyStart: zero / 1000, legacyEnd: at("23:59") / 1000 },
  ],
  EvoTowerScheduleConf: [
    {
      id: 1,
      evoTowerStart: zero / 1000,
      evoTowerEnd: at("09:30") / 1000,
      evoGachaStart: zero / 1000,
      evoGachaEnd: at("11:30") / 1000,
    },
  ],
};
const calendar = () => buildCalendar(config, zero);
function schedule(time, p = all, marks = {}, day = 22) {
  return selectSchedule(calendar(), p, at(time, day), marks);
}
const due = (...args) => schedule(...args).due.map((s) => s.id);
test("无需填写时间，区分日常、每日免费次数、周限制和单独授权", () => {
  assert.equal(plan.times, undefined);
  assert(validPlan(plan));
  assert.deepEqual(due("00:01"), []);
  const a = due("00:25", plan);
  for (const id of ["signin", "2", "3", "4", "points", "weekly-points"])
    assert(a.includes(id));
  for (const id of ["camp-attack", "apex-guess", "7", "13", "gacha"])
    assert(!a.includes(id));
  assert(due("00:25").includes("7"));
  assert(!due("21:00", plan).includes("camp-attack"));
  assert(!due("20:35", plan).includes("apex-guess"));
  assert(due("01:26").includes("gacha"));
  assert(!due("22:59", all, {}, 23).includes("gacha"));
  assert(!due("09:11", { ...all, weekdays: [1] }).includes("pass-weekly"));
  assert(due("09:11").includes("pass-weekly"));
  assert(!due("06:14").includes("13"));
  assert(due("06:15").includes("13"));
  assert(!due("22:00").includes("13"));
  assert(due("10:10").includes("camp-attack"));
  assert(!due("22:00").includes("camp-attack"));
  assert(!due("16:00", all, {}, 25).includes("camp-attack"));
  assert(due("22:10").includes("camp"));
  assert.equal(schedule("16:00").upcoming.peach, at("20:40"));
});
test("同日每场竞猜均有独立时段，错过后不补上一场", () => {
  const p = { ...all, tasks: ["apex-guess"], spend: [] };
  assert.equal(schedule("07:00", p).upcoming["apex-guess"], at("18:00"));
  assert.deepEqual(due("18:00", p), ["apex-guess"]);
  const marks = { "apex-guess": at("18:00") };
  assert.deepEqual(due("18:43", p, marks), []);
  assert.deepEqual(due("18:45", p, marks), ["apex-guess"]);
  assert.deepEqual(due("19:10", p), []);
  assert.equal(schedule("19:45", p).upcoming["apex-guess"], at("20:30"));
  assert.deepEqual(due("21:25", p), ["apex-guess"]);
  assert.deepEqual(due("21:30", p), []);
  assert.deepEqual(
    selectSchedule(buildCalendar({}, zero), p, at("21:25")).due,
    [],
  );
});
test("寻宝、怪异塔、功法独立按季收尾，不重复补跑，不在截止后发起", () => {
  const marks = {
    "weird-tower-free": at("06:05"),
    "legacy-hangup": at("06:05"),
  };
  assert(!due("10:00").includes("weird-tower-tasks"));
  assert.equal(
    schedule("10:00", all, marks).upcoming["weird-tower-free"],
    at("11:00"),
  );
  assert(due("11:05", all, marks).includes("weird-tower-free"));
  assert(!due("11:30").includes("weird-tower-free"));
  assert(!due("12:04", all, marks).includes("legacy-hangup"));
  assert(due("12:05", all, marks).includes("legacy-hangup"));
  const slots = schedule("23:30").due.filter((t) => t.id === "legacy-hangup");
  assert.equal(slots.length, 1);
  assert.equal(slots[0].at, at("23:29"));
  assert(!due("23:59").includes("legacy-hangup"));
  assert(!due("06:10", all, {}, 23).includes("legacy-hangup"));
});

test("旧的全量执行记录按任务衔接，未执行项与后续场次仍然按时运行", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE roles(id TEXT PRIMARY KEY); CREATE TABLE runs(n INTEGER PRIMARY KEY,id TEXT,kind TEXT,start INTEGER,end INTEGER,status TEXT,results TEXT); INSERT INTO roles VALUES ('r')",
    );
    db.prepare("INSERT INTO runs VALUES (1,'r','auto',?,?,'partial',?)").run(
      at("08:00"),
      at("08:05"),
      JSON.stringify({
        2: { status: "completed" },
        "legacy-hangup": { status: "deferred" },
      }),
    );
    let now = at("08:40");
    const table = createTimetable(
      db,
      async () => ({ raw: config }),
      () => now,
    );
    await table.refresh();
    const p = { ...plan, tasks: ["2", "3", "legacy-hangup"] };
    const current = table.select("r", p);
    assert.deepEqual(
      current.due.map((t) => t.id),
      ["3"],
    );
    assert.equal(current.upcoming["legacy-hangup"], at("12:05"));
    assert.equal(current.upcoming["2"], at("17:10"));
    table.record("r", current.due[0]);
    now = at("12:05");
    assert.deepEqual(
      table.select("r", p).due.map((t) => t.id),
      ["legacy-hangup"],
    );
  } finally {
    db.close();
  }
});

test("咸将塔每小时只安排一轮，变异塔章奖排除白名单期和寻宝尾期", () => {
  const raw = {
    ConstantConf: { towerEnergyMax: 10, towerEnergyUp: 1800 },
    EvoTowerScheduleConf: [
      {
        id: 7,
        evoTowerWhiteListStart: zero / 1000,
        evoTowerStart: at("12:00") / 1000,
        evoTowerEnd: at("18:00") / 1000,
        evoGachaEnd: at("23:59") / 1000,
      },
    ],
  };
  const cal = buildCalendar(raw, zero);
  const list = (id) => cal.filter((s) => s.id === id && s.at < zero + 86400000);
  assert.equal(list("tower").length, 24);
  for (const [hour, slot] of list("tower").entries()) {
    assert.equal(slot.at, zero + (hour * 60 + 12) * 60000);
    assert.equal(slot.until, Math.min(slot.at + 55 * 60000, zero + 86400000));
  }
  assert.equal(list("tower-rewards").length, 6);
  assert(!selectSchedule(cal, plan, at("13:00")).upcoming.tower);
  const p = { ...plan, tasks: ["tower", "tower-rewards"] };
  const selection = selectSchedule(cal, p, at("13:15"));
  assert.equal(selection.due.filter((t) => t.id === "tower").length, 1);
  assert.equal(selection.upcoming.tower, at("13:12"));
  assert.equal(
    selectSchedule(cal, p, at("13:15"), { tower: at("13:12") }).upcoming.tower,
    at("14:12"),
  );
  assert(
    !selectSchedule(cal, p, at("14:07")).due.some((s) => s.id === "tower"),
  );
  assert.equal(
    buildCalendar({}, zero).some((s) => s.id === "tower"),
    false,
  );
  assert.deepEqual(
    list("evo-tower-rewards").map((s) => s.at),
    [at("12:20"), at("16:20"), at("17:30")],
  );
  assert(
    !selectSchedule(cal, plan, at("18:00")).due.some(
      (s) => s.id === "evo-tower-rewards",
    ),
  );
});

test("新授权费用、免费资源、变异塔和周常按各自窗口排程", () => {
  const raw = {
    ...config,
    ConstantConf: {
      ...config.ConstantConf,
      towerEnergyMax: 10,
      towerEnergyUp: 1800,
      dreamTime: 172800,
      dreamUnlock: [3, 7],
      evoTowerEnergyMax: 10,
      evoTowerEnergyUp: 1800,
    },
  };
  const cal = buildCalendar(raw, zero);
  const free = defaults(true);
  for (const id of [
    "12",
    "7",
    "evo-fight",
    "study",
    "club-boss",
    "bottle-auto",
  ])
    assert(!free.tasks.includes(id));
  const full = { ...all, spend: ["market", "box-all"] };
  assert(validPlan(full));
  const pick = (t, plan = full) =>
    selectSchedule(cal, plan, t).due.map((s) => s.id);
  assert(pick(at("00:26")).includes("12"));
  assert(!pick(at("00:26"), { ...free, enabled: true }).includes("12"));
  assert(pick(at("07:21")).includes("evo-fight"));
  assert(!pick(at("09:30")).includes("evo-fight"));
  assert(!pick(at("23:30")).includes("club-boss"));
  assert(!pick(at("12:00")).includes("dream-team"));
  assert(pick(at("12:00", 23)).includes("dream-team"));
  for (const id of options.map((t) => t.id))
    assert(
      cal.some((s) => s.id === id),
      id,
    );
});

test("挂机和盐罐增加频次、下午营地和晚间补查只在授权与游戏窗口内生效", () => {
  const cal = calendar();
  const times = (id) =>
    cal.filter((s) => s.id === id && s.at < at("00:00", 23)).map((s) => s.at);
  const every = (hour, minute) =>
    Array.from(
      { length: 24 / hour },
      (_, i) => zero + (i * hour * 60 + minute) * 60000,
    );
  assert.deepEqual(times("daily-boss"), [
    at("09:30"),
    at("15:30"),
    at("21:30"),
  ]);
  assert.deepEqual(times("club-boss"), [at("09:35"), at("15:35"), at("22:35")]);
  assert.deepEqual(times("camp-attack"), [
    at("10:10"),
    at("15:00"),
    at("21:00"),
  ]);
  assert.deepEqual(times("hangup-help"), every(4, 32));
  assert.deepEqual(times("hangup-income"), every(2, 35));
  assert.deepEqual(times("5"), [...every(2, 35), at("23:15")]);
  assert.deepEqual(times("bottle-auto"), every(1, 35));
  assert.deepEqual(
    times("14"),
    [...every(1, 35), at("23:15")].sort((a, b) => a - b),
  );
  for (const id of ["gift", "cards", "collection"])
    assert.deepEqual(times(id), [at("00:10"), at("21:40")]);
  assert(!due("21:40", plan).includes("daily-boss"));
  assert(!due("23:30").includes("club-boss"));
  assert(!due("22:00").includes("camp-attack"));
  const marks = {
    "camp-attack": at("10:10"),
    "daily-boss": at("09:30"),
    "club-boss": at("09:35"),
  };
  const { upcoming } = schedule("14:58", all, marks);
  assert.equal(upcoming.camp, at("15:00"));
  assert.equal(upcoming["daily-boss"], at("15:30"));
  assert.equal(upcoming["club-boss"], at("15:35"));
  assert.equal(
    schedule("21:31", all).due.find((s) => s.id === "daily-boss").at,
    at("21:30"),
  );
});

test("盐杯按竞猜截止时间排两轮，短窗口不重复，不越界补做", () => {
  const plan = { ...defaults(true), enabled: true };
  assert(!plan.tasks.includes("salt-cup"));
  const p = { ...plan, tasks: ["salt-cup"], cupPick: 2 };
  assert(validPlan(p));
  for (const cupPick of [0, 4, "1", undefined, null])
    assert(!validPlan({ ...p, cupPick }));
  assert.equal(schedule("08:00", p).upcoming["salt-cup"], at("13:00"));
  assert.deepEqual(due("13:00", p), ["salt-cup"]);
  assert(!due("13:00", plan).includes("salt-cup"));
  assert.deepEqual(due("13:45", p, { "salt-cup": at("13:00") }), ["salt-cup"]);
  assert.deepEqual(due("14:00", p), []);
  const short = buildCalendar(
    {
      FootballMatchScheduleConf: [
        {
          id: 1,
          betStart: at("13:55") / 1000,
          betEnd: at("14:00") / 1000,
          matchStart: at("14:00") / 1000,
        },
      ],
    },
    zero,
  ).filter((s) => s.id === "salt-cup");
  assert.deepEqual(
    short.map((s) => [s.at, s.until]),
    [[at("13:55"), at("14:00")]],
  );
});
test("灯神只读旧授权不触发挑战，深海挑战沿用星期限制", () => {
  const a = { ...defaults(true), enabled: true };
  for (const id of ["genie-auto", "deep-auto"]) assert(!a.tasks.includes(id));
  const old = { ...a, tasks: ["genie-fight", "deep-fight"] };
  assert.deepEqual(due("10:40", old), old.tasks);
  const both = { ...a, tasks: ["genie-auto", "deep-auto"] };
  assert.deepEqual(due("10:30", both), ["genie-auto"]);
  assert.deepEqual(due("10:40", both), both.tasks);
  assert.deepEqual(due("10:40", { ...both, weekdays: [1] }), ["genie-auto"]);
});
