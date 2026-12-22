import { useTokenStore } from "@/stores/tokenStore";
import { encodeValue } from "./codec";
import { appStorage, flushWorkspace } from "./store";

// Selecting a role in a QR or BIN preview is not consent to store it.
// Only the final import action submits the selected records together.
export function useCredentialImport() {
  const pending = new Map<string, ArrayBuffer>();
  const store = useTokenStore();
  function stageBin(id: string, data: ArrayBuffer) {
    pending.set(id, data);
  }
  async function commitRoles(roles: typeof store.gameTokens) {
    for (const role of roles) {
      const data = pending.get(role.id);
      const key = `bin:${role.id}`;
      if (data && !role.combUser) {
        const now = new Date();
        appStorage.setItem(
          key,
          JSON.stringify(
            encodeValue({ id: role.id, data, createdAt: now, updatedAt: now }),
          ),
        );
      } else if (role.combUser) appStorage.removeItem(key);
      const existing = store.gameTokens.find((t) => t.id === role.id);
      if (existing)
        store.updateToken(role.id, {
          ...role,
          combUser: role.combUser ?? null,
        });
      else store.addToken({ ...role });
    }
    await flushWorkspace();
    for (const role of roles) pending.delete(role.id);
  }
  return { stageBin, commitRoles };
}
