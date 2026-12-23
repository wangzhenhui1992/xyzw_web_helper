import { isSync } from "./plan.js";

const oldMarketPosition =
  "游戏未提供首格位置，未购买。可在托管计划中改选「黑市第 1 件 · 青铜宝箱 ×2」";
export const mailProcessed = "邮件领取请求已处理，未返回奖励明细";
export const batchThrottle = "操作过快，稍后再试（200400）";

export function runSummary(mode, results) {
  const items = Object.values(results);
  const pending = items.filter((v) =>
    ["deferred", "sent", "failed"].includes(v.status),
  ).length;
  const blocked = items.filter((v) => v.status === "blocked").length;
  if (!pending && !blocked)
    return {
      status: "done",
      note: isSync(mode) ? "进度已同步" : "本轮核对结束",
    };
  return {
    status: "partial",
    note: [blocked && `${blocked} 项需处理`, pending && `${pending} 项待确认`]
      .filter(Boolean)
      .join(" · "),
  };
}

// Old local and hosted logs only stored a status and a sanitised message.
// Limit compatibility rules to the task and the exact historical outcome.
// Never infer that an unknown write succeeded from an error code alone.
export function reviewResult(id, item) {
  if (item.code !== undefined) return item;
  const { status, note } = item;
  if (
    id === "12" &&
    ["blocked", "deferred"].includes(status) &&
    note === oldMarketPosition
  )
    return {
      status: "skipped",
      note: "旧版未确认首格位置，未购买。后续按首格青铜宝箱 ×2 核验",
    };
  if (
    id === "mail" &&
    status === "sent" &&
    [
      "请求已返回，到账待核对",
      "游戏未返回奖励明细，请在游戏邮箱核对附件",
      "奖励列表为空，请在游戏邮箱核对附件",
    ].includes(note)
  )
    return { ...item, status: "checked", note: mailProcessed };
  if (
    id === "gift" &&
    ((status === "deferred" && note === "游戏拒绝请求（1000020）") ||
      (status === "skipped" && note === "今日已领奖（1000020）"))
  )
    return { status: "checked", note: "今日已领奖（1000020）" };
  if (
    id === "collection" &&
    ((status === "deferred" && note === "游戏拒绝请求（12000116）") ||
      (status === "skipped" && note === "今日免费奖励已领（12000116）"))
  )
    return { status: "checked", note: "今日免费奖励已领（12000116）" };
  if (status !== "deferred" || typeof note !== "string") return item;
  if (
    ["club", "peach", "camp", "camp-attack"].includes(id) &&
    note === "游戏拒绝请求（2300070）"
  )
    return { ...item, status: "skipped", note: "未加入俱乐部（2300070）" };
  if (["club", "signin"].includes(id) && note === "签到状态未知")
    return {
      ...item,
      status: "skipped",
      note: "无法确认签到资格或签到记录，本轮未发起签到",
    };
  if (id === "gacha" && note === "游戏拒绝请求（200020）")
    return { ...item, note: "游戏返回 200020，请核对今日免费单抽记录" };
  if (id === "collection" && note === "游戏拒绝请求（200160）")
    return { status: "skipped", note: "玩法尚未开放（200160）" };
  if (
    id === "free-fish" &&
    [
      "未确认普通鱼竿库存为零，为避免消耗已暂停",
      "今日已有捕获记录，无法确认剩余免费次数",
    ].includes(note)
  )
    return { status: "skipped", note };
  if (id === "genie-fight" || id === "deep-fight") {
    const period = id === "deep-fight" ? "每周" : "每日";
    const suffix = ` · ${period}最多 10 场，剩余挑战次数请在游戏内核对`;
    if (
      note.endsWith(suffix) &&
      / · (?:暂无可扫荡层|(?:今日|本周)免费扫荡 \d+\/\d+)$/.test(
        note.slice(0, -suffix.length),
      )
    )
      return {
        status: "checked",
        note: note.replace(
          suffix,
          ` · 仅核对，免费挑战需单独开启（${period}最多 10 场）`,
        ),
      };
  }
  if (id === "7" && note === "游戏拒绝请求（400122）")
    return {
      ...item,
      note: "开箱被拒（400122），旧记录缺少回读，请核对库存和任务进度",
    };
  if (
    id === "7" &&
    note.endsWith("（400122） · 库存和任务计数未变，已保留额度，本轮不再开箱")
  )
    return { status: "blocked", note };
  if (id === "12" && note === "黑市首格不可买、价格待核实或金砖不足，未购买")
    return { status: "blocked", note };
  if (id === "study" && note === "题目与当前官方题库不符，停止答题")
    return {
      status: "blocked",
      note: "题目与官方题库不符，已停止答题，请在游戏内查看本场",
    };
  if (id === "bottle-auto" && note === "游戏拒绝请求（2000150）")
    return {
      ...item,
      note: "游戏拒绝请求（2000150），请核对机器人状态和盐罐收获",
    };
  return item;
}

export function reviewRun(run) {
  const results = Object.fromEntries(
    Object.entries(run.results ?? {}).map(([id, item]) => [
      id,
      reviewResult(id, item),
    ]),
  );
  const summary =
    run.status === "partial" && Object.keys(results).length
      ? runSummary(run.mode, results)
      : {};
  return { ...run, results, ...summary };
}
