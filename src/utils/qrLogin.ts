import { api } from "@/tasks/api";
import { encodeHortorLoginPayload } from "./hortorMobileLogin";
import { scanWechat } from "./wechatScan";

export type ScanMethod = "wxQrcode" | "dyWxQrcode" | "dyQrcode";
export interface ScanOptions {
  method: ScanMethod;
  signal: AbortSignal;
  headers: Record<string, string>;
  onImage: (url: string) => void;
  onStatus: (text: string) => void;
}

// Never display upstream response bodies or errors that may include a login code.
export class ScanError extends Error {}

async function wechatGameLogin(options: ScanOptions) {
  const { method, signal, headers, onStatus } = options;
  const code = await scanWechat(options).catch((error) => {
    if (error.status === 401 || signal.aborted) throw error;
    throw new ScanError(error.message);
  });
  signal.throwIfAborted();
  onStatus("微信已授权，正在登录游戏…");
  const douyinEdition = method === "dyWxQrcode";
  const packageName = douyinEdition
    ? "com.hortor.xyzw"
    : "com.hortor.games.xyzw";
  const payload = {
    gameId: "xyzwapp",
    code,
    gameTp: "app",
    sysInfo:
      '{"system":"Android","hortorSDKVersion":"4.0.6-cn","model":"22081212C","brand":"Redmi"}',
    channel: "android",
    appFrom: "com.tencent.mm",
    noLogin: "2",
    distinctId: "DID-a38175b7-14ce-4b36-aa89-3e092ea03ea6",
    state: "hortor",
    packageName,
    tp: "app-we",
    // Only the original WeChat registration has a known signing profile here.
    ...(!douyinEdition && {
      signPrint: "E6:F7:FE:A9:EC:8E:24:D0:4F:2A:32:50:28:78:E1:C5:5E:70:81:13",
    }),
  };
  const query = new URLSearchParams({
    gameId: payload.gameId,
    timestamp: String(Date.now()),
    version: "android-4.2.1-cn-release",
    cryptVersion: "1.1.0",
    gameTp: payload.gameTp,
    system: "android",
    deviceUniqueId: "DID-0e782e88-2f3b-4f5b-9020-47f5e5a5a026",
    packageName: douyinEdition ? packageName : "com.hortorgames.xyzw",
  });
  const response = await fetch(
    `/api/hortor/comb-login-server/api/v1/login?${query}`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
      body: encodeHortorLoginPayload(payload),
      cache: "no-store",
      redirect: "error",
      mode: "same-origin",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    },
  );
  if (response.status === 401)
    throw Object.assign(new ScanError("请重新登录账号"), { status: 401 });
  if (!response.ok) throw new ScanError("游戏登录服务暂时不可用，请重新扫码");
  const json = await response.json();
  const err = json?.meta?.errCode;
  if (err !== 0 || !json?.data?.combUser) {
    const detail = Number.isSafeInteger(err) && err !== 0 ? `（${err}）` : "";
    throw new ScanError(
      `${douyinEdition ? "抖音版" : ""}游戏登录未通过${detail}，请核对登录渠道后重新扫码`,
    );
  }
  return json.data.combUser;
}

function authorizationCode(
  channel: BroadcastChannel,
  state: string,
  signal: AbortSignal,
) {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => finish(), 120000);
    const cancel = () => finish();
    function finish(result?: { code?: string; denied?: boolean }) {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      channel.onmessage = null;
      if (signal.aborted) reject(signal.reason);
      else if (!result) reject(new ScanError("抖音授权已超时，请重新扫码"));
      else if (result.denied || typeof result.code !== "string" || !result.code)
        reject(new ScanError("抖音未完成授权，请重新扫码"));
      else resolve(result.code);
    }
    signal.addEventListener("abort", cancel, { once: true });
    channel.onmessage = ({ data, origin }) => {
      if (origin === location.origin && data?.state === state) finish(data);
    };
  });
}

async function scanDouyin({ signal, onStatus }: ScanOptions) {
  // The QR stays on Douyin's own page. Do not proxy its login form or cookies.
  const popup = window.open(
    "about:blank",
    "_blank",
    "popup,width=560,height=720",
  );
  if (!popup) throw new ScanError("请允许打开抖音授权窗口后重试");
  popup.opener = null;
  let state = "";
  let channel: BroadcastChannel | undefined;
  const close = () => {
    if (!popup.closed) popup.close();
    if (state) {
      void api("douyin-cancel", { state }).catch(() => {});
      state = "";
    }
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    const flow = await api("douyin-start");
    const url = new URL(flow.url);
    if (
      url.origin !== "https://open.douyin.com" ||
      url.pathname !== "/platform/oauth/connect/" ||
      url.username ||
      url.password ||
      typeof flow.state !== "string" ||
      !/^[\w-]{43}$/.test(flow.state) ||
      url.searchParams.get("state") !== flow.state ||
      url.searchParams.get("redirect_uri") !==
        `${location.origin}/api/douyin/callback`
    )
      throw new ScanError("抖音登录地址未通过校验");
    state = flow.state;
    signal.throwIfAborted();
    if (popup.closed) throw new ScanError("授权窗口已关闭，请重新扫码");
    channel = new BroadcastChannel(`xyzw-douyin-${state}`);
    popup.location.replace(url.href);
    onStatus("请用抖音 App 扫描授权窗口中的二维码并确认");
    const code = await authorizationCode(channel, state, signal);
    signal.throwIfAborted();
    onStatus("抖音已授权，正在核对游戏账号…");
    const response = await api("douyin-complete", { state, code });
    state = "";
    return response.combUser;
  } finally {
    channel?.close();
    signal.removeEventListener("abort", close);
    close();
  }
}

export async function scanGame(options: ScanOptions) {
  const combUser =
    options.method === "dyQrcode"
      ? await scanDouyin(options)
      : await wechatGameLogin(options);
  options.signal.throwIfAborted();
  if (
    !combUser ||
    typeof combUser !== "object" ||
    Array.isArray(combUser) ||
    !Object.keys(combUser).length
  )
    throw new ScanError("游戏未返回有效登录资料，请重新扫码");
  return combUser;
}
