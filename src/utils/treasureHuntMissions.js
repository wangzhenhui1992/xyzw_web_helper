import { loadPeriodicTaskConfig } from "./periodicTaskConfig.js";

// Verified daily ten-draw missions in the official BattlePassMissionConf.
// https://xxz-xyzw-res.hortorgames.com/remote/config/import/26/26a3f138-2ad4-4bf6-a00a-fee2d2544281.52317.json
const verifiedMissions = new Map([
  [2612111, 261211105], // 机巧化龙
  [2611131, 261113105], // 凤仪祈愿
]);

/** Find this pass's daily ten-draw mission by its configured completion condition. */
export async function getTreasureDrawMission(actId) {
  const id = Number(actId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  if (verifiedMissions.has(id)) return verifiedMissions.get(id);

  const config = await loadPeriodicTaskConfig();
  const mission = Object.values(config.BattlePassMissionConf ?? {}).find(
    (row) =>
      row?.actId === id &&
      row.periodType === 1 &&
      row.completeCondition === 44 &&
      row.completeValue === 10 &&
      Number.isSafeInteger(row.id) &&
      row.id > 0,
  );
  return mission?.id ?? null;
}
