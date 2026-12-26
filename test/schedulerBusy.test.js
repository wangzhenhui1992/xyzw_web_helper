import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createScheduler } from "../automation/scheduler.js";
import { goals } from "../src/tasks/plan.js";
import { currentRole } from "./helpers/currentRole.js";

function fixture(t, options = {}) {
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
    ...options,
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

for (const mode of ["IMMEDIATE", "EXCLUSIVE"]) {
  test(`运行中遇到 ${mode} 写锁时只补存中止记录，排队任务解锁后恢复且不重放已发指令`, async (t) => {
    const start = Date.parse("2026-12-21T00:00:00+08:00");
    const raw = {
      DailyTaskConf: goals.map((g, i) => ({
        id: i + 1,
        completeCondition: g.condition,
        completeValue: g.count,
      })),
      DayLimitConf: [{ id: 1, limit: 20 }],
      WeekLimitConf: [{ id: 1, limit: 100 }],
      ConstantConf: {
        stayRewardTime: 5,
        arenaStarTime: 21600,
        arenaOverTime: 79200,
        arenaMaxFreeNum: 3,
      },
    };
    const requests = [];
    const write = Promise.withResolvers();
    const received = Promise.withResolvers();
    const { scheduler, admin } = fixture(t, {
      now: () => start + 10000,
      sleep: async () => {},
      configuration: async () => ({ raw }),
      transport: async (token) => ({
        async send(cmd) {
          requests.push([token, cmd]);
          if (cmd === "system_mysharecallback") {
            received.resolve();
            await write.promise;
          }
          return {
            role: {
              roleId: token.endsWith("1") ? 1 : 2,
              levelId: 4001,
              level: 4001,
              dailyTask: {
                dailyTime: start / 1000,
                weekTime: start / 1000,
                complete: {},
              },
            },
          };
        },
        close() {},
      }),
    });
    for (const id of ["1", "2"])
      await scheduler.authorize({
        id,
        name: `测试${id}`,
        token: `synthetic-token-${id}`,
      });
    requests.length = 0;
    scheduler.enqueue(currentRole(scheduler, "1"), "2");
    scheduler.enqueue(currentRole(scheduler, "2"), "sync");
    await received.promise;
    admin.exec(`BEGIN ${mode}`);
    write.resolve();
    await setImmediate();
    admin.exec("ROLLBACK");
    const before = scheduler.status();
    assert.equal(before.runs.find((r) => r.id === "1").status, "failed");
    assert.equal(before.roles.find((r) => r.id === "1").busy, false);
    assert.equal(before.runs.find((r) => r.id === "2").status, "queued");
    scheduler.tick();
    await setImmediate();
    scheduler.tick();
    const saved = admin
      .prepare("SELECT status,note FROM runs WHERE id='1'")
      .get();
    assert.equal(saved.status, "failed");
    assert.match(saved.note, /数据库暂忙/);
    assert.equal(
      scheduler.status().runs.find((r) => r.id === "2").status,
      "done",
    );
    assert.equal(
      requests.filter(([, cmd]) => cmd === "system_mysharecallback").length,
      1,
    );
    assert.equal(requests.filter(([token]) => token.endsWith("2")).length, 1);
  });
}
