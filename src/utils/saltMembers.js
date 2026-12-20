import { watch } from "vue";
import { memberBatches, queryClubMember } from "./clubMembers.js";
import {
  formatWeapon,
  getLineupType,
  HERO_DICT,
  legacycolor,
} from "./HeroList.js";
import { getShowPet } from "./PetList.js";

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

// 地图、匹配和手动查看共用队列。俱乐部内的成员详情单独按蟠桃方式分批。
const clubInterval = (random = Math.random) =>
  Math.floor(8000 + random() * 7000);

export function createSaltQueue(sleep = wait, random = Math.random) {
  let tail = Promise.resolve();
  return (signal, request, newClub = false) => {
    const result = tail.then(async () => {
      signal.throwIfAborted();
      const ms = newClub ? clubInterval(random) : 3000 + random() * 3000;
      await sleep(Math.floor(ms), signal);
      signal.throwIfAborted();
      const response = await request();
      signal.throwIfAborted();
      return response;
    });
    tail = result.catch(() => {});
    return result;
  };
}

const queueSaltRequest = createSaltQueue();

export function saltRequest(
  store,
  tokenId,
  signal,
  command,
  params = {},
  newClub = command === "legion_getinfobyid",
) {
  return queueSaltRequest(
    signal,
    () => {
      if (
        store.selectedToken?.id !== tokenId ||
        store.getWebSocketStatus(tokenId) !== "connected"
      ) {
        throw new Error("角色已切换或连接已断开");
      }
      return store.sendMessageWithPromise(tokenId, command, params, 10000);
    },
    newClub,
  );
}

// 只为盐场批量读取保留断点。等待重连时释放共享队列，恢复后仍按原间隔发送。
export function createSaltBatchRequest(store, tokenId, signal, showConnection) {
  const run = async (send) => {
    while (true) {
      signal.throwIfAborted();
      if (store.selectedToken?.id !== tokenId) throw new Error("角色已切换");
      const connection = store.wsConnections[tokenId];
      if (store.getWebSocketStatus(tokenId) === "connected") {
        showConnection("");
        try {
          return await send();
        } catch (error) {
          signal.throwIfAborted();
          // 连接正常时的超时、业务错误等仍交给调用方处理。
          if (
            store.wsConnections[tokenId] === connection &&
            store.getWebSocketStatus(tokenId) === "connected"
          )
            throw error;
          continue;
        }
      }

      const code = connection?.closeCode;
      const reason = code ? `连接断开（${code}）` : "连接中断";
      if (store.reconnectingTokenId === tokenId) {
        showConnection(`${reason}，正在尝试重连，已保留进度。`);
      } else {
        showConnection(
          connection?.status === "connecting"
            ? "连接中，连上后自动继续查询。"
            : `${reason}，已暂停。请手动连接当前角色，连上后自动继续查询。`,
        );
      }
      await waitForConnectionChange(store, tokenId, signal);
    }
  };

  const request = (command, params, newClub) =>
    run(() => saltRequest(store, tokenId, signal, command, params, newClub));

  const loaded = new Map();
  async function loadMembers(members, progress) {
    for (const member of members) {
      if (member.loaded) loaded.set(member.id, member);
      else if (loaded.has(member.id))
        Object.assign(member, loaded.get(member.id));
    }
    const pending = members.filter((member) => !member.loaded);
    for (const batch of memberBatches(pending)) {
      signal.throwIfAborted();
      progress(batch);
      // 整批共用一次重连。保留同批已返回的详情，恢复时只补未完成的成员。
      await run(async () => {
        const results = await Promise.allSettled(
          batch
            .filter((member) => !member.loaded)
            .map(async (member) => {
              const response = await queryClubMember(store, tokenId, member.id);
              signal.throwIfAborted();
              if (store.selectedToken?.id !== tokenId)
                throw new Error("角色已切换");
              Object.assign(member, memberSummary(response, member));
              loaded.set(member.id, member);
            }),
        );
        const failed = results.find((result) => result.status === "rejected");
        if (failed) throw failed.reason;
      });
    }
  }

  return { request, loadMembers };
}

export function waitBetweenClubs(signal) {
  signal.throwIfAborted();
  return wait(clubInterval(), signal);
}

function waitForConnectionChange(store, tokenId, signal) {
  return new Promise((resolve, reject) => {
    const unwatch = watch(
      () => [
        store.selectedToken?.id,
        store.getWebSocketStatus(tokenId),
        store.reconnectingTokenId,
      ],
      () => {
        unwatch();
        signal.removeEventListener("abort", cancel);
        resolve();
      },
    );
    function cancel() {
      unwatch();
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

export function memberList(...sources) {
  const members = new Map();
  for (const source of sources) {
    for (const [key, value] of Object.entries(source || {})) {
      const role = value?.roleInfo ?? value;
      const id = Number(
        role?.roleId ??
          role?.roleID ??
          role?.id ??
          (Array.isArray(source)
            ? typeof role === "object"
              ? undefined
              : role
            : key),
      );
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      const previous = members.get(id);
      members.set(id, {
        id,
        name: role?.name || role?.custom?.name || previous?.name,
        headImg: role?.headImg || role?.custom?.headImg || previous?.headImg,
        power: role?.power ?? previous?.power,
        redQuench:
          role?.custom?.red_quench_cnt ??
          role?.redQuench ??
          previous?.redQuench,
        holyBeast: role?.custom?.holy_beast_cnt ?? previous?.holyBeast,
      });
    }
  }
  return [...members.values()];
}

export function battlefieldRosters(battlefield) {
  const roles = new Map();
  for (const [key, role] of Object.entries(battlefield.roles || {})) {
    const id = String(role.legionID ?? role.legionId);
    if (!roles.has(id)) roles.set(id, {});
    roles.get(id)[key] = role;
  }
  return Object.values(battlefield.legions || {}).map((club) => ({
    id: club.id,
    name: club.name,
    members: memberList(club.membersV2, roles.get(String(club.id))),
    fromMap: true,
  }));
}

export function memberSummary(response, member) {
  const role = response?.roleInfo;
  if (!role || (role.roleId != null && Number(role.roleId) !== member.id)) {
    throw new Error("未收到对应的角色信息");
  }
  const heroes = Object.values(role.heroes || {})
    .filter(Boolean)
    .sort((a, b) => a.battleTeamSlot - b.battleTeamSlot);
  const equipment = heroes.flatMap((hero) =>
    Object.values(hero.equipment || {}),
  );
  const red = equipment
    .flatMap((item) => Object.values(item?.quenches || {}))
    .filter((slot) => Number(slot?.colorId) === 6).length;
  const pet = getShowPet(response);
  return {
    ...member,
    name: role.name || member.name,
    headImg: role.headImg || member.headImg,
    power: role.power ?? member.power,
    redQuench: equipment.some((item) => item?.quenches)
      ? red
      : member.redQuench,
    holyBeast: heroes.length
      ? heroes.filter((hero) => hero.hB?.active).length
      : member.holyBeast,
    lineupType: heroes.length ? getLineupType(heroes) : "",
    heroes: heroes
      .map(
        (hero) => HERO_DICT[hero.heroId]?.name || hero.heroName || hero.heroId,
      )
      .join(" · "),
    legacy: legacycolor[role.legacy?.color]?.name,
    toy: formatWeapon(role.lordWeaponId),
    pet: pet && (pet.level ? `${pet.name} Lv.${pet.level}` : pet.name),
    loaded: true,
  };
}

export function memberOrder(a, b) {
  return (
    (b.redQuench ?? -1) - (a.redQuench ?? -1) || (b.power || 0) - (a.power || 0)
  );
}
