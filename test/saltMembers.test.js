import assert from "node:assert/strict";
import { test } from "node:test";
import {
  battlefieldRosters,
  createSaltQueue,
  loadMembers,
  memberList,
  memberSummary,
} from "../src/utils/saltMembers.js";

test("盐场从首条请求开始随机等待，19 家俱乐部及其他入口共享串行间隔", async () => {
  const events = [];
  let draw = 0;
  const queue = createSaltQueue(
    async (ms) => events.push(ms),
    () => [0.1, 0.6, 0.8][draw++ % 3],
  );
  const signal = new AbortController().signal;
  const clubs = Array.from({ length: 19 }, (_, i) => ({
    members: [{ id: i * 2 + 1 }, { id: i * 2 + 2 }],
  }));
  const request = (id, first) =>
    queue(
      signal,
      async () => {
        events.push(`start${id}`);
        await Promise.resolve();
        events.push(`end${id}`);
        return { roleInfo: { roleId: id } };
      },
      first,
    );
  await Promise.all([
    request(100, false),
    loadMembers(clubs, request, signal, () => {}),
  ]);
  assert.deepEqual(events.slice(0, 9), [
    3300,
    "start100",
    "end100",
    12200,
    "start1",
    "end1",
    5400,
    "start2",
    "end2",
  ]);
  assert.equal(events.length, 39 * 3);
  assert.equal(events.filter((e) => e >= 8000).length, 19);
  assert.ok(clubs.every((c) => c.members.every((m) => m.loaded)));
});

test("地图合并参战角色和报名成员，按俱乐部去重且不把数组下标当 ID", () => {
  const clubs = battlefieldRosters({
    legions: {
      1: { id: 1, membersV2: { 120: true, 121: { roleId: "121" } } },
      2: { id: 2, membersV2: [{ roleId: 150 }, 151] },
    },
    roles: {
      120: { legionID: "1", name: "参战者" },
      152: { legionID: 2, name: "新成员" },
    },
  });
  assert.deepEqual(
    clubs.map((c) => c.members.map((m) => m.id)),
    [
      [120, 121],
      [150, 151, 152],
    ],
  );
  assert.equal(clubs[0].members[0].name, "参战者");
  assert.deepEqual(
    memberList([{}, null, 0, { roleInfo: { roleId: "121" } }], {
      121: { name: "一" },
    }).map((m) => m.id),
    [121],
  );
});

test("等待时停止、未完成响应和切换角色均不再写入，继续时跳过已有详情", async () => {
  const controller = new AbortController();
  const queue = createSaltQueue(async () => controller.abort());
  let calls = 0;
  await assert.rejects(
    queue(controller.signal, () => calls++),
    { name: "AbortError" },
  );
  assert.equal(calls, 0);
  const clubs = [{ members: [{ id: 1, loaded: true }, { id: 2 }, { id: 3 }] }];
  const next = new AbortController();
  const ids = [];
  await assert.rejects(
    loadMembers(
      clubs,
      async (id) => {
        ids.push(id);
        next.abort();
        return { roleInfo: { roleId: id } };
      },
      next.signal,
      () => {},
    ),
    { name: "AbortError" },
  );
  await loadMembers(
    clubs,
    async (id) => {
      ids.push(id);
      return { roleInfo: { roleId: id } };
    },
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(ids, [2, 2, 3]);
});

test("遇到服务端错误立即结束，保留已查询的成员且不重试", async () => {
  const calls = [];
  const clubs = [{ members: [{ id: 1 }, { id: 2 }, { id: 3 }] }];
  await assert.rejects(
    loadMembers(
      clubs,
      async (id) => {
        calls.push(id);
        if (id === 2) throw new Error("200400");
        return { roleInfo: { roleId: id } };
      },
      new AbortController().signal,
      () => {},
    ),
    /200400/,
  );
  assert.deepEqual(calls, [1, 2]);
  assert.equal(clubs[0].members[0].loaded, true);
});

test("按蟠桃口径汇总战力、红淬、阵容及功法，拒绝错配的角色", () => {
  const summary = memberSummary(
    {
      roleInfo: {
        roleId: "12",
        name: "成员",
        power: 45000000,
        legacy: { color: 4 },
        heroes: {
          a: {
            heroId: 107,
            battleTeamSlot: 1,
            hB: { active: true },
            equipment: { one: { quenches: [{ colorId: 6 }, { colorId: 3 }] } },
          },
          b: { heroId: 116, battleTeamSlot: 2 },
        },
      },
    },
    { id: 12 },
  );
  assert.equal(summary.redQuench, 1);
  assert.equal(summary.power, 45000000);
  assert.equal(summary.legacy, "宗师");
  assert.equal(summary.holyBeast, 1);
  assert.equal(summary.lineupType, "吕布");
  assert.throws(() => memberSummary({ roleInfo: { roleId: 13 } }, { id: 12 }));
});
