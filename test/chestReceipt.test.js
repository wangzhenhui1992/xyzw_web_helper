import assert from "node:assert/strict";
import test from "node:test";
import { connect } from "../automation/session.js";
import { TaskError, taskFailure } from "../src/tasks/run.js";
import { g_utils } from "../src/utils/bonProtocol.js";

// Match by request sequence, never by a command named in the server packet.
async function errorReceipt(
  hint,
  { cmd = "item_openbox", code = 400122, json = false } = {},
) {
  class Socket {
    constructor() {
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      const { seq } = g_utils.parse(data);
      const packet = {
        cmd: "item_openboxresp",
        resp: seq,
        code,
        hint,
        message: "道具数量不足",
        _raw: { hint: "开箱次数不足" },
        token: "private-value",
        body: g_utils.bon.encode({ hint: "仓库已满", token: "private-value" }),
      };
      this.onmessage({
        data: JSON.stringify({ ...packet, resp: seq + 1, hint: "背包已满" }),
      });
      this.onmessage({
        data: json ? JSON.stringify(packet) : g_utils.encode(packet),
      });
    }
    close() {}
  }
  const socket = await connect("test", Socket);
  try {
    let received;
    await assert.rejects(socket.send(cmd), (error) => {
      received = error;
      return error instanceof TaskError && error.gameCode === code;
    });
    assert.equal(received.message, "游戏拒绝请求，请重新核对状态");
    assert.doesNotMatch(JSON.stringify(received), /private-value/);
    return received;
  } finally {
    socket.close();
  }
}

test("开箱 400122 只保留匹配回执中的安全中文提示", async () => {
  for (const [hint, json] of [
    ["宝箱积分已满，请先领取奖励", false],
    ["今日开箱次数已达上限！", true],
    ["物品数量不足，还需 2 把钥匙。", false],
    ["仓库空间不足", true],
  ]) {
    const error = await errorReceipt(hint, { json });
    assert.deepEqual({ ...error }, { gameCode: 400122, gameReason: hint });
    assert.equal(taskFailure(error), `${hint}（400122）`);
  }
});

test("其他命令或错误码维持原有行为，忽略游戏提示", async () => {
  for (const options of [
    { cmd: "role_getroleinfo" },
    { cmd: "item_batchclaimboxpointreward" },
    { code: 400120 },
    { code: 200400, json: true },
  ]) {
    const error = await errorReceipt("宝箱积分不足", options);
    assert.deepEqual({ ...error }, { gameCode: options.code ?? 400122 });
    assert.doesNotMatch(taskFailure(error), /宝箱积分不足/);
  }
});

test("拒绝可识别身份、密钥、长数字、控制字符、无关或非文本提示，不回退到其他字段", async () => {
  for (const hint of [
    "宝箱不足，token=private-value",
    "道具不足 https://example.org/?p=abc",
    "背包已满，请联系玩家张三",
    "宝箱不足，验证码为1234",
    "仓库密码短语",
    "积分不足，令 牌失效",
    "数量12345678",
    "物品数量 123 456 789",
    "钥匙数量１２３４５６",
    "宝箱不足\n仓库已满",
    "开箱失败\u200B",
    "宝箱数量不足".repeat(20),
    "服务暂不可用",
    "",
    null,
    undefined,
    123,
    { hint: "开箱失败" },
    ["宝箱数量不足"],
  ]) {
    for (const json of [true, false]) {
      const error = await errorReceipt(hint, { json });
      assert.deepEqual({ ...error }, { gameCode: 400122 });
      assert.equal(taskFailure(error), taskFailure({ gameCode: 400122 }));
    }
  }
});
