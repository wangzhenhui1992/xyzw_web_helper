import { appStorage } from "@/persistence/store";
import { gameDay } from "@/tasks/plan.js";

const key = "xyzw:batch-receipts:v1";
const statuses = {
  completed: ["done", "已完成"],
  stopped: [
    "stopped",
    "已停止，已发出的请求仍可能生效",
    "已停止，请先核实进度",
  ],
  pending: ["partial", "部分步骤尚无结果", "待确认，请先同步进度"],
  failed: ["failed", "执行失败", "执行失败，请先核实进度"],
  skipped: ["partial", "本轮跳过，未执行", "未执行，请核对开放条件和角色"],
  running: ["partial", "已开始，尚无结果", "已开始，尚无结果，请先核实进度"],
};

function storedReceipts() {
  try {
    return JSON.parse(appStorage.getItem(key) || "[]").filter(
      (entry) =>
        typeof entry?.id === "string" &&
        typeof entry.note === "string" &&
        Number.isSafeInteger(entry.start) &&
        ["daily-fix", "batch"].includes(entry.mode),
    );
  } catch {
    return [];
  }
}

// Only replace the exact, generated legacy summary for display. Keep the
// original record and any more specific error messages intact.
export function readReceipts() {
  return storedReceipts().map((entry) => {
    const separator = entry.note.lastIndexOf(" · ");
    if (separator === -1) return entry;
    const summary = entry.note.slice(separator + 3);
    const replacement = Object.values(statuses).find(
      ([status, , legacy]) => status === entry.status && legacy === summary,
    );
    return replacement
      ? { ...entry, note: entry.note.slice(0, separator + 3) + replacement[1] }
      : entry;
  });
}

// Keep only controlled UI labels, local IDs and timestamps, never game responses,
// imported plan names, request payloads or credentials. A killed tab leaves a
// pending receipt instead of suggesting the request can be retried safely.
export function beginReceipt(id, mode, label) {
  const start = Date.now();
  const receiptId = crypto.getRandomValues(new Uint32Array(4)).join("-");
  function record(result) {
    const [status, summary] = statuses[result] ?? statuses.pending;
    const entry = {
      receiptId,
      id,
      day: gameDay(start),
      kind: "local",
      mode,
      start,
      status,
      note: `${label} · ${summary}`,
      results: {},
    };
    const rows = storedReceipts().filter(
      (item) => item.receiptId !== receiptId,
    );
    appStorage.setItem(key, JSON.stringify([entry, ...rows].slice(0, 250)));
  }
  record("running");
  return record;
}
