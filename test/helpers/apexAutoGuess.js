import * as picks from "../../src/utils/apexPicks.js";
import * as stageMap from "../../src/utils/apexStageMap.js";
import { loadModule } from "./loadModule.js";

const rulesModule = loadModule(
  new URL("../../src/utils/apexRules.js", import.meta.url),
  { "./apexStageMap": stageMap },
);

export async function loadAutoGuess({
  stage = 4,
  advanceNum = 32,
  scheduleState = () => "Unlocked",
  runAction = (_action, task) => task(0),
} = {}) {
  const apexRules = await rulesModule;
  const getScheduleStatus = (id) =>
    apexRules.ApexScheduleStatus[scheduleState(id)];
  return loadModule(
    new URL("../../src/utils/apexAutoGuess.js", import.meta.url),
    {
      "./apexPicks.js": picks,
      "@/utils/apexRules": {
        ...apexRules,
        getCurrentSeason: () => 1,
        getOpenApexRounds: () =>
          [1, 2, 3].filter((round) =>
            apexRules.canGuessNow(getScheduleStatus(round * 10)),
          ),
        getGuessTabs: (round) => [
          {
            stage,
            scheduleId: round * 10,
            state: getScheduleStatus(round * 10),
            title: "stage",
          },
        ],
        getScheduleStatus,
        getAdvanceNum: () => advanceNum,
      },
      "@/utils/apexRateLimit": {
        ApexAction: { READ: "read", GUESS: "guess" },
        runApexAction: runAction,
        isApexRateLimited: () => false,
      },
    },
  );
}
