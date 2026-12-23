import { allowed, goals, groups, isSync } from "./plan.js";

// Official /data da6870e190. The last column is the audited fallback for
// clients without a full config. A catalog code can cover several commands.
// Conditions are conjunctive: 1 = main stage, 2 = lord level, 11 = season,
// 32 = new-player flag. Never compare a stage number to a lord level.
const daily = [...goals.map((t) => t.id), "points", "weekly-points"];
const modules = [
  [
    8001,
    daily,
    ["P01", "P02", "P03"],
    [
      [1, 11],
      [32, 0],
    ],
  ],
  [6001, ["2"], [], [[1, 1]]],
  [1014, ["3"], ["B32"], [[1, 31]]],
  [1008, ["4", "recruit"], ["B07"], [[1, 1]]],
  [1, ["5", "hangup-income", "hangup-help", "hangup"], ["B03"], [[1, 26]]],
  [2, ["fast-hangup"], ["B04"], [[1, 2500]]],
  [5001, ["6"], ["B10"], [[1, 101]]],
  [2006, ["7", "box"], ["B08", "B09"], [[1, 5]]],
  [1012, ["12"], ["B35"], [[1, 61]]],
  [10001, ["13", "arena"], ["B11", "B12", "B13"], [[1, 401]]],
  [10007, ["14", "bottle-auto", "bottle"], ["B05"], [[1, 51]]],
  [1009, ["mail"], ["B33"], [[1, 1]]],
  [10003, ["tower", "tower-rewards"], ["B18"], [[1, 51]]],
  [10010, ["boss", "daily-boss"], ["B17"], [[1, 201]]],
  [10011, ["fish", "free-fish"], ["B14", "B15", "B16"], [[1, 101]]],
  [10013, ["club", "club-boss"], ["C01", "C02"], [[1, 201]]],
  [
    10031,
    ["dream", "dream-team"],
    ["B24", "B25"],
    [
      [1, 1001],
      [32, 0],
    ],
  ],
  [10032, ["refine"], ["G05"], [[1, 3001]]],
  [10033, ["study"], ["B37", "B49"], [[1, 201]]],
  [
    10034,
    [
      "tickets",
      "sweeps",
      "deep-sea",
      "genie-fight",
      "deep-fight",
      "genie-auto",
      "deep-auto",
    ],
    ["B19", "B20", "B21", "B22", "B23"],
    [[1, 3001]],
  ],
  [10085, ["deep-auto"], [], [[1, 6001]]],
  [10135, ["collection"], ["B30"], [[1, 4001]]],
  [10136, ["peach"], ["C13"], [[2, 4001]]],
  [
    10137,
    ["evo-tower-rewards", "weird-tower-tasks", "evo-fight"],
    ["P09", "A07", "A08", "A11"],
    [
      [1, 4001],
      [32, 0],
    ],
  ],
  [
    10138,
    ["weird-tower-free", "merge-rewards"],
    ["A09", "A10"],
    [
      [1, 4001],
      [32, 0],
    ],
  ],
  [
    10139,
    ["legacy-hangup"],
    ["A14", "A15", "A17"],
    [
      [2, 6000],
      [1, 8001],
    ],
  ],
  [
    10140,
    [],
    ["A16"],
    [
      [2, 6000],
      [1, 8001],
    ],
  ],
  [
    10146,
    ["gacha"],
    ["B31"],
    [
      [2, 11],
      [1, 401],
    ],
  ],
  [10149, ["apex-guess"], ["C16", "C17"], [[1, 6001]]],
  [10154, ["camp", "camp-attack"], ["C14", "C15"], [[1, 201]]],
  [
    3000,
    [
      "pass-weekly",
      "monthly-progress",
      "salt-cup",
      "pass-daily",
      "free-events",
      "weekly-rewards",
    ],
    ["A13", "P06", "C18"],
    [[1, 21]],
  ],
  // Reference-only entries also need to distinguish level, stage and season.
  [10048, [], ["G10"], [[2, 4001]]],
  [
    10055,
    ["nightmare-rewards"],
    ["B38", "B39", "B40", "B43"],
    [
      [2, 4001],
      [11, 3],
    ],
  ],
  [
    10142,
    [],
    ["B41", "B42"],
    [
      [2, 4001],
      [11, 3],
    ],
  ],
  [
    10075,
    [],
    ["C22"],
    [
      [1, 4001],
      [11, 7],
    ],
  ],
  [
    10079,
    [],
    ["B44"],
    [
      [2, 4001],
      [11, 3],
    ],
  ],
  [
    10087,
    [],
    ["C11"],
    [
      [2, 4001],
      [11, 3],
    ],
  ],
  [10144, [], ["G11", "G12"], [[1, 6501]]],
  [
    10157,
    [],
    ["C19", "C20", "C23"],
    [
      [1, 9001],
      [32, 0],
    ],
  ],
];
// Activity IDs are referenced by CardConf, SignConf and DailyDealConf.
// Module 4001 is a different entry (seven-day rewards).
const activities = [
  [11, ["cards"], ["B29"], [[1, 11]]],
  [12, ["signin"], ["B27"], [[1, 11]]],
  [17, ["gift"], ["B28"], [[1, 11]]],
];

const valid = (value) => Number.isSafeInteger(value) && value >= 0;
export function roleLevels(role) {
  const flag = role?.isNewBee;
  return {
    levelId: valid(role?.levelId) ? role.levelId : null,
    level: valid(role?.level) ? role.level : null,
    ...(valid(role?.season) ? { season: role.season } : {}),
    ...([0, 1, true, false].includes(flag) && { isNewBee: Number(flag) }),
  };
}

function requirement(type, value) {
  switch (type) {
    case 1:
      return `主线第 ${value} 关`;
    case 2:
      return `主公 ${value} 级`;
    case 11:
      return `第 ${value} 赛季`;
    case 32:
      return value ? "新手期内" : "新手期结束";
  }
}
export function unlockRequirement(code) {
  const rule = [...modules, ...activities].find(([, , codes]) =>
    codes.includes(code),
  );
  return rule?.[3].map(([type, value]) => requirement(type, value)).join("且");
}

function check(profile, conditions) {
  const reasons = [];
  for (const [type, value] of conditions) {
    if (type === 32) {
      // Older servers omit the flag. Never guess it from server ID or age.
      if (profile.isNewBee !== undefined && profile.isNewBee !== value)
        reasons.push(`需${requirement(type, value)}`);
      continue;
    }
    if (type === 11) {
      if (profile.season == null || profile.season < value)
        reasons.push(`需${requirement(type, value)}，请核对当前赛季`);
      continue;
    }
    if (type !== 1 && type !== 2) return "其他开放条件待核实";
    const actual = type === 1 ? profile.levelId : profile.level;
    if (actual === null || actual < value) {
      const current =
        actual === null
          ? "待同步"
          : type === 1
            ? `第 ${actual} 关`
            : `${actual} 级`;
      reasons.push(`需${requirement(type, value)}（当前${current}）`);
    }
  }
  return reasons.join("，");
}

function fromConfig(table, id, fallback) {
  if (!table || !Object.hasOwn(table, id)) return fallback;
  const conditions = table[id]?.condition;
  if (!Array.isArray(conditions) || conditions.length !== fallback.length)
    return null;
  const parsed = [];
  for (const [type] of fallback) {
    const value = conditions.find((c) => c?.type === type)?.value;
    if (!valid(value) || (type === 32 ? value > 1 : value < 1)) return null;
    parsed.push([type, value]);
  }
  return parsed;
}

export function taskLocks(role, config) {
  const profile = roleLevels(role);
  const locks = {};
  function apply(rules, table) {
    for (const [id, tasks, , fallback] of rules) {
      if (!tasks.length) continue;
      const conditions = fromConfig(table, id, fallback);
      const reason = conditions
        ? check(profile, conditions)
        : "解锁条件变更，待核实";
      if (reason) for (const key of tasks) locks[key] = reason;
    }
  }
  apply(modules, config?.ModuleConf);
  apply(activities, config?.ActivityConf);
  const purchase =
    config?.ConstantConf?.PurchaseOpenCondition ??
    config?.purchaseUnlockLevel ??
    4000;
  const reason =
    valid(purchase) && purchase > 0
      ? check(profile, [[1, purchase]])
      : "采购条件待核实";
  if (reason) locks.purchase = reason;
  return locks;
}

export function canRun(plan, mode, locks = {}) {
  if (!allowed(plan, mode)) return false;
  if (isSync(mode)) return true;
  if (mode === "all")
    return [...plan.tasks, "7", "12"].some(
      (id) => allowed(plan, id) && !locks[id],
    );
  if (Object.hasOwn(groups, mode))
    return groups[mode].some((id) => allowed(plan, id) && !locks[id]);
  return !locks[mode];
}
