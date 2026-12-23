import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { TaskError } from "../src/tasks/run.js";

export const callbackPath = "/api/douyin/callback";
const codeFormat = /^[\x21-\x7E]{1,2048}$/;

// The cross-site navigation cannot rely on a SameSite=Strict session cookie.
// Never interpolate any callback parameters into the document.
const relay = `
const params = new URLSearchParams(location.search);
history.replaceState(null, "", location.pathname);
const state = params.get("state");
if (params.getAll("state").length === 1 && /^[\\w-]{43}$/.test(state)) {
  const channel = new BroadcastChannel("xyzw-douyin-" + state);
  const code = params.get("code");
  const ok = !params.has("error") && params.getAll("code").length === 1 &&
    ${codeFormat}.test(code);
  channel.postMessage(ok ? { state, code } : { state, denied: true });
  channel.close();
}
window.close();
`;
const hash = createHash("sha256").update(relay).digest("base64");

export function serveDouyinCallback(res) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    "X-Frame-Options": "DENY",
  });
  res.end(
    `<!doctype html><meta charset="utf-8"><title>抖音授权</title><p>请返回角色导入页面，关闭此窗口。</p><script>${relay}</script>`,
  );
}

function trustedTarget(value) {
  if (typeof value !== "string" || !value.startsWith("https://")) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.hash && !url.search;
  } catch {
    return false;
  }
}

async function readCredential(response) {
  if (!response.ok || response.redirected) throw new Error("兑换请求失败");
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 65536) throw new Error("游戏响应过大");
    chunks.push(chunk);
  }
  const result = JSON.parse(Buffer.concat(chunks).toString());
  const { encryptCombUser, sign, timestamp } = result?.data?.combUser ?? {};
  if (
    result?.error ||
    result?.success === false ||
    (result?.code ?? 0) !== 0 ||
    (result?.meta?.errCode ?? 0) !== 0 ||
    typeof encryptCombUser !== "string" ||
    !encryptCombUser.trim() ||
    typeof sign !== "string" ||
    !sign.trim() ||
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0
  )
    throw new Error("游戏凭据无效");
  // Only the game login fields may leave the server, never account tokens.
  return { encryptCombUser, timestamp, sign };
}

export function createDouyin(
  { clientKey, exchangeUrl, request = fetch } = {},
  now = Date.now,
) {
  const configured =
    typeof clientKey === "string" &&
    /^[\w-]{1,128}$/.test(clientKey) &&
    trustedTarget(exchangeUrl);
  const pending = new Map();
  function enabled(origin) {
    return (
      configured &&
      ((trustedTarget(origin) && new URL(origin).origin === origin) ||
        /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin))
    );
  }

  function cancel(session, state) {
    const item = pending.get(state);
    if (!item || item.session !== session) return;
    pending.delete(state);
    item.controller?.abort();
  }

  function revoke(session) {
    for (const [state, item] of pending)
      if (item.session === session) cancel(session, state);
  }

  function start(session, origin) {
    if (!enabled(origin)) throw new TaskError("本站尚未配置抖音扫码登录");
    const time = now();
    let count = 0;
    for (const [state, item] of pending) {
      if (item.expires <= time) cancel(item.session, state);
      else if (item.session === session) count++;
    }
    if (count >= 4 || pending.size >= 128)
      throw new TaskError("等待确认的二维码过多，请稍后重试");
    const state = randomBytes(32).toString("base64url");
    const redirect = origin + callbackPath;
    pending.set(state, { session, redirect, expires: time + 120000 });
    const url = new URL("https://open.douyin.com/platform/oauth/connect/");
    url.search = new URLSearchParams({
      client_key: clientKey,
      response_type: "code",
      scope: "user_info",
      web_auth_type: "qrcode",
      redirect_uri: redirect,
      state,
    });
    return { url: url.href, state };
  }

  async function complete(session, data) {
    const state = data?.state;
    const item = pending.get(state);
    if (
      !item ||
      item.session !== session ||
      item.controller ||
      item.expires <= now()
    )
      throw new TaskError("抖音授权已失效，请重新扫码");
    const code = data.code;
    if (typeof code !== "string" || !codeFormat.test(code)) {
      pending.delete(state);
      throw new TaskError("抖音授权码无效，请重新扫码");
    }
    // Claim before awaiting. Cancellation and logout also invalidate in-flight exchanges.
    item.controller = new AbortController();
    try {
      const response = await request(exchangeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([
          item.controller.signal,
          AbortSignal.timeout(15000),
        ]),
        body: JSON.stringify({
          client_key: clientKey,
          code,
          redirect_uri: item.redirect,
        }),
      });
      const combUser = await readCredential(response);
      if (item.controller.signal.aborted || item.expires <= now())
        throw new Error("扫描已取消或过期");
      return { combUser };
    } catch {
      throw new TaskError("未取得游戏授权，请重新使用抖音扫码");
    } finally {
      pending.delete(state);
    }
  }
  return { enabled, start, complete, cancel, revoke };
}
