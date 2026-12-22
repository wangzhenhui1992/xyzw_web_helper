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
    let lastReceived = Date.now();
    let lastRoleAt = -Infinity;
    const ended = Promise.withResolvers();
    const abort = () => close("已取消连接");
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => close("连接超时，请核对凭据"), 15000);
    function close(reason = "连接已断开，请检查授权") {
      if (closed) return;
      closed = true;
      signal?.removeEventListener("abort", abort);
      ended.resolve();
      clearTimeout(timer);
      clearInterval(heartbeat);
      clearTimeout(pending?.timer);
      const error = new TaskError(reason);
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
      heartbeat = setInterval(() => {
        try {
          transmit("heart_beat", 0, {});
        } catch {
          close();
        }
      }, 5000);
      resolve({
        close,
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
    socket.onerror = () => close("游戏连接失败，请检查网络或重新授权");
    socket.onclose = () => close();
    socket.onmessage = ({ data }) => {
      if (closed) return;
      lastReceived = Date.now();
      try {
        const packet =
          typeof data === "string"
            ? JSON.parse(data)
            : g_utils.parse(data, "auto");
        if (Number.isInteger(packet.seq) && packet.seq >= 0) ack = packet.seq;
        if (!pending || String(packet.resp) !== String(pending.id)) return;
        const code = Number(packet.code ?? 0);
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
