import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execute = promisify(execFile);
const fakeVite = `
const fs = require("node:fs");
fs.appendFileSync("starts", process.pid + "\\n");
fs.appendFileSync("commands", ["vite", ...process.argv.slice(2)].join(" ") + "\\n");
process.on("SIGUSR2", () => console.log("still serving"));
const stop = () => {
  fs.writeFileSync("stopped", String(process.pid));
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
// Vite 5 enables colors in CI even when stdout is redirected to a log.
const colored = !("NO_COLOR" in process.env || process.argv.includes("--no-color")) &&
  ("CI" in process.env || "FORCE_COLOR" in process.env);
const address = colored
  ? "  \\x1b[32m➜\\x1b[39m  \\x1b[1mLocal\\x1b[22m:   \\x1b[36mhttp://localhost:\\x1b[1m3000\\x1b[22m/\\x1b[39m"
  : "  ➜  Local:   http://localhost:3000/";
if (process.argv[2] !== "preview") console.log("  VITE v5.4.21  ready in 1 ms");
console.log(address);
// Also exit on fixture cleanup if an assertion fails before the stop command.
setInterval(() => { if (!fs.existsSync("start.command")) process.exit(0); }, 100);
`;

const fakeCorepack = `#!/bin/sh
case "$*" in
  "pnpm install --frozen-lockfile") exit 0 ;;
  "pnpm run build")
    echo build >> commands
    while [ -f hold-build ]; do sleep 0.1; done
    if [ -f fail-build ]; then
      mkdir -p dist
      echo "partial build" > dist/index.html
      echo "partial asset" > dist/partial.js
      echo "fixture build failed" >&2
      exit 1
    fi
    mkdir -p dist/assets
    echo '<script type="module" src="/assets/app.js"></script>' > dist/index.html
    echo 'console.log("local build");' > dist/assets/app.js ;;
  *) exit 2 ;;
esac
`;

function launcherFixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "xyzw launcher ")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (...parts) => path.join(root, ...parts);
  const script = file("start.command");
  copyFileSync(new URL("../start.command", import.meta.url), script);
  mkdirSync(file("scripts"));
  for (const name of ["prepare-frontend.sh", "frontend-build.mjs"]) {
    copyFileSync(
      new URL(`../scripts/${name}`, import.meta.url),
      file("scripts", name),
    );
  }
  writeFileSync(file(".nvmrc"), process.versions.node.split(".")[0]);
  mkdirSync(file("bin"));
  symlinkSync(process.execPath, file("bin", "node"));
  writeFileSync(file("bin", "corepack"), fakeCorepack, {
    mode: 0o755,
  });
  mkdirSync(file("node_modules", "vite", "bin"), { recursive: true });
  writeFileSync(file("node_modules", "vite", "bin", "vite.js"), fakeVite);
  const env = {
    ...process.env,
    FORCE_COLOR: "1",
    PATH: file("bin") + path.delimiter + process.env.PATH,
  };
  delete env.NO_COLOR;
  const run = (...args) =>
    execute(script, args, {
      cwd: root,
      env,
      timeout: 12000,
    });
  const pidFile = file("pids", "vite.pid");
  const read = (...parts) => readFileSync(file(...parts), "utf8");

  return { root, file, env, run, read, pidFile };
}

const shellTest = { skip: process.platform === "win32" };

test(
  "start.command builds and runs one background preview and stops only its own process",
  shellTest,
  async (t) => {
    const { file, run, read, pidFile } = launcherFixture(t);
    await run();
    await t.waitFor(() => assert.ok(existsSync(file("starts"))));
    const pid = Number(read("starts").trim());
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    assert.equal(Number(read("pids", "vite.pid").trim()), pid);
    const { stdout: pgid } = await execute("ps", [
      "-o",
      "pgid=",
      "-p",
      String(pid),
    ]);
    assert.equal(
      Number(pgid.trim()),
      pid,
      "Vite must lead its own process group",
    );
    // The startup shell has exited. The process must still handle requests and log.
    process.kill(pid, "SIGUSR2");
    await t.waitFor(() =>
      assert.match(read("logs", "vite.log"), /still serving/),
    );
    const commands = read("commands").trim().split("\n");
    assert.equal(commands.length, 2);
    assert.equal(commands[0], "build");
    const args = commands[1].split(" ");
    assert.deepEqual(args.slice(0, 2), ["vite", "preview"]);
    assert.equal(args[args.indexOf("--port") + 1], "3000");
    assert.ok(args.includes("--strictPort"));
    await run("start");
    assert.equal(read("starts"), `${pid}\n`);
    assert.deepEqual(read("commands").trim().split("\n"), commands);

    await run("stop");
    await t.waitFor(() => assert.equal(read("stopped"), String(pid)));
    assert.ok(!existsSync(pidFile));

    const unrelated = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      { stdio: "ignore" },
    );
    const exited = once(unrelated, "exit");
    t.after(async () => {
      unrelated.kill();
      await exited;
    });
    writeFileSync(pidFile, String(unrelated.pid));
    // A stale PID can name another process. Either a no-op or a refusal is safe.
    try {
      await run("stop");
    } catch (error) {
      if (typeof error.code !== "number") throw error;
    }
    assert.doesNotThrow(() => process.kill(unrelated.pid, 0));
  },
);

test(
  "a second launch cannot rebuild dist while the first build is running",
  shellTest,
  async (t) => {
    const { file, run, read } = launcherFixture(t);
    const hold = file("hold-build");
    writeFileSync(hold, "");
    const trySecondLaunch = async () => {
      try {
        await t.waitFor(() => assert.equal(read("commands"), "build\n"), {
          timeout: 5000,
        });
        await assert.rejects(run("start"), (error) => {
          assert.match(error.stderr, /并发启动/);
          return true;
        });
        assert.equal(read("commands"), "build\n");
      } finally {
        rmSync(hold, { force: true });
      }
    };
    await Promise.all([run(), trySecondLaunch()]);
    assert.equal(read("starts"), read("pids", "vite.pid"));
    await run("stop");
  },
);

test(
  "a failed build reports its error and leaves no background preview",
  shellTest,
  async (t) => {
    const { file, run, read, pidFile } = launcherFixture(t);
    mkdirSync(file("dist"));
    writeFileSync(file("dist", "index.html"), "previous build");
    writeFileSync(file("fail-build"), "");
    await assert.rejects(run("start"), (error) => {
      assert.match(error.stdout + error.stderr, /fixture build failed/);
      return true;
    });
    assert.equal(read("commands"), "build\n");
    assert.equal(read("dist", "index.html"), "previous build");
    assert.ok(!existsSync(file("dist", "partial.js")));
    assert.ok(!existsSync(pidFile));
  },
);

test(
  "stop also recognizes a recorded dev server from an older launcher",
  shellTest,
  async (t) => {
    const { root, file, env, run, read, pidFile } = launcherFixture(t);
    const dev = spawn(
      "node",
      [file("node_modules", "vite", "bin", "vite.js"), "--strictPort"],
      {
        cwd: root,
        env,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    const exited = once(dev, "exit");
    t.after(async () => {
      dev.kill();
      await exited;
    });
    await Promise.race([
      once(dev.stdout, "data"),
      exited.then(() => assert.fail("legacy dev server exited before ready")),
    ]);
    mkdirSync(file("pids"));
    writeFileSync(pidFile, String(dev.pid));
    await run("stop");
    assert.equal(read("stopped"), String(dev.pid));
    assert.ok(!existsSync(pidFile));
  },
);

const origin = "https://github.com/wangzhenhui1992/xyzw_web_helper";
const fakeCurl = `#!/bin/sh
while [ "$#" -gt 0 ]; do
  case "$1" in
    --output|-o) shift; output=$1 ;;
    https://*) url=$1 ;;
  esac
  shift
done
echo "$url" >> "$FIXTURE_REQUESTS"
if [ ! -f "$FIXTURE_ARCHIVE" ]; then
  printf 404
  exit 22
fi
cp "$FIXTURE_ARCHIVE" "$output" || exit 1
printf 200
`;

async function prebuiltFixture(t) {
  const f = launcherFixture(t);
  const git = (...args) => execute("git", args, { cwd: f.root });
  const archive = f.file("release", "dist.tar.gz");
  mkdirSync(f.file("release"));
  f.env.FIXTURE_ARCHIVE = archive;
  f.env.FIXTURE_REQUESTS = f.file("release", "requests");
  writeFileSync(f.file("bin", "curl"), fakeCurl, { mode: 0o755 });
  writeFileSync(
    f.file(".gitignore"),
    "release/\nbin/\nnode_modules/\ndist/\nlogs/\npids/\ncommands\nstarts\nstopped\n",
  );
  await git("init", "--quiet");
  await git("remote", "add", "origin", `${origin}.git`);
  await git("add", ".gitignore", ".nvmrc", "start.command", "scripts");
  await git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.org",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "--quiet",
    "-m",
    "Synthetic release",
  );
  const revision = (await git("rev-parse", "HEAD")).stdout.trim();
  const releaseDir = f.file("release", "dist");
  const pack = async (stamp, damage) => {
    mkdirSync(path.join(releaseDir, "assets"), { recursive: true });
    writeFileSync(
      path.join(releaseDir, "index.html"),
      '<script type="module" src="/assets/app.js"></script>',
    );
    writeFileSync(
      path.join(releaseDir, "assets", "app.js"),
      "/* from release */",
    );
    const lazyAsset = path.join(releaseDir, "assets", "lazy.js");
    writeFileSync(lazyAsset, "/* lazy module */");
    await execute(process.execPath, [
      f.file("scripts", "frontend-build.mjs"),
      "stamp",
      releaseDir,
      stamp,
    ]);
    if (damage === "missing entry asset")
      rmSync(path.join(releaseDir, "assets", "app.js"));
    if (damage === "changed lazy asset")
      writeFileSync(lazyAsset, "/* wrong bytes */");
    await execute("tar", ["-czf", archive, "-C", f.file("release"), "dist"]);
  };
  return { ...f, archive, revision, pack };
}

test(
  "prebuilt installs the exact HEAD release, then starts offline from its cache",
  shellTest,
  async (t) => {
    const { file, run, read, pack, archive, revision } =
      await prebuiltFixture(t);
    await pack(revision);
    await run("prebuilt");
    assert.equal(read("dist", ".xyzw-revision").trim(), revision);
    assert.equal(read("dist", "assets", "app.js"), "/* from release */");
    const request = `${origin}/releases/download/web-${revision}/dist.tar.gz\n`;
    assert.equal(read("release", "requests"), request);
    await run("stop");

    // The app entry remains intact, but a missing lazy chunk needs a fresh release.
    rmSync(file("dist", "assets", "lazy.js"));
    await run("prebuilt");
    assert.equal(read("dist", "assets", "lazy.js"), "/* lazy module */");
    assert.equal(read("release", "requests"), request.repeat(2));
    await run("stop");
    rmSync(archive);
    await run("prebuilt");
    assert.equal(read("release", "requests"), request.repeat(2));
    assert.doesNotMatch(read("commands"), /^build$/m);
    assert.ok(existsSync(file("pids", "vite.pid")));
    await run("stop");
  },
);

test(
  "prebuilt can reuse a complete local build of the same clean revision",
  shellTest,
  async (t) => {
    const { file, run, read, revision } = await prebuiltFixture(t);
    await run("start");
    await run("stop");
    assert.equal(read("dist", ".xyzw-revision").trim(), revision);
    const downloadsAfterBuild = existsSync(file("release", "requests"))
      ? read("release", "requests")
      : "";
    await run("prebuilt");
    assert.equal(
      read("commands")
        .split("\n")
        .filter((cmd) => cmd === "build").length,
      1,
    );
    assert.equal(
      existsSync(file("release", "requests"))
        ? read("release", "requests")
        : "",
      downloadsAfterBuild,
    );
    await run("stop");
    mkdirSync(file("src"));
    writeFileSync(file("src", "app.js"), "/* local frontend edit */");
    const commands = read("commands");
    await assert.rejects(run("prebuilt"));
    assert.equal(read("commands"), commands);
  },
);

test(
  "missing or invalid prebuilt releases leave the existing dist intact without building",
  shellTest,
  async (t) => {
    const { file, run, read, pack, archive, pidFile, revision } =
      await prebuiltFixture(t);
    mkdirSync(file("dist"));
    writeFileSync(file("dist", "index.html"), "previous deployment");
    for (const fault of [
      "missing",
      "damaged",
      "wrong revision",
      "missing entry asset",
      "changed lazy asset",
    ]) {
      if (fault === "damaged") writeFileSync(archive, "not a gzip archive");
      if (fault === "wrong revision") await pack("0".repeat(40));
      if (fault === "missing entry asset" || fault === "changed lazy asset")
        await pack(revision, fault);
      await assert.rejects(run("prebuilt"));
      assert.equal(read("dist", "index.html"), "previous deployment", fault);
      assert.ok(!existsSync(file("commands")), fault);
      assert.ok(!existsSync(pidFile), fault);
    }
  },
);

test(
  "prebuilt imports a local archive without downloading or replacing dist on error",
  shellTest,
  async (t) => {
    const { file, run, read, pack, archive, pidFile, revision } =
      await prebuiltFixture(t);
    mkdirSync(file("dist", "assets"), { recursive: true });
    writeFileSync(file("dist", "index.html"), "old page");
    writeFileSync(file("dist", "assets", "old.js"), "old asset");
    const assertOldDist = () => {
      assert.equal(read("dist", "index.html"), "old page");
      assert.equal(read("dist", "assets", "old.js"), "old asset");
      assert.ok(!existsSync(file("commands")));
      assert.ok(!existsSync(pidFile));
    };

    // Even with a release available, a missing explicit archive must fail locally.
    await pack(revision);
    await assert.rejects(run("prebuilt", file("missing.tar.gz")));
    assertOldDist();
    await pack("0".repeat(40));
    await assert.rejects(run("prebuilt", archive));
    assertOldDist();

    await pack(revision);
    await run("prebuilt", archive);
    assert.equal(read("dist", ".xyzw-revision").trim(), revision);
    assert.equal(read("dist", "assets", "app.js"), "/* from release */");
    assert.ok(!existsSync(file("dist", "assets", "old.js")));
    assert.ok(!existsSync(file("release", "requests")));
    assert.doesNotMatch(read("commands"), /^build$/m);
    assert.ok(existsSync(pidFile));
    await run("stop");
  },
);
