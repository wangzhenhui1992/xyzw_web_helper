import { Buffer } from "node:buffer";
import { TaskError } from "../src/tasks/run.js";
import { validRecord } from "../src/tasks/workspaceSchema.js";
import { open, seal } from "./vault.js";

export class WorkspaceConflict extends TaskError {}
const maximumBytes = 24 * 1024 * 1024;
const maximumKeys = 8192;
const binding = (key, revision) => JSON.stringify(["workspace", key, revision]);

// One authenticated owner per installation. Keep tombstones to reject delayed
// saves from other devices after deletion. Never join this data to scheduler status.
export function createWorkspace(db, key) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS workspace (name TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload BLOB)",
  );
  const data = db.prepare(
    "SELECT name,revision,payload FROM workspace ORDER BY name",
  );
  const find = db.prepare(
    "SELECT name,revision,payload FROM workspace WHERE name=?",
  );
  const upsert = db.prepare(
    "INSERT INTO workspace(name,revision,payload) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET revision=excluded.revision,payload=excluded.payload",
  );
  const usage = db.prepare(
    "SELECT count(*) AS size,coalesce(sum(length(payload)),0) AS bytes FROM workspace",
  );
  const decode = ({ name, revision, payload }) => ({
    key: name,
    revision,
    value:
      payload === null ? null : open(key, binding(name, revision), payload),
  });
  function write(changes, scheduleRevision) {
    if (
      !Array.isArray(changes) ||
      changes.length === 0 ||
      changes.length > maximumKeys
    )
      throw new TaskError("存档批次无效");
    const names = new Set();
    for (const item of changes) {
      if (
        !item ||
        !Number.isSafeInteger(item.revision) ||
        item.revision < 0 ||
        names.has(item.key) ||
        !validRecord(item.key, item.value)
      )
        throw new TaskError("存档包含未知字段或格式错误");
      names.add(item.key);
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      // A batch page can be open on multiple devices. Check the active
      // schedule and reserve a minute under the same SQLite write lock.
      if (scheduleRevision !== undefined) {
        const schedule = find.get("scheduledTasks");
        const [entry] = changes;
        const id = entry.key.slice("lastTaskExecution_".length);
        if (
          !schedule?.payload ||
          schedule.revision !== scheduleRevision ||
          !JSON.parse(decode(schedule).value).some(
            (task) => String(task.id) === id && task.enabled === true,
          )
        ) {
          throw new WorkspaceConflict("定时任务已修改或停用，请重新载入");
        }
        const last = find.get(entry.key);
        if (
          last?.payload &&
          Number(decode(last).value) >= Number(entry.value)
        ) {
          db.exec("COMMIT");
          return [{ ...decode(last), acquired: false }];
        }
        entry.revision = last?.revision ?? 0;
      }
      const result = [];
      for (const { key: name, value, revision } of changes) {
        const previous = find.get(name);
        const current = previous?.revision ?? 0;
        if ((previous ? decode(previous).value : null) === value) {
          result.push({ key: name, revision: current });
          continue;
        }
        if (revision !== current)
          throw new WorkspaceConflict(
            "其他设备已更新同一项，请先导出未保存的改动，再重新载入",
          );
        if (value !== null && Buffer.byteLength(value) > maximumBytes)
          throw new TaskError("单项数据过大");
        const next = current + 1;
        upsert.run(
          name,
          next,
          value === null ? null : seal(key, binding(name, next), value),
        );
        result.push({ key: name, revision: next });
      }
      const { size, bytes } = usage.get();
      if (bytes > maximumBytes || size > maximumKeys)
        throw new TaskError("工作台超过 24 MiB 或记录上限，未写入");
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function claim({ id, minute, scheduleRevision } = {}, now = Date.now()) {
    if (
      typeof id !== "string" ||
      !Number.isSafeInteger(scheduleRevision) ||
      minute !== Math.floor(now / 60000)
    )
      throw new TaskError("请检查设备时间与定时任务版本");
    const entry = {
      key: `lastTaskExecution_${id}`,
      value: String(minute),
      revision: 0,
    };
    const [result] = write([entry], scheduleRevision);
    return { acquired: true, value: entry.value, ...result };
  }
  function roleSummaries() {
    const stored = find.get("gameTokens");
    if (!stored?.payload) return [];
    return JSON.parse(decode(stored).value).map(({ id, name, server }) => ({
      id,
      name: typeof name === "string" ? name : "未命名角色",
      server: typeof server === "string" ? server : "",
    }));
  }
  return {
    roleSummaries,
    read: () => data.all().map(decode),
    write: (changes) => write(changes),
    claim,
  };
}
