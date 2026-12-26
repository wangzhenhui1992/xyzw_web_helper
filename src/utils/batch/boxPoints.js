import { chestName, chestStock } from "../../tasks/dailySpend.js";
import { checkRole } from "../roleOperation.js";

const types = [2001, 2002, 2003, 2004];
const points = [1, 10, 20, 50];

// Find an exact combination before spending. Preserve 200 wood and prefer
// wood, then bronze, then gold. Only platinum needs enumeration (at most 20001 choices).
export function planBoxPoints(items, target) {
  if (!Number.isSafeInteger(target) || target < 1 || target > 1000000)
    throw new Error("目标积分无效");
  const stock = types.map((id) => chestStock(items, id));
  if (stock.includes(null)) throw new Error("宝箱库存待核实");
  const [wood, bronze, gold, platinum] = stock;
  const usable = Math.max(0, wood - 200);
  let best;
  for (let p = 0; p <= Math.min(platinum, Math.floor(target / 50)); p++) {
    const left = target - p * 50;
    // Bronze and gold are worth 1 and 2 units of ten. Maximize wood first.
    let tens = Math.max(0, Math.ceil((left - usable) / 10));
    if (!bronze && tens % 2) tens++;
    const g = Math.max(0, Math.ceil((tens - bronze) / 2));
    const b = tens - g * 2;
    const w = left - tens * 10;
    if (w < 0 || b < 0 || g > gold) continue;
    if (!best || w > best[0] || (w === best[0] && b > best[1]))
      best = [w, b, g, p];
  }
  if (!best) throw new Error("保留 200 个木质宝箱后无法精确达到目标，未开箱");
  return best
    .map((count, i) => ({
      itemId: types[i],
      points: points[i],
      count,
      stock: stock[i],
    }))
    .filter((x) => x.count);
}

export async function openByPoints({
  operation,
  role,
  roleId,
  target,
  delay = 300,
  log,
}) {
  checkRole(role, roleId);
  const plan = planBoxPoints(role.items, target);
  let verified = 0;
  let current = role;
  for (const { itemId, points, count, stock } of plan) {
    for (let n = 0; n < count; n += 10) {
      const number = Math.min(count - n, 10);
      if (chestStock(current.items, itemId) !== stock - n)
        throw new Error("库存已变化，已停止开箱");
      await operation.send("item_openbox", { itemId, number });
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      current = (await operation.send("role_getroleinfo"))?.role;
      checkRole(current, role.roleId ?? role.id);
      if (chestStock(current.items, itemId) !== stock - n - number)
        throw new Error(
          `${chestName(itemId)}扣减未确认，已核对 ${verified}/${
            target
          } 分，停止开箱`,
        );
      verified += number * points;
      log?.(
        `${chestName(itemId)} × ${number} · 按扣减库存核算 ${verified}/${
          target
        } 分`,
      );
    }
  }
  if (verified !== target)
    throw new Error(`开箱积分未达标，已核对 ${verified}/${target} 分`);
  return verified;
}
