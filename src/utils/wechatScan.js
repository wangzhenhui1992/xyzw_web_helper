// The scanner's game_info lists distinct WeChat registrations for the two editions.
const editions = {
  wxQrcode: { appid: "wxfb0d5667e5cb1c44", bundleid: "com.hortor.games.xyzw" },
  dyWxQrcode: { appid: "wx61f280a66c0fc304", bundleid: "com.hortor.xyzw" },
};

function qrImage(html) {
  // Do not mount or execute upstream markup (even an inert parsed document
  // can load subresources). Only return an official QR image and its UUID.
  for (const [tag] of html.matchAll(/<img\s[^<>]*>/gi)) {
    const source = tag.match(/\ssrc\s*=\s*["']([^"'<>]+)["']/i)?.[1];
    if (!source) continue;
    let url;
    try {
      url = new URL(
        source.replaceAll("&amp;", "&"),
        "https://open.weixin.qq.com/",
      );
    } catch {
      continue;
    }
    if (
      ![
        "https://open.weixin.qq.com",
        "https://long.open.weixin.qq.com",
      ].includes(url.origin) ||
      url.username ||
      url.password
    )
      continue;
    const path = url.pathname.match(
      /^\/connect\/(?:app\/)?(?:qrcode|qrconnect)(?:\/([\w-]+))?\/?$/i,
    );
    if (!path) continue;
    const uuid = path[1] || url.searchParams.get("uuid");
    if (uuid && /^[\w-]{1,256}$/.test(uuid)) return { url: url.href, uuid };
  }
  throw new Error("未获取到微信登录二维码，请检查登录渠道后重试");
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

export async function scanWechat({
  method,
  headers,
  signal,
  onImage,
  onStatus,
}) {
  if (!Object.hasOwn(editions, method)) throw new Error("请选择微信扫码渠道");
  const deadline = Date.now() + 120000;
  const remaining = () => {
    const ms = deadline - Date.now();
    if (ms <= 0) throw new Error("二维码已超时，请重新获取");
    return ms;
  };

  async function read(path, polling = false) {
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(
      Math.min(polling ? 12000 : 15000, remaining()),
    );
    let response, text;
    try {
      response = await fetch(path, {
        headers: { ...headers, Accept: polling ? "*/*" : "text/html" },
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([signal, timeout]),
      });
      if (response.ok) text = await response.text();
    } catch {
      signal.throwIfAborted();
      remaining();
      // WeChat may hold a status request until the next scan event.
      if (polling && timeout.aborted) return "";
      throw new Error("微信扫码服务暂时不可用，请重新获取二维码");
    }
    signal.throwIfAborted();
    remaining();
    if (response.status === 401) {
      throw Object.assign(new Error("请重新登录后再获取二维码"), {
        status: 401,
      });
    }
    if (!response.ok) throw new Error("获取微信扫码状态失败，请重试");
    return text;
  }

  try {
    const query = new URLSearchParams({
      ...editions[method],
      scope: "snsapi_base,snsapi_userinfo,snsapi_friend,snsapi_message",
      state: "weixin",
    });
    const { url, uuid } = qrImage(
      await read(`/api/weixin/connect/app/qrconnect?${query}`),
    );
    onImage(url);
    onStatus("请使用微信扫码登录");
    while (true) {
      // Await each response before scheduling another poll. A slow response
      // must never exchange the same authorization code twice.
      await pause(Math.min(1000, remaining()), signal);
      const text = await read(
        `/api/weixin/connect/l/qrconnect?uuid=${uuid}&f=url&_=${Date.now()}`,
        true,
      );
      const status = text.match(/\bwindow\.wx_errcode\s*=\s*(\d+)\b/)?.[1];
      if (status === "405") {
        const redirect = text.match(
          /\bwx_redirecturl\s*=\s*["']([^"']+)["']/,
        )?.[1];
        const code = redirect?.match(/[?&]code=([\w-]{1,512})(?:&|#|$)/)?.[1];
        if (!code) throw new Error("微信授权结果不完整，请重新扫码");
        return code;
      }
      // 408 ends an idle long poll. The QR itself expires on 402 or at our deadline.
      if (status === "408") continue;
      if (status === "402") throw new Error("二维码已过期，请重新获取");
      if (status === "403") throw new Error("微信已取消授权，请重新扫码");
      if (status === "404") onStatus("已扫码，请在微信中确认登录");
    }
  } catch (error) {
    if (signal.aborted) throw new DOMException("已取消微信扫码", "AbortError");
    throw error;
  }
}
