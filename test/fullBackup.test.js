import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { afterEach, beforeEach, test } from "node:test";
import { createScheduler } from "../automation/scheduler.js";
import { base64ToAb, encodeValue } from "../src/persistence/codec.js";
import {
  appStorage,
  commitRoleEdit,
  flushWorkspace,
  initializeWorkspace,
  persistence,
  snapshot,
  useWorkspaceRef,
} from "../src/persistence/store.js";
import {
  collectFullBackup,
  restoreFullBackup,
  snapshotFromBackup,
} from "../src/utils/fullBackup.js";
import { getAllGameTokens, getUserToken } from "../src/utils/tokenDb.js";

function backup(localStorage = {}, indexedDB = {}) {
  return {
    app: "xyzw-web-helper",
    kind: "xyzw-full-backup",
    version: 1,
    localStorage,
    indexedDB,
  };
}

let scheduler;
let db;
const bind = () => initializeWorkspace(db.read(), db.write);
const role = { id: "example", name: "测试", token: "synthetic-only" };
const credential = (id, values) =>
  encodeValue({ id, data: new Uint8Array(values).buffer });
const json = (key) => JSON.parse(appStorage.getItem(key));
beforeEach(() => {
  scheduler = createScheduler({ path: ":memory:", key: Buffer.alloc(32, 6) });
  db = scheduler.workspace;
  bind();
});
afterEach(() => {
  initializeWorkspace([]);
  scheduler.close();
});

test("v1 round trip preserves BIN bytes, typed subarrays, device preferences and legacy credentials", async () => {
  const bytes = new Uint8Array([9, 3, 7, 12]);
  const record = encodeValue({
    id: role.id,
    data: bytes.buffer,
    view: bytes.subarray(1, 3),
    createdAt: new Date(0),
  });
  const start = Date.now();
  const result = await restoreFullBackup(
    backup(
      {
        gameTokens: JSON.stringify([role]),
        theme: "dark",
        "daily-settings:example": "{}",
        unrelated: "other site",
        ws_connection_example: "tab",
      },
      {
        xyzw: { tokens: [record] },
        xyzw_token_db: {
          kv: [{ key: "userToken", value: "fixture" }],
          gameTokens: [{ roleId: 123, token: "synthetic" }],
        },
      },
    ),
  );
  assert.equal(result.indexedDB["xyzw.tokens"], 1);
  bind();
  const out = await collectFullBackup();
  assert.deepEqual(Object.keys(out.localStorage).sort(), [
    "daily-settings:example",
    "gameTokens",
    "theme",
  ]);
  assert.equal(await getUserToken(), "fixture");
  assert(Date.parse((await getAllGameTokens())[123].lastUsed) >= start);
  assert(Date.parse(json("gameTokens")[0].lastUsed) >= start);
  const [saved] = out.indexedDB.xyzw.tokens;
  assert.deepEqual(new Uint8Array(base64ToAb(saved.data.b64)), bytes);
  assert.deepEqual(
    new Uint8Array(base64ToAb(saved.view.b64)),
    bytes.subarray(1, 3),
  );
  assert.deepEqual(saved.createdAt, record.createdAt);
  assert.deepEqual(
    snapshotFromBackup(JSON.parse(JSON.stringify(out))),
    snapshot(),
  );
  assert.equal(scheduler.status().roles.length, 0);
});

test("merge keeps existing credentials and group metadata, unions memberships and weekly checks", async () => {
  const make = (id, items) =>
    backup(
      {
        gameTokens: JSON.stringify([
          { ...role, token: id },
          { ...role, id },
        ]),
        tokenGroups: JSON.stringify([{ id: "g", name: id, tokenIds: [id] }]),
        "xyzw:week-checks:v1": JSON.stringify({ week: 123, items }),
      },
      { xyzw: { tokens: [credential(role.id, items), credential(id, items)] } },
    );
  await restoreFullBackup(make("first", [1]));
  await restoreFullBackup(make("second", [2]));
  bind();
  assert.equal(json("gameTokens")[0].token, "first");
  assert.equal(json("gameTokens").length, 3);
  assert.deepEqual(json("tokenGroups"), [
    { id: "g", name: "first", tokenIds: ["first", "second"] },
  ]);
  assert.deepEqual(json("xyzw:week-checks:v1").items, [1, 2]);
  assert.equal(
    json("bin:example").data.b64,
    credential("example", [1]).data.b64,
  );
  assert.equal((await collectFullBackup()).indexedDB.xyzw.tokens.length, 3);
});
test("replace clears absent settings and empty credential stores together", async () => {
  await restoreFullBackup(
    backup(
      { gameTokens: JSON.stringify([role]) },
      { xyzw: { tokens: [credential("example", [1])] } },
    ),
  );
  await restoreFullBackup(
    backup({ theme: "light" }, { xyzw: { tokens: [] } }),
    "replace",
  );
  bind();
  assert.deepEqual([...snapshot()], [["theme", "light"]]);
  assert.equal(db.read().filter((r) => r.value === null).length, 2);
});
test("empty, unrelated, duplicate and damaged backups never replace the database", async () => {
  await restoreFullBackup(backup({ theme: "dark" }));
  for (const invalid of [
    {},
    backup({ unrelated: "hidden" }),
    backup({ gameTokens: "bad" }),
    backup({ gameTokens: JSON.stringify([role, role]) }),
    backup({ theme: "light" }, { xyzw: { tokens: [{ id: "no-data" }] } }),
    backup(
      { theme: "light" },
      { xyzw_token_db: { gameTokens: [{ name: "no-id" }] } },
    ),
  ]) {
    await assert.rejects(restoreFullBackup(invalid, "replace"));
    assert.equal(appStorage.getItem("theme"), "dark");
  }
  bind();
  assert.deepEqual([...snapshot()], [["theme", "dark"]]);
});
test("rejected restore and stale revisions cannot overwrite another device or mutate the current view", async () => {
  await restoreFullBackup(backup({ theme: "dark" }));
  db.write([{ key: "theme", value: "light", revision: 1 }]);
  await assert.rejects(
    restoreFullBackup(
      backup({ theme: "auto", batchSettings: "{}" }),
      "replace",
    ),
    /其他设备/,
  );
  assert.deepEqual([...snapshot()], [["theme", "dark"]]);
  bind();
  assert.deepEqual([...snapshot()], [["theme", "light"]]);
  initializeWorkspace(db.read(), () => {
    throw new Error("offline");
  });
  await assert.rejects(
    restoreFullBackup(backup({ theme: "auto" }), "replace"),
    /offline/,
  );
  assert.deepEqual([...snapshot()], [["theme", "light"]]);
});
test("failed save keeps unsaved values in memory for export or retry, including a dropped acknowledgement", async () => {
  let fail = true;
  initializeWorkspace([], (changes) => {
    const response = db.write(changes);
    if (fail) throw new Error("lost acknowledgement");
    return response;
  });
  const roles = useWorkspaceRef("gameTokens", []);
  roles.value.push(role);
  await assert.rejects(flushWorkspace(), /lost/);
  assert.equal(persistence.pending, 1);
  assert.match(persistence.error, /未确认/);
  assert.equal(
    (await collectFullBackup()).localStorage.gameTokens,
    JSON.stringify([role]),
  );
  fail = false;
  await flushWorkspace();
  assert.equal(persistence.pending, 0);
  assert.equal(persistence.error, "");
  assert.equal(db.read()[0].revision, 1);
});
test("changes during a pending write are drained in order with the confirmed revision", async () => {
  let release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  initializeWorkspace([], async (changes) => {
    await waiting;
    return db.write(changes);
  });
  appStorage.setItem("theme", "dark");
  const saving = flushWorkspace();
  appStorage.setItem("theme", "light");
  release();
  await saving;
  assert.deepEqual(db.read(), [{ key: "theme", value: "light", revision: 2 }]);
  assert.equal(persistence.pending, 0);
});
test("a stale tab keeps a conflict visible and cannot resurrect a deleted key", async () => {
  await restoreFullBackup(backup({ theme: "dark" }));
  db.write([{ key: "theme", value: null, revision: 1 }]);
  initializeWorkspace(
    [{ key: "theme", value: "dark", revision: 1 }],
    (changes) => {
      try {
        return db.write(changes);
      } catch (e) {
        throw Object.assign(e, { status: 409 });
      }
    },
  );
  appStorage.setItem("theme", "light");
  await assert.rejects(flushWorkspace(), /其他设备/);
  assert.equal(persistence.conflict, true);
  assert.equal(persistence.pending, 1);
  assert.equal(db.read()[0].value, null);
});
test("static preview stays ephemeral and refuses restore without a database", async () => {
  initializeWorkspace([]);
  appStorage.setItem("theme", "dark");
  await flushWorkspace();
  await assert.rejects(
    restoreFullBackup(backup({ theme: "light" })),
    /数据库入口/,
  );
  assert.deepEqual(db.read(), []);
  initializeWorkspace([]);
  assert.equal(appStorage.getItem("theme"), null);
});

test("角色删除失败不更改内存视图，不在恢复网络后静默重试", async () => {
  await restoreFullBackup(
    backup(
      { gameTokens: JSON.stringify([role]) },
      { xyzw: { tokens: [credential(role.id, [9])] } },
    ),
  );
  let failed = true;
  let attempts = 0;
  initializeWorkspace(db.read(), (changes) => {
    attempts++;
    if (failed) throw new Error("暂不可用");
    return db.write(changes);
  });
  const edit = () =>
    commitRoleEdit((records) => {
      records.set("gameTokens", "[]");
      records.delete(`bin:${role.id}`);
    });
  await assert.rejects(edit(), /暂不可用/);
  assert.equal(json("gameTokens").length, 1);
  assert(json(`bin:${role.id}`));
  failed = false;
  await flushWorkspace();
  assert.equal(attempts, 1);
  await edit();
  bind();
  assert.deepEqual(json("gameTokens"), []);
  assert.equal(json(`bin:${role.id}`), null);
});
test("备份导入不会将旧计划、其他角色的登录资料或消费许可带回当前角色", async () => {
  await restoreFullBackup(backup({ gameTokens: JSON.stringify([role]) }));
  await restoreFullBackup(
    backup(
      {
        gameTokens: JSON.stringify([{ ...role, token: "unexpected" }]),
        scheduledTasks: JSON.stringify([
          { id: "p", enabled: true, selectedTokens: [role.id] },
        ]),
        [`daily-settings:${role.id}`]: JSON.stringify({
          costsReviewed: true,
          openBox: true,
        }),
      },
      { xyzw: { tokens: [credential(role.id, [9])] } },
    ),
  );
  assert.equal(json("gameTokens")[0].token, role.token);
  assert.equal(json(`bin:${role.id}`), null);
  assert.equal(json("scheduledTasks")[0].enabled, false);
  assert.equal(json(`daily-settings:${role.id}`).costsReviewed, false);
});

for (const operation of ["删除其他角色", "合并显示偏好", "合并其他角色"]) {
  test(`${operation}保存期间刷新凭据，内存和数据库均保留新值`, async () => {
    const other = { ...role, id: "other" };
    const original = [role, other];
    db.write([
      { key: "gameTokens", value: JSON.stringify(original), revision: 0 },
    ]);
    const started = Promise.withResolvers();
    const pending = Promise.withResolvers();
    initializeWorkspace(db.read(), async (changes) => {
      started.resolve();
      await pending.promise;
      return db.write(changes);
    });
    const roles = useWorkspaceRef("gameTokens", []);
    let edit;
    if (operation === "删除其他角色") {
      edit = commitRoleEdit((m) =>
        m.set("gameTokens", JSON.stringify([role])),
      ).then((next) => {
        roles.value = next;
      });
    } else {
      if (operation === "合并显示偏好") appStorage.setItem("theme", "dark");
      edit = restoreFullBackup(
        backup(
          operation === "合并显示偏好"
            ? { tokenViewMode: "list" }
            : { gameTokens: JSON.stringify([{ ...role, id: "additional" }]) },
        ),
      );
    }
    await started.promise;
    roles.value[0] = { ...role, token: "renewed" };
    const flush = Promise.all([flushWorkspace(), flushWorkspace()]);
    pending.resolve();
    await Promise.all([edit, flush]);
    await flushWorkspace();
    const expected =
      operation === "删除其他角色"
        ? [role.id]
        : operation === "合并显示偏好"
          ? [role.id, "other"]
          : [role.id, "other", "additional"];
    for (const list of [
      json("gameTokens"),
      JSON.parse(db.read().find((r) => r.key === "gameTokens").value),
    ]) {
      assert.equal(list[0].token, "renewed");
      assert.deepEqual(
        list.map((r) => r.id),
        expected,
      );
    }
    assert.equal(persistence.pending, 0);
  });
}

for (const mode of ["merge", "replace"]) {
  test(`备份 ${mode} 在连续刷新中同步更新角色列表，避免丢失或复活角色`, async () => {
    const old = [role, { ...role, id: "other" }];
    db.write([{ key: "gameTokens", value: JSON.stringify(old), revision: 0 }]);
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const releaseFirst = Promise.withResolvers();
    const releaseSecond = Promise.withResolvers();
    let attempt = 0;
    initializeWorkspace(db.read(), async (changes) => {
      attempt++;
      if (attempt === 1) {
        first.resolve();
        await releaseFirst.promise;
      } else if (attempt === 2) {
        second.resolve();
        await releaseSecond.promise;
      }
      return db.write(changes);
    });
    const roles = useWorkspaceRef("gameTokens", []);
    const restoring = restoreFullBackup(
      backup({
        gameTokens: JSON.stringify([{ ...role, id: "added" }]),
      }),
      mode,
    );
    await first.promise;
    roles.value[0] = { ...role, token: "new" };
    releaseFirst.resolve();
    if (mode === "merge") await second.promise;
    else await restoring;
    const index = mode === "merge" ? 1 : 0;
    roles.value[index] = { ...roles.value[index], token: "second" };
    releaseSecond.resolve();
    await restoring;
    await flushWorkspace();
    const expected =
      mode === "merge"
        ? [
            [role.id, "new"],
            ["other", "second"],
            ["added", role.token],
          ]
        : [["added", "second"]];
    for (const list of [
      roles.value,
      json("gameTokens"),
      JSON.parse(db.read()[0].value),
    ])
      assert.deepEqual(
        list.map((r) => [r.id, r.token]),
        expected,
      );
    assert.equal(persistence.pending, 0);
  });
}

test("导入计划时保留并发停用的旧计划和新增计划", async () => {
  const old = { id: "one", enabled: true, selectedTokens: [role.id] };
  db.write([
    { key: "gameTokens", value: JSON.stringify([role]), revision: 0 },
    { key: "scheduledTasks", value: JSON.stringify([old]), revision: 0 },
  ]);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  initializeWorkspace(db.read(), async (changes) => {
    started.resolve();
    await release.promise;
    return db.write(changes);
  });
  const restoring = restoreFullBackup(
    backup({ scheduledTasks: JSON.stringify([{ ...old, id: "two" }]) }),
  );
  await started.promise;
  appStorage.setItem(
    "scheduledTasks",
    JSON.stringify([{ ...old, enabled: false }]),
  );
  release.resolve();
  await restoring;
  bind();
  assert.deepEqual(json("scheduledTasks"), [
    { ...old, enabled: false },
    { ...old, id: "two", enabled: false },
  ]);
});

test(
  "导入失败后自动保存并发的普通改动，不重试导入",
  { timeout: 3000 },
  async () => {
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const saved = Promise.withResolvers();
    let attempts = 0;
    initializeWorkspace([], async (changes) => {
      if (++attempts === 1) {
        started.resolve();
        await release.promise;
        throw new Error("offline");
      }
      const receipt = db.write(changes);
      saved.resolve();
      return receipt;
    });
    const edit = restoreFullBackup(backup({ theme: "dark" }));
    await started.promise;
    appStorage.setItem("tokenViewMode", "list");
    release.resolve();
    await assert.rejects(edit, /offline/);
    await saved.promise;
    await flushWorkspace();
    assert.deepEqual(db.read(), [
      { key: "tokenViewMode", value: "list", revision: 1 },
    ]);
    assert.equal(attempts, 2);
  },
);
