// Different fight commands may return either or both fields. Preserve the
// distinction between a missing verdict, malformed data and contrary reports.
export function outcomeOf(reply, battleVersion) {
  const battle = reply?.battleData;
  if (battle?.version !== undefined && battle.version !== battleVersion)
    return "version";
  const reports = [battle?.result?.isWin, reply?.isWin].filter(
    (v) => v !== undefined,
  );
  if (!reports.length) return "missing";
  if (reports.some((v) => typeof v !== "boolean")) return "invalid";
  if (reports.some((v) => v !== reports[0])) return "conflict";
  return reports[0] ? "won" : "lost";
}

export const receiptIssues = {
  version: "战斗版本不一致",
  invalid: "战报胜负格式异常",
  conflict: "战报内的胜负记录冲突",
};
