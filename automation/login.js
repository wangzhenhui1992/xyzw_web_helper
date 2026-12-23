import { Buffer } from "node:buffer";
import { request } from "node:https";
import { loginProxies } from "../worker.js";

// Restrict this private server to the four requests used by the two import forms.
const routes = new Map([
  ["/api/weixin/connect/app/qrconnect", "GET"],
  ["/api/weixin/connect/l/qrconnect", "GET"],
  ["/api/hortor/comb-login-server/api/v1/login", "POST"],
  ["/api/hortor-ucenter/ucenter-app-server/api/v1/login/verify/code", "POST"],
]);
export function loginRoute(method, url) {
  if (routes.get(url.pathname) !== method) return;
  const proxy = loginProxies.find((p) =>
    url.pathname.startsWith(`${p.prefix}/`),
  );
  if (!proxy) return;
  const target = new URL(proxy.target);
  target.pathname = url.pathname.slice(proxy.prefix.length);
  target.search = url.search;
  // Never copy incoming cookies, management headers, or an upstream Set-Cookie.
  return { target, method, headers: { ...proxy.headers } };
}

export function forwardLogin({ target, method, headers }, data, signal) {
  return new Promise((resolve, reject) => {
    if (data) headers["Content-Length"] = data.length;
    const upstream = request(
      target,
      {
        method,
        headers,
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
          : AbortSignal.timeout(15000),
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 2 * 1024 * 1024) res.destroy(new Error("登录响应过大"));
          else chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    upstream.on("error", reject);
    upstream.end(data);
  });
}
