import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../automation/http.js";
import { createScheduler } from "../automation/scheduler.js";
const roles = JSON.stringify([
  { id: "r", name: "测试", token: "synthetic-private-credential" },
]);
const change = (key, value, revision = 0) => ({ key, value, revision });
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "xyzw-workspace-"));
  const path = join(dir, "scheduler.sqlite");
  const make = () =>
    createScheduler({
      path,
      key: Buffer.alloc(32, 7),
      transport: async () => assert.fail("保存不应登录游戏"),
    });
  let s = make();
  t.after(() => {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    get scheduler() {
      return s;
    },
    path,
    restart() {
      s.close();
      s = make();
    },
  };
}
test("工作台独立加密、重启后可读、存入角色不会授权调度", (t) => {
  const f = fixture(t);
  const record = change("gameTokens", roles);
  assert.deepEqual(f.scheduler.workspace.read(), []);
  const result = f.scheduler.workspace.write([record, change("theme", "dark")]);
  assert.equal(result[0].revision, 1);
  assert.equal(f.scheduler.status().roles.length, 0);
  assert(!JSON.stringify(f.scheduler.status()).includes("synthetic-private"));
  f.restart();
  assert(!readFileSync(f.path).includes("synthetic-private"));
  assert.equal(
    f.scheduler.workspace.read().find((r) => r.key === "gameTokens").value,
    roles,
  );
});
test("多设备写入按键校验，旧值不能覆盖或复活，重试幂等，错误整批回滚", (t) => {
  const db = fixture(t).scheduler.workspace;
  db.write([change("theme", "dark")]);
  db.write([change("gameTokens", roles)]);
  assert.equal(db.write([change("theme", "dark")])[0].revision, 1);
  assert.throws(
    () => db.write([change("tokenGroups", "[]"), change("theme", "light")]),
    /其他/,
  );
  assert(!db.read().some((r) => r.key === "tokenGroups"));
  db.write([change("gameTokens", null, 1)]);
  assert.throws(() => db.write([change("gameTokens", roles, 1)]), /其他/);
  assert.equal(db.read().find((r) => r.key === "gameTokens").value, null);
  for (const bad of [
    change("ws_connection_r", "secret"),
    change("xyzw-trusted-device", "yes"),
    change("__proto__", "oops"),
    change("gameTokens", "broken", 2),
    change("bin:r", "not a bin"),
  ])
    assert.throws(() => db.write([change("theme", "light", 1), bad]));
  assert.equal(db.read().find((r) => r.key === "theme").value, "dark");
});
test("工作台接口校验来源、会话和大小，状态接口隔离工作台凭据", async (t) => {
  const { scheduler } = fixture(t);
  const server = createApp({
    scheduler,
    access: "synthetic-admin",
    dist: "dist",
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = "";
  const send = (action, data = {}, origin = base) =>
    fetch(`${base}/api/automation/${action}`, {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "X-XYZW": "1",
        "X-XYZW-Account": "1",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
  assert.equal((await send("workspace")).status, 401);
  assert.equal((await send("workspace-save")).status, 401);
  const login = await send("login", {
    username: "admin",
    password: "synthetic-admin",
  });
  cookie = login.headers.get("set-cookie").split(";")[0];
  const changes = [
    change("gameTokens", roles),
    change("xyzw:local-task-report:v1", JSON.stringify(["x".repeat(65536)])),
  ];
  assert.equal(
    (await send("workspace-save", { changes }, "https://other.invalid")).status,
    403,
  );
  assert.equal((await send("workspace-save", { changes })).status, 200);
  assert.equal(
    (await send("workspace-save", { changes: [change("gameTokens", "[]")] }))
      .status,
    409,
  );
  const reply = await send("workspace");
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.equal((await reply.json()).records.length, 2);
  assert(!(await (await send("status")).text()).includes("synthetic-private"));
  await send("logout");
  assert.equal((await send("workspace")).status, 401);
});

test("同一分钟前台批量定时任务只能由一个设备执行，停用或旧计划均被拒绝", (t) => {
  const db = fixture(t).scheduler.workspace;
  const args = { id: "example", minute: 127, scheduleRevision: 1 };
  const slot = () => db.claim(args, args.minute * 60000);
  db.write([
    change(
      "scheduledTasks",
      JSON.stringify([{ id: "example", enabled: true }]),
    ),
  ]);
  assert.equal(slot().acquired, true);
  assert.equal(slot().acquired, false);
  args.minute++;
  assert.equal(slot().acquired, true);
  db.write([
    change(
      "scheduledTasks",
      JSON.stringify([{ id: "example", enabled: false }]),
      1,
    ),
  ]);
  args.minute++;
  assert.throws(slot, /停用/);
  args.scheduleRevision = 2;
  assert.throws(slot, /停用/);
  assert.throws(() => db.claim(args, 0), /时间/);
});
