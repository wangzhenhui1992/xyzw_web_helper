import assert from "node:assert/strict";
import { test } from "node:test";
import * as plan from "../src/tasks/plan.js";
import * as unlocks from "../src/tasks/unlocks.js";
import { loadModule } from "./helpers/loadModule.js";

const { taskReview, cycleColumns, cycleCell, canRunCycle } = await loadModule(
  new URL("../src/tasks/cycleProgress.js", import.meta.url),
  {
    "@/tasks/catalog": { cycleWindow: () => ({}) },
    "@/tasks/plan": plan,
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
    plan: plan.defaults(),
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
    assert.equal(cell.label, "待核实");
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
