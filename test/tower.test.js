import assert from "node:assert/strict";
import test from "node:test";
import { runTower } from "../src/tasks/tower.js";

function fixture() {
  const config = {
    ModuleConf: { 10003: { condition: [{ type: 1, value: 51 }] } },
    ConstantConf: { towerEnergyMax: 10, towerEnergyUp: 1800 },
    TowerReward: { 1: { id: 1 }, 2: { id: 2 } },
  };
  const role = { levelId: 51, tower: { id: 9, energy: 1, reward: {} } };
  const calls = [];
  const write = async (cmd, params) => {
    calls.push([cmd, params]);
    if (cmd === "tower_claimreward") {
      role.tower.reward[params.rewardId] = true;
      role.tower.energy += 10;
      return {};
    }
    assert.equal(cmd, "fight_starttower");
    role.tower.id++;
    role.tower.energy--;
    return { battleData: { result: { sponsor: { ext: { curHP: 100 } } } } };
  };
  const run = (opts) =>
    runTower({
      role: structuredClone(role),
      readRole: async () => {
        calls.push(["read"]);
        return structuredClone(role);
      },
      write,
      config,
      battleVersion: 123,
      challenge: true,
      claim: true,
      ...opts,
    });
  return { role, config, run, calls };
}

test("普通塔只读核对按十层一章计算进度，不触发领奖或战斗", async () => {
  const { role, run, calls } = fixture();
  role.tower = { id: 20, energy: 0, reward: { 1: true } };
  const result = await run({ challenge: false, claim: false });
  assert.deepEqual(result.tower, {
    cleared: 20,
    total: 20,
    pending: 1,
    energy: 0,
  });
  assert.deepEqual(calls, []);
});

test("普通塔到顶后不再消耗，通关后按角色回读领取正确章奖，最后一章也能领取", async () => {
  const { role, run, calls } = fixture();
  role.tower = { id: 19, energy: 1, reward: { 1: true } };
  const result = await run();
  assert.equal(result.status, "completed");
  assert.deepEqual(result.tower, {
    cleared: 20,
    total: 20,
    pending: 0,
    energy: 10,
  });
  assert.deepEqual(calls, [
    ["fight_starttower", { battleVersion: 123 }],
    ["read"],
    ["tower_claimreward", { rewardId: 2 }],
    ["read"],
  ]);
  calls.length = 0;
  assert.equal((await run()).status, "skipped");
  assert.deepEqual(calls, []);
});

test("普通塔先领章节补给，超过恢复上限后仍继续，打到塔顶领取末章奖", async () => {
  const { role, run, calls } = fixture();
  role.tower = { id: 10, energy: 2, reward: {} };
  const result = await run();
  assert.equal(result.status, "completed");
  assert.deepEqual(result.tower, {
    cleared: 20,
    total: 20,
    pending: 0,
    energy: 12,
  });
  assert.deepEqual(
    calls.filter(([cmd]) => cmd === "tower_claimreward"),
    [
      ["tower_claimreward", { rewardId: 1 }],
      ["tower_claimreward", { rewardId: 2 }],
    ],
  );
  assert.equal(calls.filter(([cmd]) => cmd === "fight_starttower").length, 10);
  assert.equal(calls.filter(([cmd]) => cmd === "read").length, 12);
});

test("确认扣费的连败继续打同层，连续使用超过十条鱼干直至余额为零", async () => {
  const { role, run, calls } = fixture();
  role.tower = { id: 4, energy: 14, reward: {} };
  let fights = 0;
  const result = await run({
    write: async (cmd) => {
      assert.equal(cmd, "fight_starttower");
      fights++;
      role.tower.energy--;
      return { battleData: { result: { sponsor: { ext: { curHP: 0 } } } } };
    },
  });
  assert.equal(fights, 14);
  assert.equal(calls.length, 14);
  assert.equal(result.status, "completed");
  assert.match(result.reason, /14 场/);
  assert.deepEqual(result.tower, {
    cleared: 4,
    energy: 0,
    pending: 0,
    total: 20,
  });
});

test("通关补给无论战后还是领奖后到账均使用，连胜转连败也用到零", async () => {
  for (const atBattle of [true, false]) {
    const { role, run } = fixture();
    let fights = 0;
    let claims = 0;
    const result = await run({
      write: async (cmd) => {
        if (cmd === "tower_claimreward") {
          claims++;
          role.tower.reward[1] = true;
          if (!atBattle) role.tower.energy += 10;
          return {};
        }
        assert.equal(cmd, "fight_starttower");
        const win = ++fights <= 4;
        role.tower.energy--;
        if (win) role.tower.id++;
        if (fights === 1 && atBattle) role.tower.energy += 10;
        return {
          battleData: { result: { sponsor: { ext: { curHP: win ? 50 : 0 } } } },
        };
      },
    });
    assert.equal(fights, 11);
    assert.equal(claims, 1);
    assert.equal(result.tower.energy, 0);
    assert.equal(result.tower.cleared, 13);
    assert.match(result.reason, /11 场/);
  }
});

test("鱼干扣除异常、异常补给和同章重复补给均不继续", async () => {
  for (const [hp, energy, bonus] of [
    [0, 1, 0],
    [0, 2, 0],
    [1, 3, 0],
    [1, 10, 10],
    [1, 0, 20],
  ]) {
    const { role, run } = fixture();
    let fights = 0;
    const result = await run({
      write: async (cmd) => {
        if (cmd === "tower_claimreward") {
          role.tower.reward[1] = true;
          role.tower.energy += bonus;
          return {};
        }
        assert.equal(++fights, 1);
        if (hp) role.tower.id++;
        role.tower.energy = energy;
        return { battleData: { result: { sponsor: { ext: { curHP: hp } } } } };
      },
    });
    assert.equal(result.status, "deferred");
    assert.equal(fights, 1);
  }
});

test("普通塔挑战和领奖各自授权，未领上座塔奖不继续挑战，零鱼干也能只领奖", async () => {
  const { run, calls } = fixture();
  const result = await run({ claim: false });
  assert.equal(result.tower.pending, 1);
  assert.deepEqual(calls, [
    ["fight_starttower", { battleVersion: 123 }],
    ["read"],
  ]);
  calls.length = 0;
  await run({ claim: false });
  assert.deepEqual(calls, []);
  assert.equal(
    (await run({ challenge: false, battleVersion: undefined })).status,
    "completed",
  );
  assert.deepEqual(calls, [["tower_claimreward", { rewardId: 1 }], ["read"]]);
});

test("普通塔从第 0 层开始不会领第 0 章，通关只核对最后一章", async () => {
  const { role, run, calls } = fixture();
  role.tower.id = 0;
  const first = await run();
  assert.equal(first.tower.cleared, 1);
  assert.deepEqual(calls, [
    ["fight_starttower", { battleVersion: 123 }],
    ["read"],
  ]);
  calls.length = 0;
  role.tower.id = 20;
  assert.equal((await run()).tower.pending, 0);
  assert.deepEqual(calls, [["tower_claimreward", { rewardId: 2 }], ["read"]]);
});

test("普通塔未开启、无鱼干、状态或配置不可信时禁止战斗", async () => {
  for (const change of [
    ({ role }) => {
      role.levelId = 50;
    },
    ({ role }) => {
      delete role.levelId;
    },
    ({ role }) => {
      role.tower.energy = 0;
    },
    ({ role }) => {
      role.tower.energy = "2";
    },
    ({ role }) => {
      role.tower.id = -1;
    },
    ({ role }) => {
      role.tower.id = 21;
    },
    ({ role }) => {
      delete role.tower.reward;
    },
    ({ role }) => {
      role.tower.reward = { 1: true };
    },
    ({ role }) => {
      role.tower = { id: 10, energy: 1, reward: { 1: "false" } };
    },
    ({ role }) => {
      role.tower = { id: 10, energy: 1, reward: { 1: 1797900000000 } };
    },
    ({ config }) => {
      delete config.ModuleConf;
    },
    ({ config }) => {
      delete config.TowerReward[1];
    },
    ({ config }) => {
      config.ConstantConf.towerEnergyUp = 0;
    },
  ]) {
    const f = fixture();
    change(f);
    assert.notEqual((await f.run()).status, "completed");
    assert.deepEqual(f.calls, []);
  }
  const { run, calls } = fixture();
  assert.equal((await run({ battleVersion: 0 })).status, "deferred");
  assert.deepEqual(calls, []);
});

test("普通塔失败或战斗回读无法证实只前进一层时，停止且不补发战斗或领奖", async () => {
  for (const [hp, id, status] of [
    [0, 9, "deferred"],
    [10, 9, "deferred"],
    [10, 11, "deferred"],
    [0, 10, "deferred"],
    [undefined, 10, "deferred"],
  ]) {
    const { role, run, calls } = fixture();
    const result = await run({
      write: async (cmd) => {
        calls.push([cmd]);
        role.tower.id = id;
        return { battleData: { result: { sponsor: { ext: { curHP: hp } } } } };
      },
    });
    assert.equal(result.status, status);
    assert.deepEqual(calls, [["fight_starttower"], ["read"]]);
  }
});

test("普通塔回读未确认章奖时不再战斗，断线和游戏错误交给调度器处理", async () => {
  const { role, run, calls } = fixture();
  role.tower.id = 10;
  const result = await run({
    write: async (cmd) => {
      calls.push([cmd]);
      return { reward: [{}] };
    },
  });
  assert.equal(result.status, "deferred");
  assert.deepEqual(calls, [["tower_claimreward"], ["read"]]);
  await assert.rejects(
    run({
      readRole: async () => {
        throw new Error("连接中断");
      },
    }),
    /连接中断/,
  );
  const error = Object.assign(new Error("游戏拒绝"), { gameCode: 200400 });
  await assert.rejects(
    run({
      write: async () => {
        throw error;
      },
    }),
    error,
  );
});

test("普通塔战后历史章奖标记丢失，不重复领取之前的奖励", async () => {
  const { run, calls, role } = fixture();
  role.tower = { id: 11, energy: 2, reward: { 1: true } };
  const result = await run({
    readRole: async () => {
      role.tower.reward = {};
      return structuredClone(role);
    },
  });
  assert.equal(result.status, "deferred");
  assert.deepEqual(calls, [["fight_starttower", { battleVersion: 123 }]]);
});

test("普通塔的秒级领奖时间是已领凭证，未来标记和毫秒值不作数", async () => {
  const f = fixture();
  const at = 1797900000;
  f.role.tower = { id: 10, energy: 4, reward: { 1: at } };
  const opts = { now: () => at * 1000, challenge: false };
  assert.equal((await f.run(opts)).tower.pending, 0);
  f.role.tower.reward[1] = at + 120;
  assert.equal((await f.run(opts)).status, "deferred");
  f.role.tower.reward[1] = at * 1000;
  assert.equal((await f.run(opts)).status, "deferred");
  assert.deepEqual(f.calls, []);
  f.role.tower.reward = {};
  const receipt = await f.run({
    ...opts,
    write: async () => {
      f.role.tower.reward[1] = at;
    },
  });
  assert.equal(receipt.status, "completed");
  assert.equal(receipt.tower.pending, 0);
});

test("高层普通塔只返回几条领奖记录时不追领历史章节", async () => {
  const f = fixture();
  f.config.TowerReward = Object.fromEntries(
    Array.from({ length: 450 }, (_, index) => [index + 1, { id: index + 1 }]),
  );
  const reward = Object.fromEntries(
    Array.from({ length: 6 }, (_, i) => [300 - i, 1700000000]),
  );
  f.role.tower = { id: 3000, energy: 2, reward };
  assert.equal((await f.run({ challenge: false })).tower.pending, 0);
  f.role.tower.id = 3013;
  assert.equal((await f.run({ challenge: false })).tower.pending, 0);
  assert.deepEqual(f.calls, []);
  f.role.tower.id = 3010;
  const result = await f.run({
    challenge: false,
    write: async (cmd, args) => {
      f.calls.push([cmd, args]);
      delete reward[295];
      reward[301] = 1700000100;
    },
  });
  assert.equal(result.status, "completed");
  assert.equal(result.tower.pending, 0);
  assert.deepEqual(f.calls, [
    ["tower_claimreward", { rewardId: 301 }],
    ["read"],
  ]);
});
