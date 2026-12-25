import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function readLoginPath(dir) {
  const file = join(dir, "login.path");
  if (!existsSync(file)) {
    writeFileSync(file, `/${randomBytes(16).toString("hex")}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  }
  return readFileSync(file, "utf8").trim();
}

// This cookie opens the form only. It cannot authenticate an account and
// never contains the original path. Rotating the path invalidates old grants.
export function consoleEntry(path, access, origin) {
  if (!/^\/[a-f0-9]{32}$/.test(path))
    throw new Error("请检查专用入口文件 login.path");
  const grant = createHmac("sha256", access)
    .update(`entry\n${origin ?? "local"}\n${path}`)
    .digest("base64url");
  const flags = `Path=/; HttpOnly; SameSite=Lax${origin?.startsWith("https://") ? "; Secure" : ""}`;
  // This browser may see the form again even after signing out.
  const cookie = `xyzw_entry=${grant}; ${flags}; Max-Age=${90 * 86400}`;
  return {
    cookie,
    allowed: (req) =>
      req.headers.cookie?.match(
        /(?:^|;\s*)xyzw_entry=([\w-]{43})(?:;|$)/,
      )?.[1] === grant,
  };
}

// Standalone, including for non-root bookmarks. Never interpolate the requested
// URL, link to the application, or load any of its assets here.
const missingPage = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>404 · 找不到此页面</title>
<style>
  :root{color-scheme:light dark;font:16px/1.65 system-ui,sans-serif}
  body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;background:#f7f8fa;color:#212631}
  main{padding:28px;text-align:center}
  strong{display:block;font-size:clamp(4rem,14vw,6rem);font-weight:650;line-height:1.1;letter-spacing:-.045em}
  h1{font-size:1.375rem;margin:1rem 0 .375rem}
  p{margin:0;color:#5b6474}
  @media(prefers-color-scheme:dark){body{background:#16191d;color:#f4f5f6}p{color:#adb7c4}}
</style>
</head>
<body><main><strong>404</strong><h1>找不到此页面</h1><p>请检查网址是否完整，或返回上一页。</p></main></body>
</html>`;

export function pageNotFound(req, res) {
  res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
  res.end(req.method === "HEAD" ? undefined : missingPage);
}
