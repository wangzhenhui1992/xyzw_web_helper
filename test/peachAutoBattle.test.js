import assert from "node:assert/strict";
import test from "node:test";
import {
  claimPeachRewards,
  runPeachTurn,
} from "../src/utils/peachAutoBattle.js";

function fixture() {
  const calls = [];
  const self = {
    roleId: 5,
    state: "idle",
    position: { x: 18, y: 20 },
    isOnCar: false,
  };
  const other = {
    roleId: 6,
    state: "idle",
    position: { x: 18, y: 21 },
    isEnemy: true,
  };
  const bf = {
    state: "started",
    self,
    roles: new Map([[5, self]]),
    carData: new Map([
      [1, { id: 1, isEndMarch: true }],
      [2, { id: 2, position: { x: 18, y: 22 } }],
    ]),
    getRolePos: (id) => bf.roles.get(id)?.position,
  };
  const lp = {
    lPWarData: { battlefield: bf },
    sourceMap: {
      map: {
        refreshMarchData() {},
        getHexDistanceByVec: (a, b) => Math.abs(a.y - b.y),
      },
      marchArr: () => [
        { x: 18, y: 22 },
        { x: 18, y: 21 },
      ],
    },
    sendGetCar: (...args) => calls.push(["march", ...args]),
    sendBattle: (id) => calls.push(["battle", id]),
    sendSetBattleTeam: (...args) => calls.push(["team", ...args]),
  };
  const role = { roleId: 5, battleTeam: new Map([[2, { heroId: 111 }]]) };
  const run = {};
  return {
    bf,
    self,
    other,
    calls,
    turn: (time = 1000) => runPeachTurn(lp, role, run, time),
  };
}

test("从客户端读取布阵，未确认前不重复发出出战请求", () => {
  const { self, turn, calls } = fixture();
  Object.assign(self, { state: "watching", lordWeaponId: 3, petUId: "pet" });
  turn();
  turn(3000);
  assert.deepEqual(calls, [["team", new Map([[2, 111]]), 3, "pet"]]);
  assert.throws(() => turn(15000), /未确认/);
});

test("按游戏寻路结果去在途船，护船时只打附近敌人", () => {
  const { self, bf, turn, calls, other } = fixture();
  turn();
  assert.deepEqual(calls, [
    [
      "march",
      2,
      [
        { x: 18, y: 21 },
        { x: 18, y: 22 },
      ],
    ],
  ]);
  self.isOnCar = true;
  assert.match(turn(), /护送/);
  bf.roles.set(6, other);
  turn();
  assert.deepEqual(calls.at(-1), ["battle", 6]);
});

test("等待复活、战斗和行军期间不下令，结束和错号均不出战", () => {
  const { bf, self, calls, turn } = fixture();
  for (const flag of ["isDead", "isFighting", "isMarching"]) {
    self[flag] = true;
    turn();
    self[flag] = false;
  }
  bf.state = "ended";
  turn();
  self.roleId = 7;
  assert.throws(() => turn(), /角色不匹配/);
  assert.deepEqual(calls, []);
});

test("只领取达标未领任务，积分按回读结果领取到 35 分，重复运行不再写入", async () => {
  const task = {
    taskMap: {
      35: { typ: 35, progress: 32, claimedProgress: 24 },
      32: { typ: 32, progress: 99, claimedProgress: 0 },
    },
    legionPoint: 29,
    selfPoint: 30,
    progressMap: { 1: 25, 2: 30 },
  };
  const calls = [];
  const send = async (cmd, params) => {
    if (cmd === "legion_getpayloadtask")
      return { payloadTask: structuredClone(task) };
    calls.push([cmd, params]);
    if (cmd === "legion_claimpayloadtask") {
      task.taskMap[35].claimedProgress = 32;
      task.selfPoint = 35;
    }
    if (cmd === "legion_claimpayloadtaskprogress")
      task.progressMap[params.taskGroup] = 35;
  };
  const result = await claimPeachRewards(send, () => true);
  assert.equal(result.claimed, 1);
  assert.equal(result.groups, 1);
  assert.equal((await claimPeachRewards(send, () => true)).claimed, 0);
  assert.deepEqual(calls, [
    ["legion_claimpayloadtask", { taskId: 89 }],
    ["legion_claimpayloadtaskprogress", { taskGroup: 2 }],
  ]);
});

test("领奖后任务进度未变不能记成功，停止后不继续发领奖请求", async () => {
  const task = {
    taskMap: { 1: { typ: 1, progress: 2, claimedProgress: 0 } },
    legionPoint: 5,
    selfPoint: 0,
  };
  let writes = 0;
  const send = async (cmd) => {
    if (cmd === "legion_getpayloadtask") return { payloadTask: task };
    writes++;
    return { payloadTask: task };
  };
  const result = await claimPeachRewards(send, () => true);
  assert.equal(result.unconfirmed, 3);
  assert.equal(result.claimed + result.groups, 0);
  writes = 0;
  assert.equal(await claimPeachRewards(send, () => writes === 0), undefined);
  assert.equal(writes, 1);
});
