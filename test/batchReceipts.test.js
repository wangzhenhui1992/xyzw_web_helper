import assert from "node:assert/strict";
import test from "node:test";
import * as plan from "../src/tasks/plan.js";
import { loadModule } from "./helpers/loadModule.js";

async function fixture(history = []) {
  let data = JSON.stringify(history);
  const api = await loadModule(
    new URL("../src/utils/batch/receipts.js", import.meta.url),
    {
      "@/persistence/store": {
        appStorage: {
          getItem: () => data,
          setItem: (_, value) => {
            data = value;
          },
        },
      },
      "@/tasks/plan.js": plan,
    },
    { crypto: globalThis.crypto },
  );
  return { ...api, stored: () => JSON.parse(data) };
}

test("本机补差与前台批量保留真实完成状态，不催用户核实或将中断误报完成", async () => {
  const { beginReceipt, readReceipts } = await fixture();
  for (const [mode, label] of [
    ["daily-fix", "本机日常补差"],
    ["batch", "本次批量 · 盐杯竞猜"],
  ]) {
    const record = beginReceipt("a", mode, label);
    const id = readReceipts()[0].receiptId;
    for (const [result, status, summary] of [
      [undefined, "partial", "已开始，尚无结果"],
      ["pending", "partial", "部分步骤尚无结果"],
      ["skipped", "partial", "本轮跳过，未执行"],
      ["failed", "failed", "执行失败"],
      ["stopped", "stopped", "已停止，已发出的请求仍可能生效"],
      ["completed", "done", "已完成"],
    ]) {
      if (result) record(result);
      const [row] = readReceipts();
      assert.equal(row.mode, mode);
      assert.equal(row.receiptId, id);
      assert.equal(row.status, status);
      assert.equal(row.note, `${label} · ${summary}`);
    }
  }
  assert.equal(readReceipts().length, 2);
});

test("旧回执只替换与状态对应的内置提示，保留具体错误与原始记录", async () => {
  const history = [
    ["partial", "本次批量 · 盐杯竞猜 · 待确认，请先同步进度"],
    ["failed", "本机日常补差 · 执行失败，请先核实进度"],
    ["failed", "本机日常补差 · 连接在提交后断开，请先核实进度"],
    ["stopped", "本机日常补差 · 执行失败，请先核实进度"],
  ].map(([status, note], start) => ({
    id: "a",
    receiptId: `old-${start}`,
    mode: start ? "daily-fix" : "batch",
    start,
    status,
    note,
  }));
  const { beginReceipt, readReceipts, stored } = await fixture(history);
  const rows = readReceipts();
  assert.equal(rows[0].note, "本次批量 · 盐杯竞猜 · 部分步骤尚无结果");
  assert.equal(rows[1].note, "本机日常补差 · 执行失败");
  assert.equal(rows[2].note, history[2].note);
  assert.equal(rows[3].note, history[3].note);
  beginReceipt("b", "daily-fix", "本机日常补差")("completed");
  assert.deepEqual(stored().slice(1), history);
});
