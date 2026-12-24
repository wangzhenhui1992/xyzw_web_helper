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
  const cookie = (lifetime) =>
    `xyzw_entry=${grant}; ${flags}${lifetime ? `; Max-Age=${lifetime}` : ""}`;
  return {
    cookie,
    allowed: (req) =>
      req.headers.cookie?.match(
        /(?:^|;\s*)xyzw_entry=([\w-]{43})(?:;|$)/,
      )?.[1] === grant,
  };
}
