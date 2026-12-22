import { createApp } from "vue";
import { gamePreferences } from "./persistence/gamePreferences";
import StorageAccess from "./persistence/StorageAccess.vue";
import {
  databasePage,
  flushWorkspace,
  initializeWorkspace,
  installSaveGuards,
  persistence,
} from "./persistence/store";
import { launchStorage, memory } from "./persistence/temporary";
import { api, secure } from "./tasks/api";

let mounted = false;
let gate;
const target = document.getElementById("app");
function lock(error) {
  if (gate) return;
  target.hidden = true;
  persistence.locked = true;
  document.body.classList.add("workspace-locked");
  const host = document.createElement("div");
  host.className = "access-host";
  document.body.append(host);
  gate = createApp(StorageAccess, {
    error,
    retry: async (credentials) => {
      if (!secure) throw new Error("请通过 HTTPS 或本机隧道使用数据库");
      if (credentials) await api("login", credentials);
      await load();
      gate.unmount();
      host.remove();
      gate = null;
      target.hidden = false;
      document.body.classList.remove("workspace-locked");
    },
  });
  gate.mount(host);
}
async function load() {
  if (databasePage) {
    const { records } = await api("workspace");
    if (!mounted) {
      initializeWorkspace(
        records,
        async (changes, closing) =>
          (await api("workspace-save", { changes }, closing)).versions,
      );
      installSaveGuards();
      window.addEventListener("workspace-lock", () => {
        persistence.locked = true;
        launchStorage.clear();
        if (!persistence.pending && !persistence.saving) {
          target.hidden = true;
          window.location.reload();
          return;
        }
        lock("管理会话已结束，请重新验证设备以保存改动");
      });
    } else {
      persistence.locked = false;
      await flushWorkspace().catch(() => {});
    }
  } else {
    // Static previews never read old browser data or send it to a server.
    initializeWorkspace([]);
  }
  if (mounted) return;
  Object.defineProperty(window, "__xyzwLaunch", { value: launchStorage });
  Object.defineProperty(window, "__xyzwGameStorage", {
    value: { gamePreferences, memory },
  });
  await import("./application.js");
  mounted = true;
}
load().catch((error) => lock(error.status === 401 ? "" : error.message));
