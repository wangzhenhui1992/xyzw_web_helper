import assert from "node:assert/strict";
import test from "node:test";
import { rankedDreamHeroes } from "../src/tasks/dreamHeroes.js";

test("梦境从当前角色全部咸将中按等级、红淬数、武将 ID 取前五名", () => {
  const role = {
    battleTeam: { 0: { heroId: 101 } },
    heroes: {
      101: {
        heroId: 101,
        level: 4000,
        equipment: { 1: { quenchTimes: 6000 } },
      },
      102: { heroId: 102, level: 4000 },
      103: { heroId: 103, level: 4000 },
      104: {
        heroId: 104,
        level: 4000,
        equipment: {
          1: { quenches: [{ colorId: 6 }, { colorId: 5 }, { colorId: 5 }] },
        },
      },
      105: {
        heroId: 105,
        level: 4000,
        equipment: {
          1: { quenches: { 1: { colorId: 6 } } },
          2: { quenches: { 1: { colorId: "6" } } },
        },
      },
      106: { heroId: 106, level: 4001 },
    },
  };
  const before = structuredClone(role);
  assert.deepEqual(rankedDreamHeroes(role), [106, 105, 104, 101, 102]);
  assert.deepEqual(role, before);
});

test("梦境红淬逐件取正反面较高值，不叠加同一件装备的两面", () => {
  const red = { colorId: 6 };
  const two = { 1: red, 2: red };
  const three = { ...two, 3: red };
  const heroes = {
    101: {
      level: 4000,
      equipment: { 1: { quenches: three, quenches2: three } },
    },
    102: {
      level: 4000,
      equipment: { 1: { quenches: two }, 2: { quenches2: two } },
    },
    103: {
      level: 4000,
      equipment: { 1: { quenches: three, quenches2: two } },
    },
  };
  assert.deepEqual(rankedDreamHeroes({ heroes }), [102, 101, 103]);
});

test("梦境不从阵容、碎片或异常的咸将记录中补位", () => {
  const role = {
    battleTeam: { 0: { heroId: 115 } },
    heroes: {
      0: { level: 100 },
      101: { heroId: 102, level: 100 },
      102: { heroId: 102, level: 1 },
      "0102": { level: 200 },
      103: null,
      104: { level: 0 },
      105: { level: 1.5 },
      106: { level: true },
      107: { level: 50 },
      108: { quantity: 99 },
      bogus: { level: 300 },
    },
  };
  assert.deepEqual(rankedDreamHeroes(role), [107, 102]);
  assert.deepEqual(rankedDreamHeroes({ heroes: [{ level: 3 }] }), []);
  assert.deepEqual(rankedDreamHeroes({}), []);
});
