// Only application-owned records are portable. Device cookies, launch data,
// connection leases and unrelated keys from a shared origin are never imported.
const keys = new Set([
  "gameTokens",
  "selectedTokenId",
  "selectedRoleInfo",
  "tokenGroups",
  "theme",
  "tokenSortConfig",
  "tokenViewMode",
  "userPreferences",
  "batchSettings",
  "scheduledTasks",
  "task-templates",
  "xyzw:local-task-report:v1",
  "xyzw:batch-receipts:v1",
  "xyzw:week-checks:v1",
  "club_warrank_style",
  "peach_info_style",
  "peach_battle_records_style",
  "club_battle_records_style",
  "club_month_battle_records_style",
  "xyzw.mobile-login-device.v1",
  "apex:estCooldown:v2",
  "ws_debug_level",
  "ws_debug_verbose",
  "last_read_changelog_version",
  "changelog_subscribed",
  "changelogs",
  "xyzw_chat_msg_list",
  "user",
  "token",
  "userToken",
  "gameRoles",
  "selectedRole",
  "registeredUsers",
]);
const dynamic =
  /^(?:daily-settings:|dailyTasks_|game-settings:|lastTaskExecution_|saved_lineups_).{1,192}$/u;
const printable = (key) => !/\p{Cc}/u.test(key);
export function preferenceKey(key) {
  return (
    typeof key === "string" &&
    (keys.has(key) || (dynamic.test(key) && printable(key)))
  );
}
export const stores = [
  { db: "xyzw", name: "tokens", field: "id", prefix: "bin:" },
  {
    db: "xyzw_token_db",
    name: "gameTokens",
    field: "roleId",
    prefix: "legacy-role:",
  },
  { db: "xyzw_token_db", name: "kv", field: "key", prefix: "legacy-kv:" },
];
export function recordStore(key) {
  return stores.find(
    (s) =>
      key.startsWith(s.prefix) &&
      key.length > s.prefix.length &&
      key.length <= 220 &&
      printable(key),
  );
}
const arrays = new Set([
  "gameTokens",
  "tokenGroups",
  "scheduledTasks",
  "task-templates",
  "xyzw:local-task-report:v1",
  "xyzw:batch-receipts:v1",
  "xyzw_chat_msg_list",
  "registeredUsers",
]);
const json = new Set([
  "selectedRoleInfo",
  "tokenSortConfig",
  "userPreferences",
  "batchSettings",
  "xyzw:week-checks:v1",
  "xyzw.mobile-login-device.v1",
  "apex:estCooldown:v2",
  "gameRoles",
  "selectedRole",
  "user",
  "changelogs",
]);
export function validRecord(key, value) {
  if (typeof key !== "string") return false;
  const store = recordStore(key);
  if (!preferenceKey(key) && !store) return false;
  if (value === null) return true;
  if (typeof value !== "string") return false;
  try {
    if (store) {
      const record = JSON.parse(value);
      if (
        record?.[store.field] == null ||
        store.prefix + record[store.field] !== key
      )
        return false;
      if (store.prefix === "bin:") {
        const data = record.data;
        return (
          ["ArrayBuffer", "TypedArray"].includes(data?.__xyzwType) &&
          typeof data.b64 === "string" &&
          data.b64.length > 0 &&
          data.b64.length % 4 === 0 &&
          /^[A-Z0-9+/]+={0,2}$/i.test(data.b64)
        );
      }
      return true;
    }
    if (arrays.has(key)) {
      const entries = JSON.parse(value);
      if (!Array.isArray(entries)) return false;
      if (key === "gameTokens" || key === "tokenGroups") {
        const ids = new Set();
        for (const entry of entries) {
          if (typeof entry?.id !== "string" || !entry.id || ids.has(entry.id))
            return false;
          if (key === "gameTokens" && typeof entry.token !== "string")
            return false;
          ids.add(entry.id);
        }
      }
    } else if (
      json.has(key) ||
      /^(?:daily-settings:|dailyTasks_|game-settings:|saved_lineups_)/.test(key)
    ) {
      const parsed = JSON.parse(value);
      if (key.startsWith("game-settings:"))
        return (
          Array.isArray(parsed) &&
          parsed.every(
            (pair) =>
              Array.isArray(pair) &&
              pair.length === 2 &&
              pair.every((part) => typeof part === "string"),
          )
        );
      if (key === "xyzw:week-checks:v1")
        return Array.isArray(parsed?.items) && parsed.week != null;
    }
    return true;
  } catch {
    return false;
  }
}
