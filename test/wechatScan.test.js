import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { scanWechat } from "../src/utils/wechatScan.js";

const image = '<img class="auth_qrcode" src="/connect/qrcode/mock-qr">';
const confirmed =
  "window.wx_errcode=405;window.wx_redirecturl='/?code=mock_code-1&state=weixin';";
function fixture(t, replies) {
  const controller = new AbortController();
  const images = [];
  const statuses = [];
  const calls = [];
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000000 });
  t.mock.method(globalThis, "fetch", async (path, options) => {
    const value = replies[calls.length];
    calls.push({ path, options });
    if (typeof value === "number") return new Response(null, { status: value });
    if (value instanceof Error) throw value;
    return new Response(await value);
  });
  const scan = (method = "wxQrcode") =>
    scanWechat({
      method,
      signal: controller.signal,
      headers: { "X-XYZW": "1", "X-XYZW-Account": "13" },
      onImage: (url) => images.push(url),
      onStatus: (message) => statuses.push(message),
    });
  async function tick(ms = 1000) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  return { images, statuses, calls, scan, tick, controller };
}

for (const [method, appid, bundleid] of [
  ["wxQrcode", "wxfb0d5667e5cb1c44", "com.hortor.games.xyzw"],
  ["dyWxQrcode", "wx61f280a66c0fc304", "com.hortor.xyzw"],
]) {
  test(`${method} 只用对应微信应用取码，慢响应不会重叠轮询`, async (t) => {
    const slow = Promise.withResolvers();
    const f = fixture(t, [image, slow.promise, confirmed]);
    const code = f.scan(method);
    await setImmediate();
    const start = new URL(f.calls[0].path, "https://example.test");
    assert.equal(start.pathname, "/api/weixin/connect/app/qrconnect");
    assert.equal(start.searchParams.get("appid"), appid);
    assert.equal(start.searchParams.get("bundleid"), bundleid);
    assert.deepEqual(f.images, [
      "https://open.weixin.qq.com/connect/qrcode/mock-qr",
    ]);
    await f.tick();
    await f.tick(3000);
    assert.equal(f.calls.length, 2);
    assert.match(
      f.calls[1].path,
      /^\/api\/weixin\/connect\/l\/qrconnect\?uuid=mock-qr&f=url&/,
    );
    slow.resolve("window.wx_errcode = 404;");
    await setImmediate();
    assert.match(f.statuses.at(-1), /确认登录/);
    await f.tick();
    assert.equal(await code, "mock_code-1");
    await f.tick(10000);
    assert.equal(f.calls.length, 3);
    for (const { options } of f.calls) {
      assert.equal(options.headers["X-XYZW-Account"], "13");
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.mode, "same-origin");
      assert.equal(options.redirect, "error");
    }
  });
}

test("微信扫码拒绝外站、嵌入脚本和非登录地址，不向非扫码渠道提供二维码", async (t) => {
  const f = fixture(t, [
    '<img src="https://open.weixin.qq.com.evil.test/connect/qrcode/demo">',
    '<img src="https://open.weixin.qq.com@evil.test/connect/qrcode/demo">',
    '<img src="http://open.weixin.qq.com/connect/qrcode/demo">',
    '<img src="javascript:alert(1)">',
    '<img src="https://open.weixin.qq.com/connect/qrcode/unsafe%26extra=1">',
    '<img src="/connect/l/qrconnect?uuid=mock">',
  ]);
  await assert.rejects(f.scan("dyQrcode"), /选择微信/);
  assert.equal(f.calls.length, 0);
  for (let i = 0; i < 6; i++) await assert.rejects(f.scan(), /未获取到/);
  assert.deepEqual(f.images, []);
});

test("微信扫码支持可信地址中的 UUID 参数，取消后忽略迟到的成功响应", async (t) => {
  const delayed = Promise.withResolvers();
  const url =
    "https://long.open.weixin.qq.com/connect/app/qrconnect?uuid=mock-id";
  const f = fixture(t, [`<img src="${url}">`, delayed.promise]);
  const code = f.scan("dyWxQrcode");
  await setImmediate();
  await f.tick();
  assert.deepEqual(f.images, [url]);
  assert.match(f.calls[1].path, /uuid=mock-id&/);
  f.controller.abort(new Error("private-detail"));
  assert.equal(f.calls[1].options.signal.aborted, true);
  delayed.resolve(confirmed);
  await assert.rejects(code, { name: "AbortError", message: "已取消微信扫码" });
  await f.tick();
  assert.equal(f.calls.length, 2);
});

test("轮询等待期间取消、超时均停止请求", async (t) => {
  const f = fixture(t, [image, image]);
  const timeout = f.scan();
  await setImmediate();
  const rejected = assert.rejects(timeout, /超时/);
  await f.tick(120000);
  await rejected;
  const cancelled = f.scan();
  await setImmediate();
  f.controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  await f.tick();
  assert.equal(f.calls.length, 2);
});

test("微信登录过期、取消或网络错误不会显示原始响应，账号失效返回 401", async (t) => {
  const f = fixture(t, [
    401,
    new Error("private-detail"),
    image,
    401,
    image,
    "window.wx_errcode=405;window.wx_redirecturl='/?badcode=private-detail';",
    image,
    "window.wx_errcode=402;",
    image,
    "window.wx_errcode=403;",
  ]);
  await assert.rejects(f.scan(), { status: 401 });
  await assert.rejects(f.scan(), {
    message: "微信扫码服务暂时不可用，请重新获取二维码",
  });
  for (const expected of [{ status: 401 }, /不完整/, /过期/, /已取消/]) {
    const rejected = assert.rejects(f.scan(), expected);
    await setImmediate();
    await f.tick();
    await rejected;
  }
});

test("微信长轮询等待超时不换码，仍可在同一轮确认", async (t) => {
  const f = fixture(t, [image, "window.wx_errcode=408;", confirmed]);
  const result = f.scan("dyWxQrcode");
  await setImmediate();
  await f.tick();
  await f.tick();
  assert.equal(await result, "mock_code-1");
  assert.equal(f.images.length, 1);
  assert.equal(f.calls.length, 3);
});
