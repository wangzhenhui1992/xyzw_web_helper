import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createScheduler } from "../automation/scheduler.js";
import { currentRole } from "./helpers/currentRole.js";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "xyzw-busy-"));
  const path = join(dir, "db.sqlite");
  const calls = [];
  const scheduler = createScheduler({
    path,
    key: Buffer.alloc(32, 7),
    async transport() {
      calls.push("connect");
      return {
        async send(cmd) {
          calls.push(cmd);
          return { role: { roleId: 123 } };
        },
        close() {},
      };
    },
  });
  const admin = new DatabaseSync(path);
  const reader = new DatabaseSync(path, { readOnly: true });
  t.after(() => {
    reader.close();
    admin.close();
    scheduler.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { scheduler, admin, reader, calls };
}

test("读锁超过等待上限时跳过本轮调度，解锁后继续清理过期记录", (t) => {
  const { scheduler, admin, reader } = fixture(t);
  admin.exec("INSERT INTO spend VALUES ('1','2000-01-01','test',1)");
  reader.exec("BEGIN; SELECT count(*) FROM reconnect");
  const count = () => admin.prepare("SELECT count(*) AS n FROM spend").get().n;
  assert.doesNotThrow(() => scheduler.tick());
  assert.equal(count(), 1);
  reader.exec("ROLLBACK");
  scheduler.tick();
  assert.equal(count(), 0);
});

test("写锁期间不派发，解除后只恢复一次常驻连接", async (t) => {
  const { scheduler, admin, calls } = fixture(t);
  await scheduler.authorize({
    id: "1",
    name: "测试",
    token: "synthetic-token",
  });
  scheduler.presence(currentRole(scheduler, "1"), true);
  calls.length = 0;
  for (const mode of ["IMMEDIATE", "EXCLUSIVE"]) {
    admin.exec(`BEGIN ${mode}`);
    assert.doesNotThrow(() => scheduler.tick());
    admin.exec("ROLLBACK");
    assert.deepEqual(calls, []);
  }
  scheduler.tick();
  await setImmediate();
  scheduler.tick();
  await setImmediate();
  assert.deepEqual(calls, ["connect", "role_getroleinfo"]);
  assert.equal(scheduler.status().roles[0].connection.state, "online");
});

test("调度清理遇到其他 SQLite 错误时保留异常", (t) => {
  const { scheduler, admin } = fixture(t);
  admin.exec("DROP TABLE runs");
  assert.throws(() => scheduler.tick(), {
    code: "ERR_SQLITE_ERROR",
    errcode: 1,
  });
});
