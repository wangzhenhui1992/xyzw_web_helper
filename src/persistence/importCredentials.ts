import type { Ref } from "vue";
import { inject } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { encodeValue } from "./codec";

// Selecting a role in a QR or BIN preview is not consent to store it.
// Only the final import action submits the selected records together.
export function useCredentialImport() {
  const target = inject<
    Ref<{
      id: string;
      roleId: string | number;
      serverId?: string | number;
    } | null>
  >("renewingRole", null);
  const pending = new Map<string, ArrayBuffer>();
  const store = useTokenStore();
  function stageBin(id: string, data: ArrayBuffer) {
    pending.set(id, data);
  }
  async function commitRoles(roles: typeof store.gameTokens) {
    const expected = target?.value;
    if (
      expected &&
      (roles.length !== 1 ||
        !expected.roleId ||
        String(roles[0].roleId) !== String(expected.roleId) ||
        (expected.serverId != null &&
          roles[0].serverId != null &&
          String(roles[0].serverId) !== String(expected.serverId)))
    )
      throw new Error("请选择原角色及区服，本次未保存");
    const batch = roles.map((r) => ({ ...r, id: expected?.id ?? r.id }));
    const bins = new Map<string, string | null>();
    for (const [idx, role] of batch.entries()) {
      const data = pending.get(roles[idx].id);
      if (data && !role.combUser) {
        const now = new Date();
        bins.set(
          role.id,
          JSON.stringify(
            encodeValue({ id: role.id, data, createdAt: now, updatedAt: now }),
          ),
        );
      } else if (role.combUser) bins.set(role.id, null);
    }
    await store.saveImportedRoles(batch, bins);
    for (const role of roles) pending.delete(role.id);
    return batch.map((role) => role.id);
  }
  return { stageBin, commitRoles };
}
