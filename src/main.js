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
import { api } from "./tasks/api";

let mounted = false;
let gate;
const target = document.getElementById("app");
function lock(error, initialLock) {
  if (gate) return;
  target.hidden = true;
  persistence.locked = true;
  document.body.classList.add("workspace-locked");
  const host = document.createElement("div");
  host.className = "access-host";
  document.body.append(host);
  gate = createApp(StorageAccess, {
    error,
    initialLock,
    retry: async (credentials) => {
      if (credentials) {
        const result = await api("login", credentials);
        if (result.requireChange || result.requireMfa) return result;
      }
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
        lock("登录已失效，请用原账号重新登录以保存改动");
      });
    } else {
      persistence.locked = false;
      // A second 401 during the retry re-locks this same gate. Other save
      // errors remain visible in the workspace so conflicts can be resolved.
      await flushWorkspace().catch(() => {});
      if (persistence.locked)
        throw Object.assign(
          new Error("登录再次失效，改动仍保留在当前页面，请重新登录。"),
          { status: 401 },
        );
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
load().catch((error) =>
  lock(
    error.status === 401 ? "" : error.message,
    error.status === 401 ? error : undefined,
  ),
);
