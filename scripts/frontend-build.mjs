import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const manifestName = ".xyzw-manifest.json";
const revisionName = ".xyzw-revision";
const readFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
const readText = (file) =>
  fs.readFileSync(file, { encoding: "utf8", flag: readFlags });

function checkEntries(html, sizes) {
  let hasScript = false;
  // Vite 的生产 HTML 使用指向 /assets/ 的 script、stylesheet 和 modulepreload。
  const tags = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .matchAll(/<(script|link)\b[^>]*>/gi);
  for (const [tag, name] of tags) {
    const script = name.toLowerCase() === "script";
    const attribute = script
      ? /\ssrc\s*=\s*(["'])(.*?)\1/i
      : /\shref\s*=\s*(["'])(.*?)\1/i;
    const url = tag.match(attribute)?.[2]?.split(/[?#]/, 1)[0];
    if (!url?.startsWith("/assets/") || !/\.(?:m?js|css)$/i.test(url)) continue;
    if (!sizes.get(url.slice(1))) throw new Error(`入口文件缺失或为空：${url}`);
    if (script && /\.m?js$/i.test(url)) hasScript = true;
  }
  if (!hasScript)
    throw new Error("index.html 未引用 /assets/ 下的生产 JS 入口");
}

async function inspect(dir) {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error(`需要普通目录：${dir}`);
  const sizes = new Map();
  function visit(prefix) {
    for (const name of fs.readdirSync(path.join(dir, prefix)).sort()) {
      const key = prefix ? `${prefix}/${name}` : name;
      const info = fs.lstatSync(path.join(dir, key));
      if (key === manifestName || key === revisionName) {
        if (!info.isFile()) throw new Error(`构建标记必须是普通文件：${key}`);
      } else if (info.isDirectory()) visit(key);
      else if (info.isFile()) sizes.set(key, info.size);
      else throw new Error(`构建目录包含链接或特殊文件：${key}`);
    }
  }
  visit("");
  if (!sizes.get("index.html")) throw new Error("index.html 缺失或为空");
  checkEntries(readText(path.join(dir, "index.html")), sizes);
  const hashes = Object.create(null);
  for (const key of sizes.keys()) {
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(path.join(dir, key), {
      flags: readFlags,
    }))
      hash.update(chunk);
    hashes[key] = hash.digest("hex");
  }
  return hashes;
}

function stamp(dir, sha, hashes) {
  const temp = fs.mkdtempSync(path.join(dir, ".xyzw-stamp-"));
  try {
    fs.writeFileSync(
      path.join(temp, manifestName),
      `${JSON.stringify(hashes, null, 2)}\n`,
    );
    fs.writeFileSync(path.join(temp, revisionName), `${sha}\n`);
    for (const name of [manifestName, revisionName]) {
      fs.renameSync(path.join(temp, name), path.join(dir, name));
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function verify(dir, sha, hashes) {
  if (readText(path.join(dir, revisionName)).trimEnd() !== sha)
    throw new Error("前端构建版本与指定提交不符");
  const manifest = JSON.parse(readText(path.join(dir, manifestName)));
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
    throw new Error("构建清单格式错误");
  for (const [file, digest] of Object.entries(manifest)) {
    if (!Object.hasOwn(hashes, file))
      throw new Error(`缺少清单中的文件：${file}`);
    if (hashes[file] !== digest)
      throw new Error(`文件 SHA-256 不匹配：${file}`);
  }
  for (const file of Object.keys(hashes)) {
    if (!Object.hasOwn(manifest, file))
      throw new Error(`发现清单之外的文件：${file}`);
  }
}

try {
  const [mode, target, revision, ...extra] = process.argv.slice(2);
  if (
    !["stamp", "verify"].includes(mode) ||
    !target ||
    extra.length ||
    (!/^(?:[\da-f]{40}|[\da-f]{64})$/i.test(revision || "") &&
      !(mode === "stamp" && revision === "local"))
  ) {
    throw new Error(
      "用法：node scripts/frontend-build.mjs stamp|verify <dist目录> <完整提交SHA>（本机 stamp 也可填 local）",
    );
  }
  const dir = path.resolve(target);
  const sha = revision.toLowerCase();
  const hashes = await inspect(dir);
  if (mode === "stamp") stamp(dir, sha, hashes);
  else verify(dir, sha, hashes);
} catch (error) {
  console.error(`前端构建检查失败：${error.message}`);
  process.exitCode = 1;
}
