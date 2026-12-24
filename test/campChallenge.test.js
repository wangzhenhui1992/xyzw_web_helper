import assert from "node:assert/strict";
import { test } from "node:test";
import { campAttacks } from "../src/tasks/contests.js";
import {
  readCampFormation,
  runCampChallenge,
} from "../src/utils/campChallenge.js";

const tuesday = Date.parse("2026-12-15T12:00:00+08:00");

function fixture() {
  const record = { attackCnt: 0, aSuccessCnt: 0 };
  const defenders = {
    3: { roleId: 80, challengeCnt: 3 },
    12: { roleId: 81, challengeCnt: 3 },
    13: { roleId: 82, mirror: true, challengeCnt: 5, failCnt: 2 },
    23: { roleId: 83, challengeCnt: 3 },
  };
  const info = {
    club: {
      phase: "261214",
      members: { 22: { roleId: 99 } },
      oppoMap: { 2: { defenders }, 3: { defenders: { 13: { roleId: 84 } } } },
    },
    siege: {
      roleId: 99,
      attackMap: { 261215: record },
      taskResetTime: tuesday / 1000,
      taskProgress: { 4: 2, 5: 1, 6: 1, 7: 1, 9: 1 },
      taskClaimedMap: { 5: 0 },
    },
  };
  const calls = [];
  const role = { roleId: 99, statisticsTime: {} };
  async function send(cmd, params) {
    calls.push({ cmd, params });
    if (cmd === "club_getinfo") return structuredClone(info);
    if (cmd === "role_getroleinfo") return { role };
    if (cmd === "presetteam_getinfo")
      return {
        presetTeamInfo: {
          presetTeamInfo: {
            4: {
              teamInfo: { 0: { heroId: 114 }, 2: { heroId: 111 } },
              weapon: { weaponId: 19 },
              petUId: "pet-1",
            },
          },
        },
      };
    if (cmd === "club_gettargetteam")
      return {
        roleBattleTeam: {
          battleTeam: { 1: { heroId: 107 }, 3: { heroId: 116 } },
        },
      };
    if (cmd === "club_attack") {
      defenders[params.nodeId].challengeCnt++;
      record.attackCnt++;
      record.aSuccessCnt++;
      info.siege.taskProgress[4]++;
      return {};
    }
    if (cmd === "club_taskclaim") {
      info.siege.taskClaimedMap[params.confId] = 1;
      return {};
    }
    assert.fail(`Unexpected request: ${cmd}`);
  }
  const options = {
    now: () => tuesday,
    send,
    settings: {
      campGroup: 2,
      campLevel: 2,
      campSlotType: 1,
      campEnemyLineup: "吕布",
      campFormation: 4,
    },
  };
  return { info, record, defenders, calls, role, options };
}

test("matches today's group, guard, difficulty and enemy lineup, then claims newly earned and chained rewards", async () => {
  const { options, calls } = fixture();
  assert.deepEqual(await runCampChallenge(options), { attacks: 1, claimed: 3 });
  assert.deepEqual(
    calls.filter((c) => c.cmd === "club_attack").map((c) => c.params),
    [
      {
        nodeId: 13,
        targetId: 82,
        targetIsMirror: true,
        challengeCnt: 5,
        failCnt: 2,
        useItem: false,
        teamSetParams: {
          battleTeam: { 0: 114, 2: 111 },
          lordWeaponId: 19,
          petUId: "pet-1",
        },
      },
    ],
  );
  assert.deepEqual(
    calls.filter((c) => c.cmd === "club_taskclaim").map((c) => c.params.confId),
    [1, 6, 7],
  );
  assert.deepEqual(await runCampChallenge(options), { attacks: 0, claimed: 0 });
});

test("never substitutes a different enemy lineup or an unavailable preset", async () => {
  const { options, calls } = fixture();
  options.settings.campEnemyLineup = "典韦";
  assert.equal((await runCampChallenge(options)).attacks, 0);
  options.settings.campEnemyLineup = "";
  options.settings.campFormation = 3;
  await assert.rejects(runCampChallenge(options), /出战阵容 3/);
  assert.ok(!calls.some((c) => c.cmd === "club_attack"));
});

test("checks successful and total attack limits, and uses an active pass and inherited arena preset", async () => {
  const { options, record, role, calls } = fixture();
  record.attackCnt = 9;
  record.aSuccessCnt = 3;
  assert.equal((await runCampChallenge(options)).attacks, 0);
  role.statisticsTime["paid:car:s"] = tuesday / 1000 + 60;
  record.attackCnt = 14;
  options.settings.campFormation = 0;
  options.settings.arenaFormation = 4;
  assert.equal((await runCampChallenge(options)).attacks, 1);
  assert.equal(record.attackCnt, 15);
  assert.equal(calls.filter((c) => c.cmd === "club_attack").length, 1);
});

test("after the challenge window and when rewards-only is selected, eligible rewards remain claimable", async () => {
  for (const opts of [
    { now: () => tuesday + 10 * 3600000 },
    { rewardsOnly: true },
  ]) {
    const { options, calls } = fixture();
    assert.deepEqual(await runCampChallenge({ ...options, ...opts }), {
      attacks: 0,
      claimed: 2,
    });
    assert.deepEqual(
      calls.map((c) => c.cmd),
      [
        "club_getinfo",
        "club_taskclaim",
        "club_getinfo",
        "club_taskclaim",
        "club_getinfo",
      ],
    );
  }
});

test("ignores stale task progress and separately collects outstanding level rewards", async () => {
  const { info, options, calls } = fixture();
  info.siege.taskResetTime -= 86400;
  info.siege.level = 1;
  assert.deepEqual(
    await runCampChallenge({
      ...options,
      rewardsOnly: true,
      send(cmd, params) {
        if (cmd === "club_claimlevelreward") {
          info.siege.levelReward = { 1: true };
          return { siege: { levelReward: info.siege.levelReward } };
        }
        return options.send(cmd, params);
      },
    }),
    { attacks: 0, claimed: 1 },
  );
  assert.deepEqual(
    calls.map((c) => c.cmd),
    ["club_getinfo"],
  );
});

test("stops before an attack when cancellation occurs while reading the selected preset", async () => {
  const { calls, options } = fixture();
  await assert.rejects(
    runCampChallenge({
      ...options,
      shouldStop: () => calls.some((c) => c.cmd === "presetteam_getinfo"),
    }),
    /已停止/,
  );
  assert.ok(
    !calls.some((c) => c.cmd === "club_attack" || c.cmd === "club_taskclaim"),
  );
});

test("a stale counter after an acknowledged attack never spends another attempt", async () => {
  const { options, calls } = fixture();
  let attacks = 0;
  await assert.rejects(
    runCampChallenge({
      ...options,
      send(cmd, params) {
        if (cmd === "club_attack") {
          attacks++;
          return {};
        }
        return options.send(cmd, params);
      },
    }),
    /未确认最新挑战次数/,
  );
  assert.equal(attacks, 1);
  assert.ok(!calls.some((c) => c.cmd === "club_taskclaim"));
});

test("the active formation uses live heroes, weapon and pet even with no saved slot", async () => {
  const request = async () => ({
    presetTeamInfo: { useTeamId: 2, presetTeamInfo: {} },
  });
  const role = {
    battleTeam: { 1: { heroId: 101 } },
    lordWeaponId: 22,
    petData: { pets: { "-1": { uId: "pet-active" } } },
  };
  assert.deepEqual(await readCampFormation(request, 2, role), {
    battleTeam: { 1: 101 },
    lordWeaponId: 22,
    petUId: "pet-active",
  });
  await assert.rejects(readCampFormation(request, 3, role), /出战阵容 3/);
});

test("disconnection, uncertain delivery, and rate limits stop all camp requests immediately", async () => {
  for (const failedCommand of ["club_attack", "club_taskclaim"]) {
    for (const failure of [
      "WebSocket 连接已关闭",
      "请求超时",
      "服务器错误: 200400",
      "服务器错误: 12400000",
    ]) {
      const { options, info } = fixture();
      info.siege.level = 1;
      const trace = [];
      await assert.rejects(
        runCampChallenge({
          ...options,
          rewardsOnly: failedCommand === "club_taskclaim",
          send(cmd, params) {
            trace.push(cmd);
            if (cmd === failedCommand) throw new Error(failure);
            return options.send(cmd, params);
          },
        }),
        (error) => error.message === failure,
      );
      assert.equal(trace.at(-1), failedCommand);
    }
  }
});

test("refreshes a stale defender before attacking, and rechecks difficulty after the refresh", async () => {
  const { options, defenders, calls } = fixture();
  let attempts = 0;
  const result = await runCampChallenge({
    ...options,
    send(cmd, params) {
      if (cmd === "club_attack") {
        attempts++;
        defenders[13].challengeCnt++;
        throw new Error("服务器错误: 13000070 - 对手状态已变化");
      }
      return options.send(cmd, params);
    },
  });
  assert.equal(attempts, 1);
  assert.deepEqual(result, { attacks: 0, claimed: 2 });
  const beforeRewards = calls.slice(
    0,
    calls.findIndex((c) => c.cmd === "club_taskclaim"),
  );
  assert.equal(beforeRewards.filter((c) => c.cmd === "club_getinfo").length, 2);
});

test("an unconfirmed task claim never advances to the next reward in that chain", async () => {
  const { options, calls } = fixture();
  const claims = [];
  await assert.rejects(
    runCampChallenge({
      ...options,
      rewardsOnly: true,
      send(cmd, params) {
        if (cmd === "club_taskclaim") {
          claims.push(params.confId);
          return {};
        }
        return options.send(cmd, params);
      },
    }),
    /未确认篝火任务 6/,
  );
  assert.deepEqual(claims, [6]);
  assert.equal(calls.filter(({ cmd }) => cmd === "club_getinfo").length, 2);
});

test("camp reads only the selected preset, including empty live maps and flat team slots", async () => {
  const role = { battleTeam: {}, lordWeaponId: 5 };
  const selected = {
    0: { heroId: 107 },
    2: { id: 102 },
    weapon: { weaponId: 9 },
    petUId: "selected",
  };
  const request = async () => ({
    presetTeamInfo: {
      useTeamId: 1,
      presetTeamInfo: {
        1: selected,
        2: { teamInfo: { 0: { heroId: 120 } } },
      },
    },
  });
  assert.deepEqual(await readCampFormation(request, 1, role), {
    battleTeam: { 0: 107, 2: 102 },
    lordWeaponId: 9,
    petUId: "selected",
  });
  await assert.rejects(readCampFormation(request, 3, role), /出战阵容 3/);
});

function hostedCamp(f, singleRound = false) {
  return campAttacks({
    ...f.options,
    singleRound,
    role: f.role,
    config: {
      ClubWarScheduleConf: {
        1: { startDate: "2026/12/11", endDate: "2027/01/07" },
      },
      ClubWarConstantConf: {
        challengeNum: 10,
        SuccessfulChallengeNum: 3,
        matchDayBattleTime: [36000, 79200],
      },
    },
    read: f.options.send,
    write: async (cmd, params, guard) => {
      guard();
      assert.equal(cmd, "club_attack");
      assert.equal(params.useItem, false);
      return f.options.send(cmd, params);
    },
  });
}

test("hosted camp skips vacant member slots while still checking participation", async () => {
  const f = fixture();
  f.info.club.members[1] = null;
  const result = await hostedCamp(f);
  assert.equal(result.status, "completed");
  assert.equal(f.record.attackCnt, 1);
  delete f.info.club.members[22];
  assert.equal((await hostedCamp(f)).status, "skipped");
  assert.equal(f.record.attackCnt, 1);
});

test("hosted camp names the unavailable preset and preserves progress without sending an attack", async () => {
  const f = fixture();
  f.options.settings.campFormation = 1;
  const result = await hostedCamp(f);
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /出战阵容 1/);
  assert.match(result.reason, /挑战 0\/10/);
  assert.equal(f.calls.filter((c) => c.cmd === "club_attack").length, 0);
  assert.equal(f.calls.filter((c) => c.cmd === "club_getinfo").length, 1);
});

test("hosted camp refreshes a changed target once for a structured game code, and propagates transient faults", async () => {
  for (const gameCode of [13000070, 200400]) {
    const f = fixture();
    const send = f.options.send;
    let attempts = 0;
    const error = Object.assign(new Error("游戏拒绝请求，请重新核对状态"), {
      gameCode,
    });
    f.options.send = async (cmd, params) => {
      if (cmd === "club_attack") {
        attempts++;
        throw error;
      }
      return send(cmd, params);
    };
    await assert.rejects(hostedCamp(f), (e) => e === error);
    assert.equal(attempts, gameCode === 13000070 ? 2 : 1);
    assert.equal(
      f.calls.filter((c) => c.cmd === "club_getinfo").length,
      attempts,
    );
  }
});

test("同一角色只有预设归属信息时，篝火默认一队使用当前阵容，其他编号仍须明确存在", async () => {
  const f = fixture();
  f.options.settings.campFormation = 1;
  f.role.battleTeam = Object.fromEntries(
    [107, 108, 109, 110, 111].map((heroId, slot) => [slot, { heroId }]),
  );
  const info = { presetTeamInfo: { roleId: String(f.role.roleId) } };
  const send = f.options.send;
  f.options.send = (cmd, args) =>
    cmd === "presetteam_getinfo" ? info : send(cmd, args);
  const result = await hostedCamp(f);
  assert.equal(result.status, "completed");
  assert.equal(f.record.attackCnt, 1);
  const attack = f.calls.find((c) => c.cmd === "club_attack");
  assert.deepEqual(attack.params.teamSetParams.battleTeam, {
    0: 107,
    1: 108,
    2: 109,
    3: 110,
    4: 111,
  });
  await assert.rejects(
    readCampFormation(() => info, 2, f.role),
    /出战阵容 2/,
  );
  for (const reply of [
    null,
    {},
    { presetTeamInfo: {} },
    { presetTeamInfo: { roleId: 98 } },
    { presetTeamInfo: { roleId: 99, useTeamId: 2 } },
    { presetTeamInfo: { roleId: 99, presetTeamInfo: { 2: {} } } },
  ]) {
    await assert.rejects(
      readCampFormation(() => reply, 1, f.role),
      /出战阵容 1/,
    );
  }
});

test("手动第九场核实胜负，再交还只补足基础次数", async () => {
  for (const won of [true, false]) {
    const f = fixture();
    Object.assign(f.record, { attackCnt: 8, aSuccessCnt: 2 });
    const send = f.options.send;
    f.options.send = async (cmd, args) => {
      const data = await send(cmd, args);
      if (cmd === "club_attack" && !won && f.record.attackCnt === 9)
        f.record.aSuccessCnt--;
      return data;
    };
    const manual = await hostedCamp(f, true);
    assert.equal(manual.status, "completed");
    assert.equal(f.record.attackCnt, 9);
    f.defenders[13].challengeCnt = 5;
    await hostedCamp(f);
    assert.equal(f.record.attackCnt, won ? 9 : 10);
    assert.equal(
      f.calls.filter((c) => c.cmd === "club_attack").length,
      won ? 1 : 2,
    );
  }
});
test("手动挑战写后未核实不再发送", async () => {
  const f = fixture();
  const send = f.options.send;
  f.options.send = async (cmd, args) => {
    const data = await send(cmd, args);
    if (cmd === "club_getinfo" && f.record.attackCnt) data.siege.attackMap = {};
    return data;
  };
  const result = await hostedCamp(f, true);
  assert.equal(result.status, "deferred");
  assert.equal(f.calls.filter((c) => c.cmd === "club_attack").length, 1);
});
