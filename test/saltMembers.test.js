import assert from "node:assert/strict";
import { test } from "node:test";
import { reactive } from "vue";
import {
  battlefieldRosters,
  createSaltBatchRequest,
  createSaltQueue,
  memberList,
  memberSummary,
  waitBetweenClubs,
} from "../src/utils/saltMembers.js";

test("盐场只等待统一重连，重试结束后提示手动连接，停止会取消续查", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = reactive({
    selectedToken: { id: "a" },
    reconnectingTokenId: "a",
    wsConnections: {
      a: { status: "disconnected", connectedAt: "已连接过", closeCode: 1006 },
    },
    getWebSocketStatus(id) {
      return this.wsConnections[id].status;
    },
    selectToken: () => assert.fail("不应由盐场发起重连"),
  });
  const controller = new AbortController();
  const notices = [];
  const { request } = createSaltBatchRequest(
    store,
    "a",
    controller.signal,
    (text) => notices.push(text),
  );
  const pending = request("legion_getinfobyid", { legionId: 2 });
  assert.match(notices[0], /1006/);
  t.mock.timers.tick(60000);
  await Promise.resolve();
  assert.match(notices.at(-1), /正在尝试重连/);
  store.reconnectingTokenId = null;
  await Promise.resolve();
  await Promise.resolve();
  assert.match(notices.at(-1), /手动连接/);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  store.wsConnections.a.status = "connected";
  await Promise.resolve();
  assert.equal(notices.length, 2);
});

test("盐场重连前切换角色或停止查询，不会重新选中原角色", async () => {
  for (const action of ["切换", "停止"]) {
    const controller = new AbortController();
    const store = reactive({
      selectedToken: { id: "a" },
      reconnectingTokenId: "a",
      wsConnections: {
        a: { status: "disconnected", connectedAt: "已连接过", closeCode: 1006 },
      },
      getWebSocketStatus: () => "disconnected",
      selectToken: () => assert.fail("不应重连"),
    });
    const { request } = createSaltBatchRequest(
      store,
      "a",
      controller.signal,
      () => {},
    );
    const pending = request("rank_getroleinfo", { roleId: 21 });
    if (action === "停止") controller.abort();
    else store.selectedToken.id = "b";
    await assert.rejects(
      pending,
      action === "停止" ? { name: "AbortError" } : /角色已切换/,
    );
  }
});

function memberQuery(send, signal = new AbortController().signal) {
  const store = {
    selectedToken: { id: "a" },
    wsConnections: { a: { status: "connected" } },
    getWebSocketStatus: () => "connected",
    sendMessageWithPromise: (_, cmd, params, timeout) => {
      assert.equal(cmd, "rank_getroleinfo");
      assert.equal(timeout, 5000);
      assert.equal(params.includeHeroDetail, true);
      assert.equal(params.includePearl, true);
      return send(params.roleId);
    },
  };
  return createSaltBatchRequest(store, "a", signal, () => {}).loadMembers;
}

test("盐场 19 家按顺序加载，切换俱乐部才使用 8–15 秒随机间隔", async () => {
  const delays = [];
  let draw = 0;
  const queue = createSaltQueue(
    async (ms) => delays.push(ms),
    () => [0.1, 0.6, 0.8][draw++ % 3],
  );
  const signal = new AbortController().signal;
  for (let index = 0; index < 19; index++) {
    await queue(signal, async () => {}, index > 0);
  }
  assert.deepEqual(delays.slice(0, 3), [3300, 12200, 13600]);
  assert.equal(delays.filter((ms) => ms >= 8000 && ms <= 15000).length, 18);
});

test("同一家复用蟠桃每批 5 人，等上一批全部返回后才查询下一批", async () => {
  const members = memberList(Array.from({ length: 12 }, (_, i) => i + 1));
  const batches = [];
  let active = 0;
  let peak = 0;
  const load = memberQuery(async (id) => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return { roleInfo: { roleId: id } };
  });
  await load(members, (batch) => {
    assert.equal(active, 0);
    batches.push(batch.length);
  });
  assert.deepEqual(batches, [5, 5, 2]);
  assert.equal(peak, 5);
  assert.ok(members.every((member) => member.loaded));
  const repeated = memberList([12]);
  await load(repeated, () => assert.fail("已查角色无需重复请求"));
  assert.equal(repeated[0].loaded, true);
});

test("同批两人断线共用一次重连，已返回的成员不重查", async () => {
  const members = memberList([1, 2, 3, 4, 5, 6]);
  const ids = [];
  const store = reactive({
    selectedToken: { id: "a" },
    wsConnections: { a: { status: "connected", connectedAt: "已连接" } },
    getWebSocketStatus() {
      return this.wsConnections.a.status;
    },
    async sendMessageWithPromise(_, cmd, { roleId }) {
      ids.push(roleId);
      if (ids.length <= 5 && [2, 4].includes(roleId)) {
        this.wsConnections.a.status = "disconnected";
        this.wsConnections.a.closeCode = 1006;
        this.reconnectingTokenId = "a";
        throw new Error("连接已关闭");
      }
      return { roleInfo: { roleId } };
    },
  });
  const { loadMembers } = createSaltBatchRequest(
    store,
    "a",
    new AbortController().signal,
    () => {},
  );
  const pending = loadMembers(members, () => {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(ids, [1, 2, 3, 4, 5]);
  store.reconnectingTokenId = null;
  store.wsConnections.a = { status: "connected" };
  await pending;
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 2, 4, 6]);
  assert.ok(members.every((member) => member.loaded));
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

test("切换俱乐部等待时可取消，停止后忽略未完成的响应，继续时跳过已查成员", async () => {
  const controller = new AbortController();
  const waiting = waitBetweenClubs(controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: "AbortError" });
  const members = [{ id: 1, loaded: true }, { id: 2 }, { id: 3 }];
  const next = new AbortController();
  const ids = [];
  const load = memberQuery(async (id) => {
    ids.push(id);
    await Promise.resolve();
    return { roleInfo: { roleId: id } };
  }, next.signal);
  const pending = load(members, () => {});
  next.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(members[1].loaded, undefined);
  const resume = memberQuery(async (id) => {
    ids.push(id);
    return { roleInfo: { roleId: id } };
  });
  await resume(members, () => {});
  assert.deepEqual(ids, [2, 3, 2, 3]);
});

test("遇到服务端错误不发下一批，保留同批成功的成员且不自动重试", async () => {
  const calls = [];
  const members = memberList([1, 2, 3, 4, 5, 6]);
  const load = memberQuery(async (id) => {
    calls.push(id);
    if (id === 2) throw new Error("200400");
    return { roleInfo: { roleId: id } };
  });
  await assert.rejects(
    load(members, () => {}),
    /200400/,
  );
  assert.deepEqual(calls, [1, 2, 3, 4, 5]);
  assert.equal(members[0].loaded, true);
  assert.equal(members[1].loaded, undefined);
  assert.equal(members[4].loaded, true);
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
