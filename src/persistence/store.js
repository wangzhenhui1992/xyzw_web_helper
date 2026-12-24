import { reactive, ref, watch } from "vue";
import { validRecord } from "../tasks/workspaceSchema.js";

export const databasePage =
  typeof document !== "undefined" &&
  !!document.querySelector('meta[name="xyzw-storage"][content="database"]');
export const persistence = reactive({
  connected: false,
  locked: false,
  pending: 0,
  saving: false,
  error: "",
  conflict: false,
  stale: false,
});
const baseline = new Map();
const revisions = new Map();
const values = new Map();
const dirty = new Set();
let writeBatch;
let timer;
let writing;
let channel;
const pending = () => {
  persistence.pending = dirty.size;
};

export function initializeWorkspace(records, writer) {
  if (writing) throw new Error("仍在保存数据");
  clearTimeout(timer);
  timer = undefined;
  baseline.clear();
  values.clear();
  revisions.clear();
  dirty.clear();
  for (const { key, value, revision } of records) {
    if (value !== null) {
      values.set(key, value);
      baseline.set(key, value);
    }
    revisions.set(key, revision);
  }
  writeBatch = writer;
  Object.assign(persistence, {
    connected: !!writer,
    locked: false,
    saving: false,
    pending: 0,
    error: "",
    conflict: false,
    stale: false,
  });
}
function schedule(key) {
  if (!writeBatch) return;
  dirty.add(key);
  pending();
  if (!timer && !writing && !persistence.error) {
    timer = setTimeout(() => {
      timer = undefined;
      flushWorkspace().catch(() => {});
    }, 100);
  }
}
export function snapshot() {
  return new Map(values);
}
export function entriesStartingWith(prefix) {
  return [...values].filter(([key]) => key.startsWith(prefix));
}

// Keep synchronous readers and Pinia consumers in memory. No on-disk fallback.
export const appStorage = {
  getItem: (key) => values.get(key) ?? null,
  setItem(key, raw) {
    const value = String(raw);
    if (values.get(key) === value) return;
    if (!validRecord(key, value)) throw new Error("不支持的存档格式");
    values.set(key, value);
    schedule(key);
  },
  removeItem(key) {
    if (!values.delete(key)) return;
    schedule(key);
  },
};

export function useWorkspaceRef(key, initial) {
  const raw = appStorage.getItem(key);
  const isString = typeof initial === "string";
  const state = ref(raw === null ? initial : isString ? raw : JSON.parse(raw));
  watch(
    state,
    (value) => {
      if (value == null) appStorage.removeItem(key);
      else appStorage.setItem(key, isString ? value : JSON.stringify(value));
    },
    { deep: true, flush: "sync" },
  );
  return state;
}

async function commit(changes, closing = false) {
  const result = await writeBatch(changes, closing);
  if (
    !Array.isArray(result) ||
    result.length !== changes.length ||
    result.some(
      (r, i) => r.key !== changes[i].key || !Number.isSafeInteger(r.revision),
    )
  )
    throw new Error("数据库未确认保存");
  for (const { key, revision } of result) revisions.set(key, revision);
  for (const { key, value } of changes) {
    if (value === null) baseline.delete(key);
    else baseline.set(key, value);
  }
  channel?.postMessage("saved");
}
function change(key, value) {
  return { key, value: value ?? null, revision: revisions.get(key) ?? 0 };
}
async function drain(closing) {
  persistence.saving = true;
  try {
    while (dirty.size) {
      if (persistence.locked) throw new Error("请先登录账号");
      const batch = [...dirty].map((key) => change(key, values.get(key)));
      await commit(batch, closing);
      for (const { key, value } of batch)
        if ((values.get(key) ?? null) === value) dirty.delete(key);
      pending();
    }
    persistence.error = "";
    persistence.conflict = false;
  } catch (error) {
    persistence.conflict = error.status === 409;
    persistence.error = persistence.conflict
      ? error.message
      : "数据库未确认保存，改动仅在当前页面。请保持页面打开并重试。";
    throw error;
  } finally {
    persistence.saving = false;
  }
}
export async function flushWorkspace(closing = false) {
  clearTimeout(timer);
  timer = undefined;
  if (!writeBatch) return;
  if (writing) await writing;
  if (!dirty.size) return;
  writing = drain(closing);
  try {
    await writing;
  } finally {
    writing = undefined;
  }
}

export async function claimWorkspaceSlot(id, now, request) {
  if (!writeBatch || persistence.locked) return false;
  const key = `lastTaskExecution_${id}`;
  const minute = Math.floor(now.getTime() / 60000);
  if (values.get(key) === String(minute)) return false;
  await flushWorkspace();
  const scheduleRevision = revisions.get("scheduledTasks");
  const result = await request("workspace-claim", {
    id: String(id),
    minute,
    scheduleRevision,
  });
  if (
    result.key !== key ||
    !Number.isSafeInteger(result.revision) ||
    !validRecord(key, result.value)
  )
    throw new Error("数据库未确认定时任务");
  values.set(key, result.value);
  revisions.set(key, result.revision);
  baseline.set(key, result.value);
  return (
    result.acquired === true &&
    !persistence.locked &&
    scheduleRevision === revisions.get("scheduledTasks")
  );
}

// Restore commits only the diff and updates the live snapshot only after the
// server acknowledges every record. Existing views reload after a restore.
export async function replaceSnapshot(next) {
  if (!writeBatch) throw new Error("请在数据库入口导入备份");
  await flushWorkspace();
  const changes = [];
  for (const key of new Set([...baseline.keys(), ...next.keys()])) {
    if (next.get(key) !== baseline.get(key))
      changes.push(change(key, next.get(key)));
  }
  if (!changes.length) return;
  if (changes.some((c) => !validRecord(c.key, c.value)))
    throw new Error("备份格式无效，未写入");
  writing = commit(changes);
  try {
    await writing;
    for (const { key, value } of changes) {
      if (dirty.has(key)) continue;
      if (value === null) values.delete(key);
      else values.set(key, value);
    }
  } finally {
    writing = undefined;
  }
  if (dirty.size) await flushWorkspace();
}

export function installSaveGuards() {
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("xyzw-workspace-v1");
    channel.onmessage = ({ data }) => {
      if (data === "saved") persistence.stale = true;
      if (data === "logout") window.dispatchEvent(new Event("workspace-lock"));
    };
  }
  window.addEventListener("beforeunload", (event) => {
    if (!dirty.size && !writing) return;
    event.preventDefault();
    event.returnValue = "";
  });
  function finish() {
    if (dirty.size && !persistence.conflict)
      flushWorkspace(true).catch(() => {});
  }
  window.addEventListener("pagehide", finish);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) finish();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) window.location.reload();
  });
}
export function notifyLogout() {
  channel?.postMessage("logout");
}

// A destructive edit must never be staged as a pending background retry.
// Compute its snapshot after pending writes have settled, then publish only
// the acknowledged diff. A rejected request leaves the current view intact.
export async function commitRoleEdit(update) {
  await flushWorkspace();
  if (persistence.locked || writing || dirty.size)
    throw new Error("仍在保存其他更改，请稍后重试");
  const next = snapshot();
  const result = update(next);
  const changes = [];
  for (const key of new Set([...values.keys(), ...next.keys()])) {
    if (next.get(key) !== values.get(key))
      changes.push(change(key, next.get(key)));
  }
  if (changes.some((c) => !validRecord(c.key, c.value)))
    throw new Error("角色或设置格式无效");
  if (!changes.length) return result;
  if (writeBatch) {
    writing = commit(changes);
    persistence.saving = true;
    try {
      await writing;
    } catch (e) {
      if (e.status === 409) persistence.stale = true;
      throw e;
    } finally {
      writing = undefined;
      persistence.saving = false;
    }
  }
  for (const { key, value } of changes) {
    if (value === null) values.delete(key);
    else values.set(key, value);
    dirty.delete(key);
  }
  pending();
  if (dirty.size) schedule([...dirty][0]);
  return result;
}
