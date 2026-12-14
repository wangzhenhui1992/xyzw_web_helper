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
      echo "fixture build failed" >&2
      exit 1
    fi
    mkdir -p dist
    echo built > dist/index.html ;;
  *) exit 2 ;;
esac
`;

function launcherFixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "xyzw launcher ")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (...parts) => path.join(root, ...parts);
  const script = file("start.command");
  copyFileSync(new URL("../start.command", import.meta.url), script);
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
