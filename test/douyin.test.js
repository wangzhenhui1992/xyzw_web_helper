import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { callbackPath, createDouyin } from "../automation/douyin.js";
import { createApp } from "../automation/http.js";

const site = "https://helper.example.org";
const settings = {
  clientKey: "test_app",
  exchangeUrl: "https://game.example.org/approved/exchange",
};
const game = {
  encryptCombUser: "synthetic-only",
  timestamp: 100001,
  sign: "synthetic-sign",
};
const success = () =>
  Response.json({
    data: {
      access_token: "private",
      combUser: { ...game, refresh_token: "private" },
    },
    meta: { errCode: 0 },
  });

async function fixture(t, request, options = {}) {
  const password = "synthetic-admin-password";
  const server = createApp({
    dist: "dist",
    access: password,
    douyin: { ...settings, request },
    origin: site,
    ...options,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (action, cookie = "", data = {}, headers = {}) =>
    fetch(`${base}/api/automation/${action}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: site,
        "X-XYZW": "1",
        "X-XYZW-Account": "1",
        Cookie: cookie,
        ...headers,
      },
      body: JSON.stringify(data),
    });
  const login = async () => {
    const response = await post("login", "", { username: "admin", password });
    return response.headers.get("set-cookie").split(";")[0];
  };
  const start = async (cookie) => (await post("douyin-start", cookie)).json();
  return { base, post, login, start };
}

test("未启用抖音对接时不生成二维码，公网明文 HTTP 或无效兑换地址不启用", async (t) => {
  const { base, post, login } = await fixture(t, undefined, {
    douyin: undefined,
  });
  const session = await login();
  assert.deepEqual(await (await post("douyin-config", session)).json(), {
    enabled: false,
  });
  assert.equal((await post("douyin-start", session)).status, 400);
  assert.equal((await fetch(base + callbackPath)).status, 404);
  for (const address of [
    undefined,
    "",
    "http://game.example.org/path",
    "https://user:pass@game.example.org/path",
    "https://game.example.org/path#secret",
    "/relative",
  ])
    assert.equal(
      createDouyin({ ...settings, exchangeUrl: address }).enabled(site),
      false,
    );
  assert.equal(
    createDouyin({ ...settings, clientKey: "" }).enabled(site),
    false,
  );
  const scan = createDouyin(settings);
  for (const origin of [
    "http://10.1.2.3:3000",
    "http://localhost.other:3000",
    "http://127.0.0.1:3000/fake",
  ]) {
    assert.equal(scan.enabled(origin), false);
    assert.throws(() => scan.start("session", origin));
  }
  for (const origin of [site, "http://localhost:8000", "http://127.0.0.1:8000"])
    assert.equal(scan.enabled(origin), true);
});

test("抖音授权只允许登录用户的同源请求，绑定发起会话，兑换只提交游戏接口要求的字段", async (t) => {
  const calls = [];
  const { post, login, start } = await fixture(t, async (...args) => {
    calls.push(args);
    return success();
  });
  for (const action of [
    "douyin-config",
    "douyin-start",
    "douyin-complete",
    "douyin-cancel",
  ])
    assert.equal((await post(action)).status, 401);
  const owner = await login();
  const other = await login();
  assert.equal(
    (
      await post(
        "douyin-start",
        owner,
        {},
        { Origin: "https://other.example.org" },
      )
    ).status,
    403,
  );
  assert.equal(
    (await post("douyin-start", owner, {}, { "X-XYZW-Account": "2" })).status,
    401,
  );
  assert.deepEqual(await (await post("douyin-config", owner)).json(), {
    enabled: true,
  });
  const { url, state } = await start(owner);
  assert.match(state, /^[\w-]{43}$/);
  const target = new URL(url);
  assert.equal(
    target.origin + target.pathname,
    "https://open.douyin.com/platform/oauth/connect/",
  );
  assert.deepEqual(Object.fromEntries(target.searchParams), {
    client_key: settings.clientKey,
    web_auth_type: "qrcode",
    state,
    response_type: "code",
    scope: "user_info",
    redirect_uri: site + callbackPath,
  });
  const input = {
    state,
    code: "one-time-code",
    redirect_uri: "https://untrusted.example.org",
    exchangeUrl: "https://untrusted.example.org",
    client_key: "wrong",
  };
  assert.equal((await post("douyin-complete", other, input)).status, 400);
  await post("douyin-cancel", other, { state });
  assert.equal(calls.length, 0);
  const response = await post("douyin-complete", owner, input, {
    Authorization: "never-forward",
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { combUser: game });
  assert.equal((await post("douyin-complete", owner, input)).status, 400);
  assert.equal(calls.length, 1);
  const [endpoint, options] = calls[0];
  assert.equal(endpoint, settings.exchangeUrl);
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(options.credentials, "omit");
  assert.deepEqual(options.headers, { "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(options.body), {
    client_key: settings.clientKey,
    code: input.code,
    redirect_uri: site + callbackPath,
  });
  const second = await start(owner);
  assert.notEqual(second.state, state);
  assert.deepEqual(await (await post("douyin-cancel", owner, second)).json(), {
    ok: true,
  });
  assert.equal(
    (await post("douyin-complete", owner, { ...input, state: second.state }))
      .status,
    400,
  );
  assert.equal(calls.length, 1);
});

test("跨站回调无需登录 Cookie，只把授权结果发送给同源对应页面，不回显 URL", async (t) => {
  const { base } = await fixture(t);
  const state = "A".repeat(43);
  const query = `?state=${state}&code=temporary`;
  const response = await fetch(base + callbackPath + query, {
    headers: { "Sec-Fetch-Site": "cross-site" },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.has("set-cookie"), false);
  const html = await response.text();
  assert.ok(!html.includes(state));
  assert.doesNotMatch(html, /temporary|src=|https?:/);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const csp = response.headers.get("content-security-policy");
  assert.match(csp, /default-src 'none'/);
  assert.ok(
    csp.includes(
      `script-src 'sha256-${createHash("sha256")
        .update(script)
        .digest("base64")}'`,
    ),
  );
  for (const [search, result] of [
    [query, { state, code: "temporary" }],
    [`?state=${state}&error=access_denied`, { state, denied: true }],
    [`${query}&code=second`, { state, denied: true }],
    [`${query}&error=access_denied`, { state, denied: true }],
    ["?code=only", null],
    [`${query}&state=duplicate`, null],
    ["?state=bad", null],
  ]) {
    let cleaned = false;
    let closed = false;
    let posted = null;
    runInNewContext(script, {
      URLSearchParams,
      location: { search, pathname: callbackPath },
      history: {
        replaceState: (_s, _t, path) => {
          cleaned = path === callbackPath;
        },
      },
      window: {
        close: () => {
          closed = true;
        },
      },
      BroadcastChannel: class {
        constructor(name) {
          assert.equal(name, `xyzw-douyin-${state}`);
        }
        postMessage(payload) {
          assert.ok(cleaned);
          posted = JSON.parse(JSON.stringify(payload));
        }
        close() {}
      },
    });
    assert.ok(closed && cleaned);
    assert.deepEqual(posted, result);
  }
  assert.equal(
    (await fetch(base + callbackPath, { method: "POST" })).status,
    404,
  );
});

test("扫码在 120 秒失效，过期项释放配额，拒绝已取消、并发和重放兑换", async () => {
  let time = 0;
  let calls = 0;
  const waiting = Promise.withResolvers();
  const scan = createDouyin(
    {
      ...settings,
      request: async () => {
        calls++;
        return waiting.promise;
      },
    },
    () => time,
  );
  const owner = "owner";
  const issue = () => scan.start(owner, site);
  const { state } = issue();
  for (let n = 0; n < 3; n++) issue();
  assert.throws(issue, /过多/);
  time += 120000;
  await assert.rejects(scan.complete(owner, { state, code: "a" }), /失效/);
  const invalid = issue().state;
  await assert.rejects(
    scan.complete(owner, { state: invalid, code: "" }),
    /无效/,
  );
  await assert.rejects(
    scan.complete(owner, { state: invalid, code: "valid" }),
    /失效/,
  );
  const input = { state: issue().state, code: "b" };
  const pending = scan.complete(owner, input);
  await assert.rejects(scan.complete(owner, input), /失效/);
  scan.cancel(owner, input.state);
  waiting.resolve(success());
  await assert.rejects(pending, /重新/);
  assert.equal(calls, 1);
});

test("兑换期间登出或会话过期后不返回游戏资料", async (t) => {
  let time = 0;
  let begin;
  let finish;
  const { post, login, start } = await fixture(
    t,
    async () => {
      begin.resolve();
      await finish.promise;
      return success();
    },
    { now: () => time },
  );
  for (const action of ["logout", "expire"]) {
    begin = Promise.withResolvers();
    finish = Promise.withResolvers();
    const session = await login();
    if (action === "expire") time += 12 * 3600 * 1000 - 500;
    const { state } = await start(session);
    const pending = post("douyin-complete", session, { state, code: "dummy" });
    await begin.promise;
    if (action === "logout") await post("logout", session);
    else time += 1000;
    finish.resolve();
    const response = await pending;
    assert.equal(response.status, 401);
    assert.doesNotMatch(await response.text(), /synthetic/);
  }
});

test("兑换失败、重定向、超大响应及非游戏凭据均不外泄或复用授权码", async () => {
  for (const request of [
    () => {
      throw new Error("private");
    },
    () => Response.redirect("https://example.org/private"),
    () => new Response("private", { status: 500 }),
    () => new Response("private"),
    () =>
      new Response(
        " ".repeat(65536) + JSON.stringify({ data: { combUser: game } }),
      ),
    () =>
      Response.json({ data: { access_token: "private", open_id: "private" } }),
    () => Response.json({ data: { combUser: { access_token: "private" } } }),
    () => Response.json({ data: { combUser: { ...game, timestamp: -1 } } }),
    () =>
      Response.json({
        data: { combUser: game },
        meta: { errCode: 1, errMsg: "private" },
      }),
  ]) {
    const service = createDouyin({ ...settings, request });
    const id = "demo";
    const { state } = service.start(id, site);
    const input = { state, code: "temporary-private" };
    await assert.rejects(service.complete(id, input), {
      message: "未取得游戏授权，请重新使用抖音扫码",
    });
    await assert.rejects(service.complete(id, input), /失效/);
  }
});
