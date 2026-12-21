<template>
  <n-card title="本场自动对战" size="small" class="peach-auto">
    <n-space align="center">
      <template v-if="!running">
        <n-button type="primary" :disabled="!connected" @click="start(false)"
          >开始本场自动对战</n-button
        >
        <n-button :disabled="!connected" @click="start(true)"
          >仅领取奖励</n-button
        >
      </template>
      <n-button v-else type="error" @click="stop">停止执行</n-button>
      <n-text role="status">{{ status }}</n-text>
    </n-space>
    <p>
      使用当前阵容争船、护送和挑战附近敌人，阵亡后等待自然复活，结束后领取任务和积分奖励。不报名、不购买或使用道具。
    </p>
    <n-text depth="3"
      >对战需要本机
      BIN。游戏登录会暂时断开该角色的助手连接，也可能顶下其他设备。请保留本页，切换角色或离开会停止。</n-text
    >
    <div v-if="lines.length" class="peach-run">
      <iframe
        v-if="src"
        ref="frame"
        :src="src"
        title="蟠桃园游戏窗口"
        allow="autoplay; fullscreen"
      />
      <div class="activity">
        <n-text v-if="stats" strong>{{ stats }}</n-text>
        <div role="log" aria-label="对战记录">
          <div v-for="(line, index) in lines" :key="index">{{ line }}</div>
        </div>
      </div>
    </div>
  </n-card>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import useIndexedDB from "@/hooks/useIndexedDB";
import { useTokenStore } from "@/stores/tokenStore";
import {
  buildMultiGameFrameSrc,
  clearMultiGameLaunch,
  prepareMultiGameLaunch,
} from "@/utils/gameLauncher";
import { claimPeachRewards, runPeachTurn } from "@/utils/peachAutoBattle.js";

const props = defineProps({ tokenId: String });
const store = useTokenStore();
const { getArrayBuffer } = useIndexedDB();
const connected = computed(
  () => store.getWebSocketStatus(props.tokenId) === "connected",
);
const frame = ref(null);
const src = ref("");
const running = ref(false);
const status = ref("等待开始");
const stats = ref("");
const lines = ref([]);
let current;

function log(text) {
  if (status.value === text) return;
  status.value = text;
  lines.value.unshift(`${new Date().toLocaleTimeString()}  ${text}`);
  lines.value.length = Math.min(lines.value.length, 12);
}

function stop() {
  current?.abort();
  log("已停止");
}
window.addEventListener("pagehide", stop);
onBeforeUnmount(() => {
  window.removeEventListener("pagehide", stop);
  stop();
});

async function start(rewardsOnly) {
  if (running.value || !connected.value) return;
  const token = store.selectedToken;
  const roleId = store.gameData.roleInfo?.role?.roleId;
  if (!roleId || token?.id !== props.tokenId) return log("请先连接角色");
  const controller = new AbortController();
  current = controller;
  const active = () =>
    !controller.signal.aborted && store.selectedToken?.id === token.id;
  const send = (cmd, params) =>
    store.sendMessageWithPromise(token.id, cmd, params, 10000);
  running.value = true;
  stats.value = "";
  lines.value = [];
  try {
    if (!rewardsOnly) {
      log("正在检查参赛资格");
      const result = await send("legion_getpayloadbf", {});
      if (!active()) return;
      const info = result?.info;
      const clock =
        store.getWebSocketClient(token.id)?.serverTime || Date.now();
      if (result?.ended || info?.endTime * 1000 <= clock)
        return log("本场已结束，可单独领取奖励");
      if (!info?.bfId || !info.endTime || result.roleBfState !== "normal")
        return log("本场尚未匹配或没有参赛资格");
      await play(token, roleId, info, clock, controller.signal);
      if (!active()) return;
      log("本场已结束，等待结算和助手重连");
      for (let i = 0; i < 20 && active(); i++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (connected.value && i >= 2) break;
      }
    }
    if (!active()) return;
    if (!connected.value) return log("助手未连接，重连后可点「仅领取奖励」");
    log("正在核对任务和积分奖励");
    const result = await claimPeachRewards(send, active);
    if (!active()) return;
    const { claimed, groups, unconfirmed, task } = result;
    log(`个人 ${task.selfPoint} 分，俱乐部 ${task.legionPoint} 分`);
    log(
      `已核实领取 ${claimed} 项任务、${groups} 组积分奖励${
        unconfirmed ? `，另有 ${unconfirmed} 项未确认` : ""
      }`,
    );
  } catch (error) {
    if (active()) log(error.message || "执行失败，请检查游戏连接");
  } finally {
    running.value = false;
    current = null;
  }
}

async function play(token, roleId, info, clock, signal) {
  // 使用独立的启动清单，不能覆盖多开页面正在使用的 sessionStorage。
  let manifest;
  const sessions = {
    getItem: () => manifest,
    setItem: (_, value) => {
      manifest = value;
    },
    removeItem: () => {
      manifest = null;
    },
  };
  const clear = () =>
    clearMultiGameLaunch({ localStorage, sessionStorage: sessions });
  const offset = clock - Date.now();
  const now = () => Date.now() + offset;
  const { launch } = await prepareMultiGameLaunch({
    tokens: [token],
    getArrayBuffer,
    localStorage,
    sessionStorage: sessions,
  });
  if (signal.aborted) return clear();
  if (!launch.sessions.length)
    throw new Error("无法读取本机 BIN，请先导入该角色的 BIN");
  const session = launch.sessions[0];
  src.value = buildMultiGameFrameSrc(import.meta.env.BASE_URL, session);
  log("正在加载游戏，首次下载可能需要数分钟");
  try {
    await new Promise((resolve, reject) => {
      const state = {};
      let deadline = now() + 300000;
      let entering = false;
      const finish = (error) => {
        clearInterval(timer);
        signal.removeEventListener("abort", cancel);
        window.removeEventListener("message", onMessage);
        if (error) reject(error);
        else resolve();
      };
      const cancel = () => finish();
      const onMessage = (event) => {
        const data = event.data;
        if (
          event.origin === location.origin &&
          event.source === frame.value?.contentWindow &&
          data?.channel === "multi-game" &&
          data.scope === session.scopeId &&
          data.type === "fatal"
        )
          finish(new Error("游戏资源加载失败"));
      };
      const timer = setInterval(() => {
        if (now() >= info.endTime * 1000) return finish();
        if (now() > deadline)
          return finish(
            new Error(
              entering ? "战场未响应，已停止" : "游戏加载超时，请检查游戏登录",
            ),
          );
        const win = frame.value?.contentWindow;
        if (!win?.__require) return;
        let role, lp;
        try {
          role = win.__require("ServerData").ROLE;
          if (!role?.roleId) return log("等待游戏登录");
          if (String(role.roleId) !== String(roleId))
            return finish(new Error("游戏角色不匹配，已停止"));
          lp = win
            .__require("ModuleManager")
            .GET_MODULE(win.__require("Configs").ModuleType.LEGION_PAYLOAD);
        } catch {
          return log("正在加载游戏模块");
        }
        if (!lp || !role.legionId) return log("等待俱乐部数据");
        try {
          if (!entering) {
            // 客户端在首轮开打前五分钟开放战场，goto 会先刷新俱乐部报名状态。
            const ready = info.startTime * 1000 - 300000;
            if (now() < ready) {
              deadline = ready + 90000;
              return log("已就绪，等待本场开放");
            }
            entering = true;
            state.TeamMap = win.Map;
            deadline = now() + 180000;
            log("正在进入战场");
            lp.goto().catch(() => finish(new Error("进入战场失败")));
            return;
          }
          const bf = lp.lPWarData.battlefield;
          if (bf?.isEnd || bf?.state === "ended") return finish();
          if (
            !bf?.self ||
            !lp.sourceMap?.map ||
            !lp.lpNetworkData.isConnected()
          )
            return;
          if (bf.id !== info.bfId) throw new Error("场次已变化，已停止");
          deadline = now() + 30000;
          const self = bf.self;
          stats.value = `争船 ${self.robCarCnt} 次 · 击杀 ${
            self.winCnt
          } 次 · 阵亡 ${self.dieCnt} 次`;
          log(runPeachTurn(lp, role, state));
        } catch (error) {
          finish(error);
        }
      }, 1500);
      window.addEventListener("message", onMessage);
      signal.addEventListener("abort", cancel, { once: true });
    });
  } finally {
    src.value = "";
    clear();
    await nextTick();
    if (store.selectedToken?.id === token.id && !connected.value)
      store.selectToken(token.id);
  }
}
</script>
<style scoped>
.peach-run {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 16px;
}
.activity {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 1.8;
}
iframe {
  width: min(360px, 100%);
  aspect-ratio: 9/16;
  border: 0;
}
</style>
