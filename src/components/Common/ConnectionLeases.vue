<script setup>
import { useMessage } from "naive-ui";
import { onMounted, onUnmounted } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { foreground, session } from "@/tasks/api";

const message = useMessage();
const store = useTokenStore();
let lease;
const renewing = new Set();
async function renew() {
  if (!session.value) return;
  const online = store.gameTokens.filter((t) =>
    ["connected", "connecting"].includes(store.getWebSocketStatus(t.id)),
  );
  await Promise.all(
    online.map(async (t) => {
      if (renewing.has(t.id)) return;
      renewing.add(t.id);
      const client = store.getWebSocketClient(t.id);
      try {
        await foreground(t.id, true);
      } catch (err) {
        if (client !== store.getWebSocketClient(t.id) || !session.value) return;
        if (
          err.status === 409 &&
          store.getWebSocketStatus(t.id) === "connected"
        )
          await store.closeWebSocketConnectionAsync(t.id);
        message.warning(`${t.name} 前台接管失败，请检查托管服务`);
      } finally {
        renewing.delete(t.id);
      }
    }),
  );
}

onMounted(() => {
  lease = setInterval(renew, 30000);
});
onUnmounted(() => clearInterval(lease));
</script>
<template><slot /></template>
