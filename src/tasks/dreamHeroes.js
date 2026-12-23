function redCount(slots) {
  return Object.values(slots ?? {}).filter(
    (slot) => slot?.colorId === 6 || slot?.colorId === "6",
  ).length;
}

function heroReds(hero) {
  // C_QuenchNum_HelpTips1 counts the better side of each piece separately.
  let reds = 0;
  for (const piece of Object.values(hero.equipment ?? {})) {
    reds += Math.max(redCount(piece?.quenches), redCount(piece?.quenches2));
  }
  return reds;
}

export function rankedDreamHeroes(role) {
  const heroes = role?.heroes;
  if (!heroes || typeof heroes !== "object" || Array.isArray(heroes)) return [];
  const ranked = [];
  for (const [key, hero] of Object.entries(heroes)) {
    const id = Number(key);
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      String(id) !== key ||
      !Number.isSafeInteger(hero?.level) ||
      hero.level <= 0 ||
      (hero.heroId !== undefined && hero.heroId !== id)
    )
      continue;
    ranked.push({ id, level: hero.level, reds: heroReds(hero) });
  }
  return ranked
    .sort((a, b) => b.level - a.level || b.reds - a.reds || a.id - b.id)
    .slice(0, 5)
    .map((hero) => hero.id);
}
