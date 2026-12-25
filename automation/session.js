import { TaskError } from "../src/tasks/run.js";
import { g_utils } from "../src/utils/bonProtocol.js";
import {
  CommandRegistry,
  registerDefaultCommands,
} from "../src/utils/commandRegistry.js";

// Hints can reach persistent history. Reject the entire line on unexpected
// content, including identifiers split up with spaces or punctuation.
function chestHint(hint) {
  if (
    typeof hint !== "string" ||
    hint.length > 48 ||
    !/^[\u4E00-\u9FFF0-9 ，。、！（）]+$/u.test(hint) ||
    !/开箱|宝箱|背包|数量|道具|次数|积分|仓库|物品|钥匙/u.test(hint) ||
    (hint.match(/[0-9零〇一二三四五六七八九]/gu)?.length ?? 0) > 4
  )
    return;
  const words = hint.replace(/[^\u4E00-\u9FFF]/gu, "");
  if (
    /密|令牌|口令|验证码|授权|凭据|凭证|签名|登录|会话|账号|帐号|账户|角色|玩家|昵称|用户|联系|地址|手机|电话|微信|邮箱/u.test(
      words,
    )
  )
    return;
  return hint.trim();
}

// Only this transport's own messages can be used as persistent retry reasons.
export class ConnectionError extends TaskError {}
export const expiredLogin = "登录凭据已过期";

// Never persist raw game errors, close reasons, or WebSocket URLs.
export function gameRejection(code, error) {
  if (code === 200760) return "登录状态已变化（200760）";
  if (code === 200400) return "操作过快（200400）";
  if (typeof error === "string") {
    if (
      /(?:token|login|session|登录|登陆|凭据).{0,32}(?:expire|过期|失效)|(?:expired|invalidated) (?:role)?token/i.test(
        error,
      ) ||
      (code === -1 && /^(?:expired?|已?过期|已?失效)$/i.test(error.trim()))
    )
      return expiredLogin;
    if (
      /异地登录|重复登录|被踢下线|other[_ ]?login|duplicate[_ ]?login/i.test(
        error,
      )
    )
      return "其他设备登录";
  }
  return Number.isInteger(code) && code > 0 && code < 100000000
    ? `游戏拒绝请求（${code}）`
    : "游戏拒绝连接";
}

function socketFailure(opened, code) {
  if (!opened) return "游戏连接握手失败";
  if (code === 1000) return "游戏连接已关闭";
  if (code === 1012) return "游戏服务重启";
  if (code === 1013) return "游戏服务暂时繁忙";
  return "游戏连接异常中断";
}

// Only the official endpoint is allowed. No user-provided callback or WebSocket URL.
export function connect(token, Socket = WebSocket, signal) {
  const registry = registerDefaultCommands(
    new CommandRegistry(g_utils, "auto"),
  );
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new TaskError("已取消连接"));
    const socket = new Socket(
      `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(
        token,
      )}&e=x&lang=chinese`,
    );
    socket.binaryType = "arraybuffer";
    let seq = 0;
    let ack = 0;
    let pending;
    let heartbeat;
    let closed = false;
    let opened = false;
    let lastReceived = Date.now();
    let lastRoleAt = -Infinity;
    const ended = Promise.withResolvers();
    const abort = () => close("已取消连接");
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => close("游戏连接握手超时"), 15000);
    function close(reason = "游戏连接已断开", code) {
      if (closed) return;
      closed = true;
      signal?.removeEventListener("abort", abort);
      const error = new ConnectionError(reason);
      if (code === 200400) error.gameCode = code;
      ended.resolve(error);
      clearTimeout(timer);
      clearInterval(heartbeat);
      clearTimeout(pending?.timer);
      reject(error);
      pending?.reject(error);
      pending = null;
      socket.close();
    }
    function transmit(cmd, id, data) {
      socket.send(registry.encodePacket(registry.build(cmd, ack, id, data)));
    }
    socket.onopen = () => {
      clearTimeout(timer);
      if (closed) return;
      opened = true;
      heartbeat = setInterval(() => {
        try {
          transmit("heart_beat", 0, {});
        } catch {
          close();
        }
      }, 5000);
      resolve({
        close: () => close(),
        closed: ended.promise,
        get isClosed() {
          return closed;
        },
        // _sys/ack is one-way. Confirm quiet sockets with a read on an idle tick.
        get idle() {
          return Date.now() - lastReceived >= 120000;
        },
        get lastRoleAt() {
          return lastRoleAt;
        },
        send(cmd, data = {}) {
          if (closed || pending) throw new TaskError("当前连接不可用");
          return new Promise((ok, fail) => {
            pending = {
              ok,
              reject: fail,
              cmd,
              id: ++seq,
              timer: setTimeout(
                () => close("游戏回执超时，请先同步进度"),
                15000,
              ),
            };
            try {
              if (cmd === "role_getroleinfo") lastRoleAt = Date.now();
              transmit(cmd, seq, data);
            } catch {
              close("命令未能发送");
            }
          });
        },
      });
    };
    socket.onerror = () => close(socketFailure(opened));
    socket.onclose = (event) => close(socketFailure(opened, event?.code));
    socket.onmessage = ({ data }) => {
      if (closed) return;
      // Like the game client, skip empty / one-byte frames before BON parsing.
      // They cannot acknowledge a command or prove this role is online.
      if (data?.byteLength <= 1) return;
      lastReceived = Date.now();
      try {
        const packet =
          typeof data === "string"
            ? JSON.parse(data)
            : g_utils.parse(data, "auto");
        if (Number.isInteger(packet.seq) && packet.seq >= 0) ack = packet.seq;
        const code = Number(packet.code ?? 0);
        if (packet.cmd === "_sys/error" || packet.cmd === "_sys/fatal") {
          close(gameRejection(code, packet.error), code);
          return;
        }
        if (!pending || String(packet.resp) !== String(pending.id)) return;
        if (
          pending.cmd === "role_getroleinfo" &&
          gameRejection(code, packet.error) === expiredLogin
        ) {
          close(expiredLogin);
          return;
        }
        const body = code ? null : (packet.rawData ?? packet.body);
        const request = pending;
        pending = null;
        clearTimeout(request.timer);
        if (code !== 0) {
          const error = new TaskError("游戏拒绝请求，请重新核对状态");
          error.gameCode = code;
          if (request.cmd === "item_openbox" && code === 400122) {
            // Normal BON ProtoMsg has no hint getter. Read only its top-level
            // hint, never the error body, arbitrary message fields or packet.
            const reason = chestHint(
              typeof data === "string" ? packet.hint : packet._raw?.hint,
            );
            if (reason) error.gameReason = reason;
          }
          request.reject(error);
        } else request.ok(body);
      } catch {
        close("游戏回执无法识别，已停止");
      }
    };
  });
}
