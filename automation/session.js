import { TaskError } from "../src/tasks/run.js";
import { g_utils } from "../src/utils/bonProtocol.js";
import {
  CommandRegistry,
  registerDefaultCommands,
} from "../src/utils/commandRegistry.js";

// Only the official endpoint is allowed. No user-provided callback or WebSocket URL.
export function connect(token, Socket = WebSocket) {
  const registry = registerDefaultCommands(
    new CommandRegistry(g_utils, "auto"),
  );
  return new Promise((resolve, reject) => {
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
    const timer = setTimeout(() => close("连接超时，请核对凭据"), 15000);
    function close(reason = "连接已断开，请检查授权") {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearInterval(heartbeat);
      clearTimeout(pending?.timer);
      const error = new TaskError(reason);
      reject(error);
      pending?.reject(error);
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
        send(cmd, data = {}) {
          if (closed || pending) throw new TaskError("当前连接不可用");
          return new Promise((ok, fail) => {
            pending = {
              ok,
              reject: fail,
              id: ++seq,
              timer: setTimeout(
                () => close("游戏回执超时，请先同步进度"),
                15000,
              ),
            };
            try {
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
        if (code !== 0)
          request.reject(
            Object.assign(new TaskError("游戏拒绝请求，请重新核对状态"), {
              gameCode: code,
            }),
          );
        else request.ok(body);
      } catch {
        close("游戏回执无法识别，已停止");
      }
    };
  });
}
