// v1 remains portable to older exports. Field names describe the file format,
// not the location of the active data.
import { replaceSnapshot, snapshot } from "../persistence/store.js";
import {
  preferenceKey,
  recordStore,
  stores,
  validRecord,
} from "../tasks/workspaceSchema.js";
import { pruneRoleReferences, validateRole } from "./tokenImport.js";
const BACKUP_APP = "xyzw-web-helper";
const BACKUP_KIND = "xyzw-full-backup";
const BACKUP_VERSION = 1;

// Trigger a browser download of the backup as a dated JSON file.
export function downloadBackupFile(backup) {
  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `xyzw_full_backup_${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function parseJson(raw) {
  if (typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

// Merge two JSON arrays by primary key; existing database items win.
function mergeJsonArray(
  existingRaw,
  incomingRaw,
  idField,
  mergeMembers = false,
) {
  const existing = Array.isArray(parseJson(existingRaw))
    ? parseJson(existingRaw)
    : [];
  const incoming = Array.isArray(parseJson(incomingRaw))
    ? parseJson(incomingRaw)
    : [];
  const byId = new Map(
    existing
      .filter((item) => item?.[idField])
      .map((item) => [item[idField], item]),
  );
  const merged = [...existing];
  for (const item of incoming) {
    const id = item?.[idField];
    if (id && !byId.has(id)) {
      byId.set(id, item);
      merged.push(item);
    } else if (id && mergeMembers) {
      const group = byId.get(id);
      group.tokenIds = [
        ...new Set([
          ...(Array.isArray(group.tokenIds) ? group.tokenIds : []),
          ...(Array.isArray(item.tokenIds) ? item.tokenIds : []),
        ]),
      ];
    }
  }
  return merged;
}

export function validateBackup(data) {
  if (
    !data ||
    typeof data !== "object" ||
    data.app !== BACKUP_APP ||
    data.kind !== BACKUP_KIND
  )
    return "这不是本项目的全量备份文件";
  if (data.version !== BACKUP_VERSION) return "不支持的备份版本";
  if (!data.localStorage && !data.indexedDB) return "备份文件不包含任何数据";
  return null;
}
export function backupFromSnapshot(records) {
  const localStorage = Object.create(null);
  const indexedDB = {};
  for (const [key, raw] of records) {
    if (preferenceKey(key)) localStorage[key] = raw;
    const store = recordStore(key);
    if (!store) continue;
    const db = (indexedDB[store.db] ??= {});
    (db[store.name] ??= []).push(JSON.parse(raw));
  }
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    origin: globalThis.location?.origin ?? "",
    localStorage,
    indexedDB,
  };
}
export async function collectFullBackup() {
  return backupFromSnapshot(snapshot());
}

export function snapshotFromBackup(data) {
  const error = validateBackup(data);
  if (error) throw new Error(error);
  const records = new Map();
  function add(key, value) {
    if (
      typeof value !== "string" ||
      !validRecord(key, value) ||
      records.has(key)
    )
      throw new Error("备份数据格式异常，请核对后重试");
    records.set(key, value);
  }
  for (const [key, value] of Object.entries(data.localStorage ?? {}))
    if (preferenceKey(key)) add(key, value);
  for (const store of stores) {
    const items = data.indexedDB?.[store.db]?.[store.name];
    if (items === undefined) continue;
    if (!Array.isArray(items)) throw new Error("凭据记录格式错误");
    for (const record of items)
      add(store.prefix + record?.[store.field], JSON.stringify(record));
  }
  if (records.has("gameTokens"))
    for (const role of JSON.parse(records.get("gameTokens")))
      validateRole(role);
  return records;
}

function mergeValue(key, current, incoming) {
  if (key === "gameTokens" || key === "tokenGroups")
    return JSON.stringify(
      mergeJsonArray(current, incoming, "id", key === "tokenGroups"),
    );
  if (key === "scheduledTasks" || key === "task-templates")
    return JSON.stringify(mergeJsonArray(current, incoming, "id"));
  if (key === "xyzw:week-checks:v1") {
    const a = JSON.parse(current);
    const b = JSON.parse(incoming);
    if (a.week === b.week)
      return JSON.stringify({
        week: a.week,
        items: [...new Set([...a.items, ...b.items])],
      });
    return a.week > b.week ? current : incoming;
  }
  if (key === "xyzw:local-task-report:v1") {
    const rows = [...JSON.parse(current), ...JSON.parse(incoming)];
    const unique = new Map();
    for (const row of rows) {
      const id = JSON.stringify([row.id, row.start, row.mode]);
      if (!unique.has(id)) unique.set(id, row);
    }
    return JSON.stringify(
      [...unique.values()].sort((a, b) => b.start - a.start).slice(0, 250),
    );
  }
  return current;
}

export async function restoreFullBackup(data, mode = "merge") {
  if (!["merge", "replace"].includes(mode)) throw new Error("请选择合并或覆盖");
  const records = snapshotFromBackup(data);
  if (!records.size) throw new Error("没有可导入的助手数据");
  return replaceSnapshot((target) => {
    if (mode === "replace") target.clear();
    const existingIds = new Set(
      JSON.parse(target.get("gameTokens") ?? "[]").map((r) => r.id),
    );
    const stats = { localStorageKeys: 0, indexedDB: {} };
    const now = new Date().toISOString();
    for (const [key, raw] of records) {
      const store = recordStore(key);
      if (key.startsWith("bin:") && existingIds.has(key.slice(4))) continue;
      let value = raw;
      if (key === "scheduledTasks")
        value = JSON.stringify(
          JSON.parse(raw).map((task) => ({ ...task, enabled: false })),
        );
      if (key.startsWith("daily-settings:"))
        value = JSON.stringify({ ...JSON.parse(raw), costsReviewed: false });
      if (key === "gameTokens")
        value = JSON.stringify(
          JSON.parse(raw).map((role) => ({ ...role, lastUsed: now })),
        );
      if (store?.prefix === "legacy-role:")
        value = JSON.stringify({ ...JSON.parse(raw), lastUsed: now });
      if (target.has(key)) value = mergeValue(key, target.get(key), value);
      if (target.get(key) === value) continue;
      target.set(key, value);
      if (store) {
        const name = `${store.db}.${store.name}`;
        stats.indexedDB[name] = (stats.indexedDB[name] ?? 0) + 1;
      } else stats.localStorageKeys++;
    }
    pruneRoleReferences(
      target,
      new Set(JSON.parse(target.get("gameTokens") ?? "[]").map((r) => r.id)),
    );
    return stats;
  });
}
