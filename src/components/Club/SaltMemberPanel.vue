<template>
  <section class="salt-members">
    <div class="controls">
      <strong>对手成员</strong>
      <span v-if="clubs.length"
        >{{ clubs.length }} 家俱乐部 · 已查 {{ completed }}/{{ total }} 人</span
      >
      <NButton
        size="small"
        type="primary"
        :disabled="!clubs.length"
        @click="expanded = !expanded"
      >
        {{ expanded ? "收起名单" : "查看名单" }}
      </NButton>
      <NButton v-if="running" size="small" type="warning" @click="stop"
        >停止查询</NButton
      >
      <NButton
        v-else
        size="small"
        :disabled="!!busy || (!resume && completed === total)"
        @click="resume ? resume() : start()"
      >
        {{ started || resume ? "继续查询" : "查询全部成员" }}
      </NButton>
      <NButton v-if="busy" size="small" type="warning" @click="emit('stop')"
        >停止查询</NButton
      >
    </div>
    <p v-if="busy" role="status">{{ busy }}</p>
    <p v-else-if="!clubs.length">
      暂无对手名单，请确认当前角色的俱乐部和查询日期后刷新。
    </p>
    <template v-if="clubs.length">
      <p v-if="status" role="status">{{ status }} {{ connectionNotice }}</p>
      <p v-if="!clubs.every((club) => club.fromMap)">
        匹配和俱乐部资料可能只含展示成员。战场开放时会自动合并本场参战名单。
      </p>
      <template v-if="expanded">
        <div class="controls">
          <NSelect
            v-model:value="selected"
            :options="options"
            filterable
            size="small"
            style="width: 240px; max-width: 100%"
          />
          <span
            >{{ active.fromMap ? "战场名单" : "匹配名单" }} ·
            {{ rows.length }} 人</span
          >
        </div>
        <div class="scroll" v-if="rows.length">
          <table>
            <thead>
              <tr>
                <th>成员 / ID</th>
                <th>红淬</th>
                <th>战力</th>
                <th>阵容</th>
                <th>上阵武将</th>
                <th>圣兽</th>
                <th>功法</th>
                <th>玩具</th>
                <th>宠物</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <td>
                  <div class="identity">
                    <img
                      v-if="row.headImg"
                      :src="row.headImg"
                      alt=""
                      loading="lazy"
                    />
                    <div>
                      {{ row.name || "未获取昵称"
                      }}<small
                        >{{ row.id }} {{ row.loaded ? "" : "· 待查" }}</small
                      >
                    </div>
                  </div>
                </td>
                <td data-label="红淬">{{ row.redQuench ?? "—" }}</td>
                <td data-label="战力">
                  {{ row.power == null ? "—" : formatPower(row.power) }}
                </td>
                <td data-label="阵容">{{ row.lineupType || "—" }}</td>
                <td data-label="上阵武将" class="heroes">
                  {{ row.heroes || "—" }}
                </td>
                <td data-label="圣兽">{{ row.holyBeast ?? "—" }}</td>
                <td data-label="功法">{{ row.legacy || "—" }}</td>
                <td data-label="玩具">{{ row.toy || "—" }}</td>
                <td data-label="宠物">{{ row.pet || "—" }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else>
          {{
            busy
              ? "正在逐家加载，可切换到已查询的俱乐部。"
              : "暂未获取到这家俱乐部的成员。"
          }}
        </p>
      </template>
    </template>
    <small>每家按 5 人一组查询，切换俱乐部时随机等待 8–15 秒。</small>
  </section>
</template>

<script setup>
import { NButton, NSelect } from "naive-ui";
import { computed, onUnmounted, ref, watch } from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { formatPower } from "@/utils/legionWar";
import {
  createSaltBatchRequest,
  memberOrder,
  waitBetweenClubs,
} from "@/utils/saltMembers";

const props = defineProps({
  clubs: { type: Array, required: true },
  busy: { type: String, default: "" },
  resume: Function,
});
const emit = defineEmits(["stop"]);
const tokenStore = useTokenStore();
const expanded = ref(false);
const selected = ref(null);
const running = ref(false);
const started = ref(false);
const status = ref("");
const connectionNotice = ref("");
const clubs = ref([]);
const active = computed(
  () => clubs.value.find((c) => c.id === selected.value) || clubs.value[0],
);
const rows = computed(() =>
  [...(active.value?.members || [])].sort(memberOrder),
);
const options = computed(() =>
  clubs.value.map((club) => ({
    value: club.id,
    label: `${club.name || club.id}（${club.members.filter((m) => m.loaded).length}/${club.members.length}）`,
  })),
);
const allMembers = computed(() => clubs.value.flatMap((club) => club.members));
const total = computed(() => allMembers.value.length);
const completed = computed(
  () => allMembers.value.filter((m) => m.loaded).length,
);
let controller;

function stop() {
  controller?.abort();
  connectionNotice.value = "";
  running.value = false;
  status.value = "已停止，已查询的成员保留在当前页面。";
}

watch(
  [() => props.clubs, () => tokenStore.selectedToken?.id],
  ([list, tokenId], [, previousToken]) => {
    // 同一场地图刷新时，正在查询的名单保持稳定，保留已经返回的详情。
    const previous = tokenId === previousToken ? clubs.value : [];
    if (previous.length && list.length && running.value) return;
    const loaded = new Map(
      previous
        .flatMap((club) => club.members)
        .filter((member) => member.loaded)
        .map((member) => [member.id, member]),
    );
    stop();
    if (!list.some((club) => club.id === selected.value))
      selected.value = list[0]?.id;
    status.value = "";
    started.value = false;
    clubs.value = list.map((club) => ({
      ...club,
      members: club.members.map(
        (member) => loaded.get(member.id) || { ...member },
      ),
    }));
  },
  { immediate: true },
);
onUnmounted(stop);

async function start() {
  if (props.busy || running.value) return;
  const tokenId = tokenStore.selectedToken?.id;
  controller = new AbortController();
  const { signal } = controller;
  const { loadMembers } = createSaltBatchRequest(
    tokenStore,
    tokenId,
    signal,
    (text) => {
      connectionNotice.value = text;
    },
  );
  expanded.value = true;
  running.value = true;
  started.value = true;
  try {
    let first = true;
    for (const [index, club] of clubs.value.entries()) {
      if (club.members.every((m) => m.loaded)) continue;
      if (!first) {
        status.value = "正在等待切换俱乐部";
        await waitBetweenClubs(signal);
      }
      first = false;
      await loadMembers(club.members, () => {
        status.value = `正在查询第 ${index + 1}/${clubs.value.length} 家 · ${club.name || club.id} · 已查 ${club.members.filter((m) => m.loaded).length}/${club.members.length} 人`;
      });
    }
    if (!signal.aborted) status.value = "已查询当前名单中的所有成员。";
  } catch (error) {
    if (!signal.aborted)
      status.value = `查询已停止，${error.message}。已保留进度。`;
  } finally {
    if (!signal.aborted) running.value = false;
  }
}
</script>

<style scoped>
.salt-members {
  container-type: inline-size;
  overflow-wrap: anywhere;
  padding: 14px 16px;
  margin: 12px 0;
  border: 1px solid var(--border-color, #8899aa45);
  border-radius: 10px;
  font-size: 13px;
  text-align: left;
}
.controls,
.identity {
  display: flex;
  align-items: center;
  gap: 10px;
}
.controls {
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.scroll {
  overflow: auto;
  max-height: 440px;
  margin: 10px 0;
}
table {
  width: 100%;
  border-collapse: collapse;
}
td,
th {
  padding: 9px 12px;
  text-align: left;
  border-bottom: 1px solid #8899aa30;
}
th {
  background: #8899aa15;
}
img {
  width: 32px;
  height: 32px;
  border-radius: 50%;
}
small {
  display: block;
  opacity: 0.76;
  font-size: 12px;
}
p {
  margin: 6px 0;
}
@container (max-width: 840px) {
  table,
  tbody {
    display: block;
  }
  thead {
    display: none;
  }
  tr {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    padding: 12px 0;
    border-bottom: 1px solid #8899aa30;
  }
  td {
    padding: 0;
    border: none;
  }
  td:first-child {
    grid-column: span 2;
    font-weight: 600;
  }
  td::before {
    display: block;
    content: attr(data-label);
    font-size: 12px;
    color: var(--text-secondary);
  }
  .heroes {
    order: 1;
    grid-column: 1 / -1;
  }
}
@container (max-width: 410px) {
  .controls strong {
    flex-grow: 1;
  }
  .controls .n-button {
    flex: 1 0 40%;
  }
}
</style>
