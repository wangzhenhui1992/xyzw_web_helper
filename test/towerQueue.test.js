import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createScheduler } from "../automation/scheduler.js";
import { defaults, goals } from "../src/tasks/plan.js";
import { buildCalendar } from "../src/tasks/schedule.js";
import { currentRole } from "./helpers/currentRole.js";

const day = Date.parse("2026-12-21T00:00:00+08:00");
const raw = {
  DailyTaskConf: goals.map((g, i) => ({
    id: i + 1,
    completeCondition: g.condition,
    completeValue: g.count,
  })),
  DayLimitConf: [{ id: 1, limit: 20 }],
  WeekLimitConf: [{ id: 1, limit: 100 }],
  ConstantConf: { stayRewardTime: 5, towerEnergyMax: 10, towerEnergyUp: 1800 },
  ModuleConf: { 10003: { condition: [{ type: 1, value: 51 }] } },
  TowerReward: { 1: { id: 1 } },
};

function gameRole(roleId) {
  return {
    roleId,
    levelId: 51,
    statistics: {},
    statisticsTime: {},
    items: {},
    tower: { id: 1, energy: 7, reward: {} },
    dailyTask: {
      dailyTime: day / 1000,
      weekTime: day / 1000,
      complete: { 1: 1 },
      dailyPoint: 0,
      weekPoint: 0,
      dailyReward: {},
      weekReward: {},
    },
  };
}

async function fixture(t, enabled = false) {
  const dir = mkdtempSync(join(tmpdir(), "xyzw-tower-queue-"));
  const roles = { a: gameRole(81), b: gameRole(82) };
  const fights = [];
  const slots = buildCalendar(raw, day).filter(
    (s) => s.id === "tower" && s.at >= day + 8 * 3600000,
  );
  let now = slots[0].at;
  let sending = 0;
  let peak = 0;
  let onFight;
  const options = {
    path: join(dir, "queue.sqlite"),
    key: Buffer.alloc(32, 17),
    now: () => now,
    sleep: async (delay) => {
      now += delay;
    },
    configuration: async () => ({ raw, battleVersion: 123 }),
    transport: async (token) => {
      const id = token.slice(-1);
      const role = roles[id];
      assert.ok(role);
      return {
        close() {},
        async send(cmd, params) {
          peak = Math.max(peak, ++sending);
          try {
            // Leave a pending request so parallel runs cannot pass as serial.
            await setImmediate();
            if (cmd === "role_getroleinfo")
              return { role: structuredClone(role) };
            if (cmd === "tower_getinfo") return {};
            assert.equal(cmd, "fight_starttower");
            assert.deepEqual(params, { battleVersion: 123 });
            assert.ok(role.tower.energy > 0);
            fights.push(id);
            role.tower.energy--;
            onFight?.(id);
            return {
              battleData: { result: { sponsor: { ext: { curHP: 0 } } } },
            };
          } finally {
            sending--;
          }
        },
      };
    },
  };
  let service = createScheduler(options);
  t.after(() => {
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  for (const id of Object.keys(roles)) {
    await service.authorize({ id, token: `synthetic-tower-${id}`, name: id });
    service.configure(currentRole(service, id), {
      ...defaults(),
      enabled,
      tasks: ["tower"],
    });
  }
  return {
    roles,
    fights,
    service,
    peak: () => peak,
    watch(callback) {
      onFight = callback;
    },
    restart() {
      service.close();
      service = createScheduler(options);
      return service;
    },
    nextSlot() {
      now = slots[1].at;
    },
  };
}

async function drain(service) {
  for (let i = 0; i < 256; i++) {
    await setImmediate();
    const status = service.status();
    if (!status.roles.some((r) => r.busy)) return status.runs;
  }
  assert.fail("普通塔队列没有结束");
}

test("普通塔每五战轮转，两个角色串行用完鱼干，每个角色只写一条记录", async (t) => {
  const { service, fights, roles, peak } = await fixture(t);
  service.enqueue(currentRole(service, "a"), "tower");
  service.enqueue(currentRole(service, "b"), "tower");
  const numbers = service.status().runs.map((r) => r.n);
  const runs = await drain(service);
  assert.equal(peak(), 1);
  assert.equal(fights.join(""), "aaaaabbbbbaabb");
  assert.equal(fights.length, 14);
  assert.equal(runs.length, 2);
  assert.deepEqual(
    runs.map((r) => r.n),
    numbers,
  );
  for (const id of ["a", "b"]) {
    assert.equal(fights.filter((target) => target === id).length, 7);
    assert.equal(roles[id].tower.energy, 0);
    const run = runs.find((r) => r.id === id);
    assert.equal(run.status, "done");
    assert.equal(run.mode, "tower");
    assert.equal(run.kind, "manual");
  }
});

test("另一角色开始挑战时停止已让出队列的角色，不恢复扣减或影响下一角色", async (t) => {
  const { service, watch, roles, fights } = await fixture(t);
  watch((id) => {
    if (id === "b" && roles.b.tower.energy === 6) service.stop("a");
  });
  service.enqueue(currentRole(service, "a"), "tower");
  service.enqueue(currentRole(service, "b"), "tower");
  const runs = await drain(service);
  assert.equal(runs.length, 2);
  assert.equal(runs.find((r) => r.id === "a").status, "stopped");
  assert.equal(runs.find((r) => r.id === "b").status, "done");
  assert.equal(roles.a.tower.energy, 2);
  assert.equal(roles.b.tower.energy, 0);
  assert.equal(fights.join(""), "aaaaabbbbbbb");
});

test("普通塔轮转完成后同日重启不会重打本时段，下一时段才使用新增鱼干", async (t) => {
  const { service, roles, fights, restart, nextSlot } = await fixture(t, true);
  service.tick();
  const initial = await drain(service);
  assert.equal(initial.length, 2);
  assert.ok(initial.every((r) => r.kind === "auto" && r.status === "done"));
  assert.equal(fights.length, 14);
  roles.a.tower.energy = 2;
  roles.b.tower.energy = 1;
  const resumed = restart();
  resumed.tick();
  assert.deepEqual(
    (await drain(resumed)).map((r) => r.n),
    initial.map((r) => r.n),
  );
  assert.equal(fights.length, 14);
  nextSlot();
  resumed.tick();
  assert.equal((await drain(resumed)).length, 4);
  assert.equal(fights.length, 17);
  assert.equal(roles.a.tower.energy + roles.b.tower.energy, 0);
});

test("轮转期间另一角色的战斗不能覆盖先前角色的余额变化", async (t) => {
  const { service, roles, fights, watch } = await fixture(t);
  watch((id) => {
    if (id === "b" && roles.b.tower.energy === 6) roles.a.tower.energy = 0;
  });
  service.enqueue(currentRole(service, "a"), "tower");
  service.enqueue(currentRole(service, "b"), "tower");
  const runs = await drain(service);
  const first = runs.find((r) => r.id === "a");
  assert.equal(first.status, "partial");
  assert.match(first.results.tower.note, /轮转期间/);
  assert.equal(fights.filter((id) => id === "a").length, 5);
  assert.equal(roles.b.tower.energy, 0);
});
