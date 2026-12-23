import assert from "node:assert/strict";
import test from "node:test";
import { saltCupStatus } from "../src/tasks/contests.js";

const start = 1800000000;
const end = start + 14399;

function fixture() {
  let time = start * 1000;
  const schedule = {
    id: 31,
    actId: 3,
    betStart: start,
    betEnd: end,
    matchStart: end + 1,
  };
  const activity = {
    id: 3,
    start,
    end: end + 1,
    actType: 32,
    itemId: 0,
    price: 0,
  };
  const constants = {
    footballMatchStart: start,
    footballMatchEnd: end + 1,
    betReward: [{ type: 3, itemId: 1022, value: 300 }],
    betParticipationReward: [{ type: 3, itemId: 1022, value: 100 }],
  };
  const matches = { a: { pick: 0 }, b: { pick: 2 }, c: { pick: 0 } };
  const roleData = {
    roleId: 99,
    betRecord: { 31: matches, 32: { d: { pick: 0 } } },
  };
  const writes = [];
  const config = {
    FootballMatchScheduleConf: { 31: schedule },
    FootballMatchConstantConf: constants,
    ActFestivalConf: { 3: activity },
  };
  const ctx = {
    config,
    now: () => time,
    inspectOnly: false,
    roleId: "99",
    cupPick: 3,
    read: async (cmd, params, guard) => {
      guard?.();
      assert.equal(cmd, "saltcup26_getbetinfo");
      return { roleData: structuredClone(roleData) };
    },
    write: async (cmd, params, guard) => {
      guard?.();
      assert.equal(cmd, "saltcup26_placebet");
      writes.push(params);
      matches[params.matchId].pick = params.pick;
    },
    sleep: async (ms) => {
      time += ms;
    },
  };
  return {
    ctx,
    activity,
    constants,
    config,
    schedule,
    matches,
    roleData,
    writes,
    at: (seconds) => {
      time = seconds * 1000;
    },
    run: () => saltCupStatus(ctx),
  };
}

test("盐杯仅提交当前场次未选的对阵，逐次回读，不改选、不重复提交", async () => {
  for (const pick of [1, 2, 3]) {
    const f = fixture();
    f.ctx.cupPick = pick;
    const first = await f.run();
    assert.equal(first.status, "completed");
    assert.match(first.reason, /3\/3/);
    assert.equal(first.until, end * 1000);
    assert.equal((await f.run()).status, "checked");
    assert.deepEqual(f.writes, [
      { matchId: "a", pick },
      { matchId: "c", pick },
    ]);
    assert.equal(f.matches.b.pick, 2);
  }
});

test("盐杯同步、缺少明确授权或配置不再免费时不写入", async () => {
  for (const change of [
    (f) => {
      f.ctx.inspectOnly = true;
    },
    (f) => {
      delete f.ctx.inspectOnly;
    },
    (f) => {
      delete f.ctx.cupPick;
    },
    (f) => {
      f.ctx.cupPick = "2";
    },
    (f) => {
      f.ctx.cupPick = 4;
    },
    (f) => {
      f.activity.price = 5;
    },
    (f) => {
      f.activity.itemId = 1001;
    },
    (f) => {
      f.activity.start++;
    },
    (f) => {
      f.activity.actType = 27;
    },
    (f) => {
      f.constants.betParticipationReward = [];
    },
    (f) => {
      f.constants.betCost = [{ itemId: 1, value: 1 }];
    },
    (f) => {
      f.schedule.betPrice = 2;
    },
    (f) => {
      f.matches.c.cost = 1;
    },
    (f) => {
      f.ctx.read = async () => ({ roleData: f.roleData, isFree: false });
    },
    (f) => {
      f.roleData.roleId = 101;
    },
    (f) => {
      f.matches.b.pick = 4;
    },
    (f) => {
      delete f.roleData.betRecord[31];
    },
    (f) => {
      f.config.FootballMatchScheduleConf[32] = { ...f.schedule, id: 32 };
    },
  ]) {
    const f = fixture();
    change(f);
    await f.run();
    assert.equal(f.writes.length, 0, change.toString());
  }
});

test("盐杯赛前、过期、排队时过期均不写入", async () => {
  for (const at of [start - 1, end]) {
    const f = fixture();
    f.ctx.read = () => assert.fail("不在竞猜时段禁止读取");
    f.at(at);
    assert.equal((await f.run()).status, "skipped");
  }
  const f = fixture();
  const write = f.ctx.write;
  f.ctx.write = async (...args) => {
    f.at(end);
    await write(...args);
  };
  await f.run();
  assert.equal(f.writes.length, 0);
});

test("盐杯写入后窗口已关，无法确认最后一次选择，不再申请下一场", async () => {
  const f = fixture();
  f.at(end - 1);
  assert.equal((await f.run()).status, "deferred");
  assert.deepEqual(f.writes, [{ matchId: "a", pick: 3 }]);
});

test("盐杯回读未更新、选项不符或其他对阵变化则停止，不继续发下一场", async () => {
  for (const change of [
    () => {},
    (f) => {
      f.matches.a.pick = 1;
    },
    (f) => {
      f.matches.a.pick = 3;
      f.matches.b.pick = 1;
    },
    (f) => {
      f.matches.a.pick = 3;
      delete f.matches.c;
    },
  ]) {
    const f = fixture();
    f.ctx.write = async (_, args) => {
      f.writes.push(args);
      change(f);
    };
    assert.equal((await f.run()).status, "deferred");
    assert.deepEqual(f.writes, [{ matchId: "a", pick: 3 }]);
  }
});
