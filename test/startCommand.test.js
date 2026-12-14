import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
console.log("  VITE v5.4.21  ready in 1 ms\\n" + address);
// Also exit on fixture cleanup if an assertion fails before the stop command.
setInterval(() => { if (!fs.existsSync("start.command")) process.exit(0); }, 100);
`;

test(
  "start.command runs one background service and stops only its own process",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "xyzw launcher "));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const file = (...parts) => path.join(root, ...parts);
    const script = file("start.command");
    copyFileSync(new URL("../start.command", import.meta.url), script);
    writeFileSync(file(".nvmrc"), process.versions.node.split(".")[0]);
    mkdirSync(file("bin"));
    symlinkSync(process.execPath, file("bin", "node"));
    writeFileSync(file("bin", "corepack"), "#!/bin/sh\nexit 0\n", {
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
    await run("start");
    assert.equal(read("starts"), `${pid}\n`);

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
