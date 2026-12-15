import assert from "node:assert/strict";
import { test } from "node:test";
import { getTreasureDrawMission } from "../src/utils/treasureHuntMissions.js";

test("verified treasure passes resolve without downloading configuration", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    assert.fail("verified missions must work offline");
  });
  assert.equal(await getTreasureDrawMission(2612111), 261211105);
  assert.equal(await getTreasureDrawMission(2611131), 261113105);
  assert.equal(fetch.mock.callCount(), 0);
});

test("only a daily ten-draw mission from the requested pass matches", async (t) => {
  const actId = 12001;
  const target = {
    actId,
    periodType: 1,
    completeCondition: 44,
    completeValue: 10,
  };
  const config = {
    BattlePassMissionConf: {
      71: { ...target, id: 71, actId: 12002 },
      72: { ...target, id: 72, periodType: 0 },
      73: { ...target, id: 73, completeValue: 5 },
      74: { ...target, id: 74, completeCondition: 13 },
      75: { ...target, id: 75 },
    },
  };
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(
      url.endsWith("/version.json") ? { version: "test-missions" } : config,
    ),
  );

  assert.equal(await getTreasureDrawMission(actId), 75);
  assert.equal(await getTreasureDrawMission(12003), null);
});
