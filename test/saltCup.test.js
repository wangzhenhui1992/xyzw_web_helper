import assert from "node:assert/strict";
import test from "node:test";
import { saltCupStatus } from "../src/tasks/contests.js";
import {
  cupChoiceNotice,
  cupLabel,
  defaults,
  validPlan,
} from "../src/tasks/plan.js";

const start = 1800000000;
const end = start + 14399;

function fixture() {
  let time = start * 1000;
  const schedule = {
    id: 31,
    actId: 3,
    matchType: 1,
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

test("从众仅在盐杯已授权时可保存，保留旧数字策略", () => {
  const base = { ...defaults(), tasks: ["salt-cup"] };
  for (const pick of [1, 2, 3, "popular"]) {
    assert.ok(validPlan({ ...base, cupPick: pick }));
    assert.ok(!validPlan({ ...base, tasks: [], cupPick: pick }));
  }
  for (const pick of [true, false, 0, 4, "1", "", {}, null, ["popular"]])
    assert.ok(!validPlan({ ...base, cupPick: pick }));
  assert.equal(cupLabel("popular"), "当前票数多的那队");
  assert.match(cupChoiceNotice("popular"), /全服票数.*同票.*无法读取.*跳过/);
});

test("固定平局只投积分赛，淘汰赛及未知赛制不提交，也不改选其他队", async () => {
  for (const type of [2, 3, 4, 5, 6, 7, 8, undefined, "1"]) {
    const f = fixture();
    f.ctx.cupPick = 2;
    f.schedule.matchType = type;
    const result = await f.run();
    assert.equal(result.status, "skipped");
    assert.match(result.reason, /平局仅限积分赛/);
    assert.deepEqual(f.writes, []);
  }
});

test("从众没有全服票数时跳过，不能把胜局、个人记录或自填票数当作全服票数", async () => {
  const f = fixture();
  f.ctx.cupPick = "popular";
  f.config.serverCupVotes = () => assert.fail("不从配置读取票数");
  f.matches.a.votes = [11, 2, 3];
  f.ctx.read = async () => ({
    roleData: structuredClone(f.roleData),
    matchList: [{ scheduleId: 31, matchId: "a", leftWins: 5, rightWins: 1 }],
  });
  for (const inspectOnly of [false, true]) {
    f.ctx.inspectOnly = inspectOnly;
    const result = await f.run();
    assert.equal(result.status, "skipped");
    assert.equal(result.until, end * 1000);
    assert.match(result.reason, /1\/3.*全服票数.*跳过/);
    assert.deepEqual(f.writes, []);
  }
});

// These are normalized snapshots for a potential trusted decoder, not fields
// present in the current game's data. Tests never supply a result via a plan.
function popular(votes) {
  const f = fixture();
  f.ctx.cupPick = "popular";
  f.ctx.serverCupVotes = (response, scheduleId, matchId) => {
    assert.equal(scheduleId, 31);
    assert.equal(response.roleData.betRecord[scheduleId][matchId].pick, 0);
    return { scheduleId, matchId, counts: votes[matchId] };
  };
  return f;
}

test("全服票数逐场比较，沿用最新回读，提交数字选项，不动已投对阵", async () => {
  const f = popular({});
  f.matches.d = { pick: 0 };
  let serial = 0;
  const read = f.ctx.read;
  f.ctx.read = async (...args) => ({
    ...(await read(...args)),
    serial: ++serial,
  });
  const order = [];
  f.ctx.serverCupVotes = (response, scheduleId, matchId) => {
    order.push([matchId, response.serial]);
    const counts = [null, [9, 2, 3], [2, 5, 3], [10, 11]][response.serial];
    return { scheduleId, matchId, counts };
  };
  const result = await f.run();
  assert.equal(result.status, "completed");
  assert.match(result.reason, /4\/4.*当前票数多的那队/);
  assert.deepEqual(order, [
    ["a", 1],
    ["c", 2],
    ["d", 3],
  ]);
  assert.deepEqual(f.writes, [
    { matchId: "a", pick: 1 },
    { matchId: "c", pick: 3 },
    { matchId: "d", pick: 3 },
  ]);
  assert.equal((await f.run()).status, "checked");
  assert.equal(f.writes.length, 3);
});

test("从众缺票、并列、全零、数据异常均不猜，其他对阵仍能独立完成", async () => {
  for (const invalid of [
    [2, 2],
    [2, 1, 2],
    [1, 9, 1],
    [0, 0, 0],
    [],
    [3],
    [2, 1, 3, 4],
    [1, 2, undefined],
    [1, 2, -1],
    [1.5, 1, 0],
    [1, "4"],
    [1, Infinity],
    [Number.MAX_SAFE_INTEGER + 1, 1, 2],
    [null, 1, 0],
    undefined,
    null,
  ]) {
    const f = popular({ a: invalid, c: [0, 0, 1] });
    const result = await f.run();
    assert.match(result.reason, /2\/3.*跳过/);
    assert.deepEqual(f.writes, [{ matchId: "c", pick: 3 }]);
  }
  const f = popular({ a: [2, 1, 2], c: [0, 0, 0] });
  const result = await f.run();
  assert.equal(result.status, "skipped");
  assert.match(result.reason, /并列.*全零/);
  assert.deepEqual(f.writes, []);
});

test("从众不能混用不同赛程和对阵，不绕过只读、免费、窗口和写后校验", async () => {
  for (const change of [
    (f) => {
      f.ctx.serverCupVotes = (_, scheduleId, matchId) => ({
        scheduleId: scheduleId + 1,
        matchId,
        counts: [1, 0, 0],
      });
    },
    (f) => {
      f.ctx.serverCupVotes = (_, scheduleId) => ({
        scheduleId,
        matchId: "b",
        counts: [1, 0, 0],
      });
    },
    (f) => {
      f.ctx.inspectOnly = true;
    },
    (f) => {
      f.activity.price = 1;
    },
    (f) => {
      f.roleData.roleId = 108;
    },
    (f) => {
      const write = f.ctx.write;
      f.ctx.write = async (...args) => {
        f.at(end);
        await write(...args);
      };
    },
  ]) {
    const f = popular({ a: [5, 4, 3], c: [3, 4, 5] });
    change(f);
    await f.run();
    assert.deepEqual(f.writes, []);
  }
  const f = popular({ a: [5, 4, 3], c: [3, 4, 5] });
  f.ctx.write = async (_, args) => f.writes.push(args);
  assert.equal((await f.run()).status, "deferred");
  assert.deepEqual(f.writes, [{ matchId: "a", pick: 1 }]);
});
