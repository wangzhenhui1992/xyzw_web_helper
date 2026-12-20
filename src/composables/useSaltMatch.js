import { useMessage } from "naive-ui";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useLegionWarStore } from "@/stores/legionWarStore";
import { useTokenStore } from "@/stores/tokenStore";
import {
  formatTimestamp1,
  getLastSaturday,
  isLegionWarAccessible,
} from "@/utils/clubBattleUtils";
import { roleParams } from "@/utils/clubMembers";
import { allianceincludes, gettoday } from "@/utils/clubWarrankUtils";
import {
  createSaltBatchRequest,
  memberList,
  memberOrder,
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
  const connectionNotice = ref("");
  const unfinished = ref(false);
  const ScoreShow = ref(1);
  let controller = new AbortController();

  function isOpponent(club) {
    const own =
      currentLegionInfo.value?.id ??
      currentLegionInfo.value?.legionId ??
      tokenStore.gameData?.roleInfo?.role?.legionId;
    const ownName = currentLegionInfo.value?.name;
    return own
      ? String(club.id) !== String(own)
      : ownName && club.name !== ownName;
  }

  const battleRosters = computed(() => {
    const match = battleRecords1.value;
    const snapshot = war.rosterSnapshot;
    const sameBattle =
      match &&
      snapshot &&
      snapshot.tokenId === selectedTokenId.value &&
      snapshot.date === queryDate.value &&
      (match.battlefieldId != null
        ? String(snapshot.battlefieldId) === String(match.battlefieldId)
        : match.legionRankList.every((club) =>
            snapshot.clubs.some((item) => String(item.id) === String(club.id)),
          ));
    return new Map(
      sameBattle
        ? snapshot.clubs.map((club) => [String(club.id), club.members])
        : [],
    );
  });

  const opponents = computed(() => {
    if (!battleRecords1.value) return [];
    return battleRecords1.value.legionRankList
      .filter(isOpponent)
      .map((club) => {
        const live = battleRosters.value.get(String(club.id));
        const members = memberList(club.roster, live);
        const loaded = new Map(
          club.roster.filter((m) => m.loaded).map((m) => [m.id, m]),
        );
        return {
          id: club.id,
          name: club.name,
          fromMap: Boolean(live?.length),
          members: members.map((member) => loaded.get(member.id) || member),
        };
      });
  });

  const stop = () => {
    controller.abort();
    controller = new AbortController();
    loading1.value = false;
    progress.value = "";
    connectionNotice.value = "";
  };

  const queryRole = (id) =>
    saltRequest(
      tokenStore,
      selectedTokenId.value,
      controller.signal,
      "rank_getroleinfo",
      roleParams(id),
    );

  async function fetchMatch(request, signal) {
    saltFetchStartTime.value = new Date();
    queryDate.value = formatTimestamp1(inputDate1.value || getLastSaturday());
    const accessible = isLegionWarAccessible();
    const live =
      queryDate.value === gettoday() &&
      (new Date().getHours() < 21 || accessible);
    ScoreShow.value = live ? 1 : 0;
    progress.value = "正在查询盐场匹配";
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
      if (accessible && field.info.sid && result?.opponentList?.length) {
        progress.value = "正在获取本场参战名单";
        try {
          await war.fetchRoster(field.info, signal);
        } catch {
          if (!signal.aborted)
            message.warning("暂时无法获取战场名单，将按匹配和俱乐部资料查询");
        }
        signal.throwIfAborted();
      }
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
        detailsLoaded: false,
        finished: false,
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
  }

  async function fetchBattleRecords1(resume = false) {
    stop();
    const { signal } = controller;
    const tokenId = selectedTokenId.value;
    if (resume !== true) {
      currentLegionInfo.value = null;
      battleRecords1.value = null;
      unfinished.value = false;
    }
    if (!tokenId) return message.warning("请先选择游戏角色");
    const { request, loadMembers } = createSaltBatchRequest(
      tokenStore,
      tokenId,
      signal,
      (text) => {
        connectionNotice.value = text;
      },
    );
    loading1.value = true;
    try {
      if (!battleRecords1.value) await fetchMatch(request, signal);
      signal.throwIfAborted();
      unfinished.value = true;
      const rows = battleRecords1.value.legionRankList;
      for (const [index, club] of rows.entries()) {
        if (club.finished) continue;
        const label = `正在查询 ${club.name || club.id}（${index + 1}/${rows.length}）`;
        progress.value = label;
        if (!club.detailsLoaded) {
          const response = await request(
            "legion_getinfobyid",
            { legionId: club.id },
            index > 0,
          );
          const info = response?.legionData ?? response?.info ?? {};
          club.roster = memberList(
            club.roster,
            info.members,
            info.membersV2,
            battleRosters.value.get(String(club.id)),
          );
          club.name ||= info.name;
          club.redQuench = info.quenchNum ?? club.redQuench ?? 0;
          club.power = info.power ?? club.power ?? 0;
          club.announcement = info.announcement || club.announcement || "";
          club.alliance = allianceincludes(club.announcement);
          club.level = info.level || club.level || 30;
          setTopThree(club);
          club.detailsLoaded = true;
        }
        const members = isOpponent(club) ? club.roster : club.topHeroes;
        await loadMembers(members, () => {
          progress.value = `${label} · 已查 ${members.filter((m) => m.loaded).length}/${members.length} 人`;
        });
        signal.throwIfAborted();
        setTopThree(club);
        club.finished = true;
      }
      unfinished.value = false;
      battleRecords1.value.legionRankList = sortByAlliance(rows);
      message.success("盐场匹配数据加载成功");
    } catch (error) {
      if (!signal.aborted) message.warning(`盐场查询已停止，${error.message}`);
    } finally {
      if (!signal.aborted) {
        progress.value = "";
        connectionNotice.value = "";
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
    resumeQuery: computed(() =>
      unfinished.value && !loading1.value
        ? () => fetchBattleRecords1(true)
        : undefined,
    ),
    progress: computed(() =>
      [progress.value, connectionNotice.value].filter(Boolean).join(" · "),
    ),
    stop,
    queryRole,
  };
}
