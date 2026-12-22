// Compatibility API for the older account store. Its records share the same
// encrypted transaction and backup format as the main role list.
import {
  appStorage,
  entriesStartingWith,
  flushWorkspace,
} from "../persistence/store.js";
export async function getKV(key) {
  const raw = appStorage.getItem(`legacy-kv:${key}`);
  return raw ? JSON.parse(raw).value : undefined;
}
export async function setKV(key, value) {
  appStorage.setItem(`legacy-kv:${key}`, JSON.stringify({ key, value }));
  await flushWorkspace();
}
export async function deleteKV(key) {
  appStorage.removeItem(`legacy-kv:${key}`);
  await flushWorkspace();
}
export async function getUserToken() {
  return (await getKV("userToken")) ?? appStorage.getItem("userToken");
}
export const setUserToken = (token) => setKV("userToken", token);
export function clearUserToken() {
  appStorage.removeItem("userToken");
  return deleteKV("userToken");
}
export async function getAllGameTokens() {
  return Object.fromEntries(
    entriesStartingWith("legacy-role:").map(([, raw]) => {
      const row = JSON.parse(raw);
      return [row.roleId, row];
    }),
  );
}
export async function putGameToken(roleId, tokenData) {
  appStorage.setItem(
    `legacy-role:${roleId}`,
    JSON.stringify({ ...tokenData, roleId }),
  );
  await flushWorkspace();
}
export async function deleteGameToken(roleId) {
  appStorage.removeItem(`legacy-role:${roleId}`);
  await flushWorkspace();
}
export async function clearGameTokens() {
  for (const [key] of entriesStartingWith("legacy-role:"))
    appStorage.removeItem(key);
  await flushWorkspace();
}
