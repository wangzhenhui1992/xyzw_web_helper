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

// 地图、两种匹配样式和手动查看共用同一队列。上一条结束后才开始计时。
export function createSaltQueue(sleep = wait, random = Math.random) {
  let tail = Promise.resolve();
  return (signal, request, newClub = false) => {
    const result = tail.then(async () => {
      signal.throwIfAborted();
      const ms = newClub ? 8000 + random() * 7000 : 3000 + random() * 3000;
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
  newClub = false,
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
    newClub || command === "legion_getinfobyid",
  );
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

export function roleParams(roleId) {
  return {
    roleId,
    bottleType: 0,
    includeBottleTeam: false,
    isSearch: false,
    includeHero: true,
    includeHeroDetail: true,
    includePearl: true,
  };
}

export function memberOrder(a, b) {
  return (
    (b.redQuench ?? -1) - (a.redQuench ?? -1) || (b.power || 0) - (a.power || 0)
  );
}

export async function loadMembers(clubs, request, signal, progress) {
  const seen = new Map();
  for (const club of clubs) {
    for (const member of club.members) {
      if (member.loaded) seen.set(member.id, member);
    }
  }
  for (const [index, club] of clubs.entries()) {
    let first = true;
    for (const member of club.members) {
      signal.throwIfAborted();
      if (!seen.has(member.id)) {
        progress(index, member);
        const response = await request(member.id, first);
        signal.throwIfAborted();
        seen.set(member.id, memberSummary(response, member));
        first = false;
      }
      Object.assign(member, seen.get(member.id));
    }
  }
}
