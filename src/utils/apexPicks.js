export function teamKey(id) {
  if (typeof id === "string" && id.trim()) return id.trim();
  if (Number.isSafeInteger(id) && id >= 0) return String(id);
  return null;
}

function cheerCount(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// 两队的分母相同，直接比较助威数可避免四舍五入改变选择。
export function pickSupportedTeam(pair, guessed) {
  if (!Array.isArray(pair) || pair.length !== 2) return null;
  const [left, right] = pair;
  const leftId = teamKey(left?.teamId);
  const rightId = teamKey(right?.teamId);
  if (!leftId || !rightId || leftId === rightId) return null;
  if (guessed.has(leftId) || guessed.has(rightId)) return null;
  const leftCount = cheerCount(left.cheerCnt);
  const rightCount = cheerCount(right.cheerCnt);
  if (leftCount === null || rightCount === null || leftCount === rightCount)
    return null;
  return {
    team: leftCount > rightCount ? left : right,
    percent: (100 * Math.max(leftCount, rightCount)) / (leftCount + rightCount),
  };
}
