import { useMessage } from "naive-ui";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useLegionWarStore } from "@/stores/legionWarStore";
import { useTokenStore } from "@/stores/tokenStore";
import { formatTimestamp1, getLastSaturday } from "@/utils/clubBattleUtils";
import { allianceincludes, gettoday } from "@/utils/clubWarrankUtils";
import {
  memberList,
  memberOrder,
  memberSummary,
  roleParams,
  saltRequest,
} from "@/utils/saltMembers";

function sortByAlliance(clubs) {
  const groups = new Map();
  for (const club of clubs) {
    if (!groups.has(club.alliance)) groups.set(club.alliance, []);
    groups.get(club.alliance).push(club);
  }
  const largest = [...groups.keys()].sort(
    (a, b) => groups.get(b).length - groups.get(a).length,
  )[0];
  return [
    largest,
    ...[...groups.keys()].filter((name) => name !== largest).sort(),
  ].flatMap((name) =>
    groups.get(name).sort((a, b) => b.redQuench - a.redQuench),
  );
}

function setTopThree(club) {
  club.topHeroes = [...club.roster].sort(memberOrder).slice(0, 3);
  club.redno = club.topHeroes.map((member) => `${member.redQuench || 0}红`);
  for (let i = 0; i < 3; i++) {
    club[`redno${i + 1}`] = club.redno[i] || "0红";
    club[`hb${i + 1}`] = club.topHeroes[i]?.holyBeast || 0;
  }
}

export function useSaltMatch() {
  const tokenStore = useTokenStore();
  const war = useLegionWarStore();
  const message = useMessage();
  const selectedTokenId = computed(() => tokenStore.selectedToken?.id);
  const currentLegionInfo = ref(null);
  const inputDate1 = ref(getLastSaturday());
  const queryDate = ref("");
  const saltFetchStartTime = ref(null);
  const battleRecords1 = ref(null);
  const loading1 = ref(false);
  const progress = ref("");
  const ScoreShow = ref(1);
  let controller = new AbortController();

  const opponents = computed(() => {
    const match = battleRecords1.value;
    if (!match) return [];
    const own =
      currentLegionInfo.value?.id ??
      currentLegionInfo.value?.legionId ??
      tokenStore.gameData?.roleInfo?.role?.legionId;
    const ownName = currentLegionInfo.value?.name;
    if (!own && !ownName) return [];
    const snapshot = war.rosterSnapshot;
    const sameBattle =
      snapshot &&
      snapshot.tokenId === selectedTokenId.value &&
      snapshot.date === queryDate.value &&
      (match.battlefieldId != null
        ? String(snapshot.battlefieldId) === String(match.battlefieldId)
        : match.legionRankList.every((club) =>
            snapshot.clubs.some((item) => String(item.id) === String(club.id)),
          ));
    return match.legionRankList
      .filter((club) =>
        own ? String(club.id) !== String(own) : club.name !== ownName,
      )
      .map((club) => {
        const live =
          sameBattle &&
          snapshot.clubs.find((item) => String(item.id) === String(club.id));
        const members = memberList(club.roster, live?.members);
        const loaded = new Map(
          club.roster.filter((m) => m.loaded).map((m) => [m.id, m]),
        );
        return {
          id: club.id,
          name: club.name,
          fromMap: Boolean(live),
          members: members.map((member) => loaded.get(member.id) || member),
        };
      });
  });

  const stop = () => {
    controller.abort();
    controller = new AbortController();
    loading1.value = false;
    progress.value = "";
  };

  const queryRole = (id) =>
    saltRequest(
      tokenStore,
      selectedTokenId.value,
      controller.signal,
      "rank_getroleinfo",
      roleParams(Number(id)),
    );

  async function fetchBattleRecords1() {
    stop();
    const { signal } = controller;
    const tokenId = selectedTokenId.value;
    currentLegionInfo.value = null;
    battleRecords1.value = null;
    if (!tokenId) return message.warning("请先选择游戏角色");
    if (tokenStore.getWebSocketStatus(tokenId) !== "connected") {
      return message.warning("请先连接游戏角色");
    }
    const request = (cmd, params) =>
      saltRequest(tokenStore, tokenId, signal, cmd, params);
    saltFetchStartTime.value = new Date();
    queryDate.value = formatTimestamp1(inputDate1.value || getLastSaturday());
    const live = queryDate.value === gettoday() && new Date().getHours() < 21;
    ScoreShow.value = live ? 1 : 0;
    loading1.value = true;
    progress.value = "正在查询盐场匹配";
    try {
      const own = await request("legion_getinfo");
      currentLegionInfo.value = own?.info ?? own?.legionData ?? null;
      let result;
      let battlefieldId;
      if (live) {
        const field = await request("legion_getbattlefield");
        if (!field?.info) throw new Error(field?.message || "未查询到盐场战场");
        battlefieldId = field.info.battlefieldId;
        result = await request("legion_getopponent", {
          phase: field.info.phase,
          battlefieldId,
        });
      } else {
        result = await request("legion_getwarrank", { date: queryDate.value });
      }
      const list = live ? result?.opponentList : result?.legionRankList;
      if (!list?.length)
        throw new Error(result?.message || "未查询到盐场匹配数据");
      const clubs = new Map();
      for (const club of list) {
        const id = club.id ?? club.legionId;
        if (!id || clubs.has(String(id))) continue;
        clubs.set(String(id), {
          ...club,
          id,
          sRScore: live ? club.sRScore : -1,
          roster: memberList(club.members, club.membersV2),
          topHeroes: [],
          alliance: allianceincludes(club.announcement),
        });
      }
      if (!clubs.size) throw new Error("未获取到俱乐部 ID");
      battleRecords1.value = {
        ...result,
        battlefieldId: battlefieldId ?? result.battlefieldId,
        legionRankList: [...clubs.values()],
      };
      const rows = battleRecords1.value.legionRankList;
      for (const [index, club] of rows.entries()) {
        progress.value = `正在查询 ${club.name || club.id}（${index + 1}/${rows.length}）`;
        const response = await request("legion_getinfobyid", {
          legionId: club.id,
        });
        const info = response?.legionData ?? response?.info;
        if (!info) continue;
        club.roster = memberList(club.roster, info.members, info.membersV2);
        club.name ||= info.name;
        club.redQuench = info.quenchNum ?? club.redQuench ?? 0;
        club.power = info.power ?? club.power ?? 0;
        club.announcement = info.announcement || club.announcement || "";
        club.alliance = allianceincludes(club.announcement);
        club.level = info.level || club.level || 30;
        setTopThree(club);
        for (const member of club.topHeroes) {
          const role = await request("rank_getroleinfo", roleParams(member.id));
          if (role?.roleInfo)
            Object.assign(member, memberSummary(role, member));
        }
        setTopThree(club);
      }
      battleRecords1.value.legionRankList = sortByAlliance(rows);
      message.success("盐场匹配数据加载成功");
    } catch (error) {
      if (!signal.aborted) message.warning(`盐场查询已停止，${error.message}`);
    } finally {
      if (!signal.aborted) {
        progress.value = "";
        loading1.value = false;
      }
    }
  }

  onMounted(fetchBattleRecords1);
  watch(selectedTokenId, fetchBattleRecords1, { flush: "sync" });
  onUnmounted(stop);
  return {
    battleRecords1,
    loading1,
    fetchBattleRecords1,
    currentLegionInfo,
    inputDate1,
    queryDate,
    saltFetchStartTime,
    ScoreShow,
    opponents,
    progress,
    stop,
    queryRole,
  };
}
