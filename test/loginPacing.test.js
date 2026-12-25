import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createLoginQueue } from "../automation/renewal.js";
import { ConnectionError } from "../automation/session.js";
import { g_utils } from "../src/utils/bonProtocol.js";

function response(code = 0) {
  return {
    status: 200,
    body: g_utils.encode({
      code,
      body: g_utils.bon.encode({ roleToken: "synthetic-only" }),
    }),
  };
}

test("自动换证逐次抽取间隔，串行发起时间相距 2500 至 4500 毫秒", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  const draws = [0, 0.5, 0.999999];
  const times = [];
  const queue = createLoginQueue(
    async () => {
      times.push(Date.now());
      return response();
    },
    undefined,
    () => draws.shift() ?? 0,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const pending = Promise.allSettled(
    ["a", "b", "c", "d"].map((id) => queue(Buffer.from(id), controller.signal)),
  );
  await setImmediate();
  assert.deepEqual(times, [10000]);
  for (const delay of [2500, 3500, 4500]) {
    const before = times.length;
    t.mock.timers.tick(delay - 1);
    await setImmediate();
    assert.equal(times.length, before);
    t.mock.timers.tick(1);
    await setImmediate();
    assert.equal(times.length, before + 1);
  }
  assert.deepEqual(times, [10000, 12500, 16000, 20500]);
  assert.ok((await pending).every((r) => r.status === "fulfilled"));
});

test("等待换证时取消不会补发，后续角色仍从上次实际请求计算间隔", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  const sent = [];
  const queue = createLoginQueue(async (_request, bytes) => {
    sent.push([bytes.toString(), Date.now()]);
    return response();
  }, 3100);
  const first = new AbortController();
  const second = new AbortController();
  await queue(Buffer.from("first"), first.signal);
  const cancelled = assert.rejects(queue(Buffer.from("second"), second.signal));
  const next = queue(Buffer.from("third"), first.signal);
  await setImmediate();
  t.mock.timers.tick(1000);
  second.abort();
  await setImmediate();
  t.mock.timers.tick(2100);
  await cancelled;
  await next;
  assert.deepEqual(sent, [
    ["first", 10000],
    ["third", 13100],
  ]);
});

for (const [name, rejection, random, cooldown] of [
  ["游戏 200400", response(200400), 0, 300000],
  ["HTTP 429", { status: 429, body: Buffer.from("busy") }, 0.999999, 360000],
]) {
  test(`${name} 后整条续期队列快速返回同一冷却截止时间，不补发旧请求`, async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
    const sent = [];
    const queue = createLoginQueue(
      async (_request, bytes) => {
        sent.push(bytes.toString());
        return sent.length === 1 ? rejection : response();
      },
      undefined,
      () => random,
    );
    const login = (id) => queue(Buffer.from(id), new AbortController().signal);
    const blocked = (err) =>
      err instanceof ConnectionError &&
      err.message === "续期请求过快，稍后重试" &&
      err.retryAt === 10000 + cooldown;
    await Promise.all([
      assert.rejects(login("first"), blocked),
      assert.rejects(login("queued"), blocked),
    ]);
    t.mock.timers.tick(cooldown - 1);
    await assert.rejects(login("later"), blocked);
    assert.deepEqual(sent, ["first"]);
    t.mock.timers.tick(1);
    assert.equal((await login("fresh")).roleToken, "synthetic-only");
    assert.deepEqual(sent, ["first", "fresh"]);
  });
}

test("单个角色授权失效和一般网络错误不会触发跨角色冷却", async () => {
  const replies = [response(200760), { status: 503 }, response()];
  const queue = createLoginQueue(async () => replies.shift(), 0);
  const login = () =>
    queue(Buffer.from("sample"), new AbortController().signal);
  await assert.rejects(login(), /续期资料已失效/);
  await assert.rejects(login(), /续期服务暂时不可用/);
  assert.equal((await login()).roleToken, "synthetic-only");
});
