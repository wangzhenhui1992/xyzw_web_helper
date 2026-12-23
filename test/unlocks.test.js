import assert from "node:assert/strict";
import test from "node:test";
import { defaults } from "../src/tasks/plan.js";
import { canRun, taskLocks, unlockRequirement } from "../src/tasks/unlocks.js";

test("逐项比较主线与主公等级，临界值本身可用，两个条件不能互相代替", () => {
  const gates = [
    [11, ["points", "weekly-points", "signin", "gift", "cards"]],
    [26, ["5"]],
    [31, ["3"]],
    [51, ["14", "tower", "tower-rewards"]],
    [61, ["12"]],
    [101, ["6", "fish"]],
    [201, ["club", "camp", "camp-attack", "boss"]],
    [401, ["13", "gacha"]],
    [1001, ["dream"]],
    [3001, ["sweeps", "tickets", "deep-sea", "genie-auto", "refine"]],
    [4000, ["purchase"]],
    [
      4001,
      [
        "collection",
        "weird-tower-tasks",
        "weird-tower-free",
        "evo-tower-rewards",
      ],
    ],
    [6001, ["apex-guess", "deep-auto"]],
    [8001, ["legacy-hangup"]],
  ];
  for (const [threshold, tasks] of gates) {
    for (const key of tasks) {
      const before = taskLocks({ levelId: threshold - 1, level: 6100 });
      assert.match(before[key], new RegExp(`主线.*${threshold}`), key);
      assert.equal(
        taskLocks({ levelId: threshold, level: 6100 })[key],
        undefined,
        key,
      );
    }
  }
  const low = taskLocks({ level: 4000, levelId: 8001 });
  assert.match(low.peach, /主公.*4001/);
  assert.match(low["legacy-hangup"], /主公.*6000/);
  assert.equal(low.collection, undefined);
  assert.equal(taskLocks({ level: 4001, levelId: 4000 }).peach, undefined);
  assert.match(taskLocks({ level: 10, levelId: 4001 }).gacha, /主公.*11/);
  assert.equal(taskLocks({ level: 11, levelId: 401 }).gacha, undefined);
  assert.match(unlockRequirement("B38"), /主公.*4001.*3 赛季/);
  assert.match(unlockRequirement("C22"), /主线.*4001.*7 赛季/);
});

test("实时配置与回执都按角色生效，缺失等级和异常条件不会放行", () => {
  const role = { levelId: 4001, level: 4001 };
  const config = {
    ModuleConf: { 10135: { condition: [{ type: 1, value: 4501 }] } },
    ActivityConf: { 17: { condition: [{ type: 1, value: 5001 }] } },
  };
  const locks = taskLocks(role, config);
  assert.match(locks.collection, /4501/);
  assert.match(locks.gift, /5001/);
  assert.equal(locks.cards, undefined);
  assert.equal(taskLocks(role).collection, undefined);
  for (const value of [
    null,
    undefined,
    Number.NaN,
    Infinity,
    -1,
    4000.9,
    "4001",
  ]) {
    assert.match(
      taskLocks({ levelId: value, level: 4001 }).collection,
      /待同步/,
    );
    assert.match(taskLocks({ level: value, levelId: 4001 }).peach, /待同步/);
  }
  for (const condition of [
    null,
    [],
    [{ type: 2, value: 1 }],
    [{ type: 1, value: 0 }],
    [
      { type: 1, value: 1 },
      { type: 11, value: 4 },
    ],
  ]) {
    assert.match(
      taskLocks(role, { ModuleConf: { 10135: { condition } } }).collection,
      /待核实/,
    );
  }
  const novice = taskLocks({ ...role, isNewBee: true });
  assert.match(novice["weird-tower-free"], /新手期/);
  assert.match(novice["evo-tower-rewards"], /新手期/);
  assert.match(novice.points, /新手期/);
  assert.match(novice["7"], /新手期/);
  assert.equal(novice.box, undefined);
  assert.equal(taskLocks({ levelId: 1 }).recruit, undefined);
  assert.equal(novice.collection, undefined);
  assert.equal(
    taskLocks({ ...role, isNewBee: false })["evo-tower-rewards"],
    undefined,
  );
});

test("角色计划保留授权，无可用项目时只能同步，升级自动恢复可执行项", () => {
  const plan = {
    ...defaults(),
    tasks: ["collection", "peach", "legacy-hangup", "deep-sea"],
  };
  const locks = taskLocks({ levelId: 2000, level: 3500 });
  for (const mode of [
    "all",
    "rewards",
    "weekly",
    "events",
    "collection",
    "peach",
    "7",
  ])
    assert.equal(canRun(plan, mode, locks), false, mode);
  assert(canRun(plan, "overview-sync", locks));
  assert(canRun(plan, "all", taskLocks({ levelId: 4001, level: 3500 })));
  assert(canRun({ ...plan, spend: ["box"] }, "all", locks));
  assert.deepEqual(plan.tasks, [
    "collection",
    "peach",
    "legacy-hangup",
    "deep-sea",
  ]);
});
