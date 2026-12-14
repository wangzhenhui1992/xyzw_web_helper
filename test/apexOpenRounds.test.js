import assert from "node:assert/strict";
import test from "node:test";
import * as stageMap from "../src/utils/apexStageMap.js";
import { loadModule } from "./helpers/loadModule.js";

const { getOpenApexRounds } = await loadModule(
  new URL("../src/utils/apexRules.js", import.meta.url),
  { "./apexStageMap": stageMap },
);
const roundsAt = (action, month, day, hour) => [
  ...getOpenApexRounds(
    action,
    1,
    new Date(2026, month - 1, day, hour).getTime(),
  ),
];

test("guessing and cheering select the open contest while the next round is registering", () => {
  assert.deepEqual(roundsAt("guess", 12, 14, 12), [8]);
  assert.deepEqual(roundsAt("vote", 12, 14, 12), [8]);
});

test("lineup lock, kickoff and a regular-season cheering window use their own action rules", () => {
  assert.deepEqual(roundsAt("guess", 7, 20, 18), [1]);
  assert.deepEqual(roundsAt("vote", 7, 20, 18), []);
  assert.deepEqual(roundsAt("guess", 7, 20, 19), []);
  assert.deepEqual(roundsAt("vote", 7, 20, 19), []);
  assert.deepEqual(roundsAt("guess", 8, 5, 12), []);
  assert.deepEqual(roundsAt("vote", 8, 5, 12), [2]);
});
