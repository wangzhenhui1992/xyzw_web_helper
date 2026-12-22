import naive from "naive-ui";
import { createPinia } from "pinia";
import { createApp } from "vue";
import { appStorage, databasePage } from "@/persistence/store";
import { useTokenStore } from "@/stores/tokenStore";

import App from "./App.vue";
import router from "./router";
import "@arco-design/web-vue/dist/arco.css";
import "virtual:uno.css";
import "./assets/styles/global.scss";

// 创建应用实例
const app = createApp(App);

// 使用插件
app.use(createPinia());
app.use(router);
app.use(naive);

// 全局主题应用：从工作台 读取并设置 data-theme 属性
const applyTheme = () => {
  const saved = appStorage.getItem("theme") || "auto";
  if (saved === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
  } else if (saved === "light") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    const prefersDark =
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (prefersDark)
      document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");

    // 跟随系统变更
    if (window.matchMedia) {
      window
        .matchMedia("(prefers-color-scheme: dark)")
        .addEventListener("change", (e) => {
          const t = appStorage.getItem("theme") || "auto";
          if (t === "auto") {
            if (e.matches)
              document.documentElement.setAttribute("data-theme", "dark");
            else document.documentElement.removeAttribute("data-theme");
          }
        });
    }
  }
};

applyTheme();

// 挂载应用
app.mount("#app");
if (databasePage) {
  const store = useTokenStore();
  window.addEventListener("workspace-lock", () => {
    for (const role of store.gameTokens)
      store.closeWebSocketConnection(role.id);
    for (const frame of document.querySelectorAll("iframe"))
      frame.src = "about:blank";
  });
}
