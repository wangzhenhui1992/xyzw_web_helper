import { PEACH_TASKS } from "./PeachTaskIds.js";

export async function claimPeachRewards(send, active) {
  async function read() {
    if (!active()) return;
    const response = await send("legion_getpayloadtask", {});
    const task = response?.payloadTask;
    if (!task?.taskMap) throw new Error("未获取到任务进度");
    return task;
  }
  let task = await read();
  if (!task || !active()) return;
  const progress = (type) =>
    Object.values(task.taskMap).find((v) => Number(v.typ) === type);
  const eligible = PEACH_TASKS.filter(({ type, target }) => {
    const item = progress(type);
    return item?.progress >= target && (item.claimedProgress ?? 0) < target;
  });
  for (const item of eligible) {
    if (!active()) return;
    await send("legion_claimpayloadtask", { taskId: item.id });
  }
  if (eligible.length) task = await read();
  if (!task || !active()) return;
  const claimed = eligible.filter(
    (item) => progress(item.type)?.claimedProgress >= item.target,
  ).length;
  let groups = 0;
  let unconfirmed = eligible.length - claimed;
  for (const taskGroup of [1, 2]) {
    const points = taskGroup === 1 ? task.legionPoint : task.selfPoint;
    const previous = task.progressMap?.[taskGroup] ?? 0;
    if (!(Math.min(35, Math.floor(points / 5) * 5) > previous)) continue;
    if (!active()) return;
    await send("legion_claimpayloadtaskprogress", { taskGroup });
    task = await read();
    if (!task || !active()) return;
    if (task.progressMap?.[taskGroup] > previous) groups++;
    else unconfirmed++;
  }
  return { claimed, groups, unconfirmed, task };
}

export function runPeachTurn(lp, role, run, now = Date.now()) {
  const bf = lp.lPWarData.battlefield;
  const self = bf.self;
  if (String(self.roleId) !== String(role.roleId))
    throw new Error("战场角色不匹配");
  if (bf.isEnd || bf.state === "ended") return "本场已结束";
  if (bf.state !== "started") return "等待开战";
  if (run.pending) {
    if (run.pending.state !== self.state || run.pending.aboard !== self.isOnCar)
      run.pending = null;
    else if (now - run.pending.at > 12000)
      throw new Error("未确认行动结果，请检查游戏提示");
    else return run.pending.label;
  }
  function send(label, action) {
    run.pending = { state: self.state, aboard: self.isOnCar, at: now, label };
    action();
    return label;
  }
  if (self.state === "watching") {
    // 用游戏窗口的 Map，避免跨窗口编码时丢失整数站位。
    const team = new (run.TeamMap ?? Map)();
    role.battleTeam.forEach((hero, slot) => {
      if (hero.heroId) team.set(slot, hero.heroId);
    });
    if (!team.size) throw new Error("请先布阵");
    return send("使用当前阵容出战", () =>
      lp.sendSetBattleTeam(team, self.lordWeaponId, self.petUId),
    );
  }
  if (self.isDead) return "等待自然复活";
  if (self.isFighting) return "战斗中";
  if (self.isMarching) return "行进中";
  if (self.state !== "idle") return "等待角色空闲";
  const map = lp.sourceMap.map;
  const pos = self.position;
  const targets = Array.from(bf.roles.values()).filter(
    (enemy) =>
      enemy.isEnemy &&
      !enemy.isDead &&
      !enemy.isFighting &&
      enemy.state === "idle" &&
      bf.getRolePos(enemy.roleId) &&
      map.getHexDistanceByVec(pos, enemy.position) <= 1,
  );
  const enemy = targets.sort((a, b) => a.power - b.power)[0];
  if (enemy) return send("挑战附近敌人", () => lp.sendBattle(enemy.roleId));
  if (self.isOnCar) return "正在护送蟠桃船";
  const cars = Array.from(bf.carData.values()).filter((c) => !c.isEndMarch);
  const car = cars.sort(
    (a, b) =>
      map.getHexDistanceByVec(pos, a.position) -
      map.getHexDistanceByVec(pos, b.position),
  )[0];
  if (!car) return "等待可争夺的蟠桃船";
  map.refreshMarchData(pos.x, pos.y);
  const path = lp.sourceMap
    .marchArr(car.position.x, car.position.y)
    ?.reverse()
    .map(({ x, y }) => ({ x, y }));
  if (!path?.length) return "等待可通行路线";
  return send(`前往 ${car.id} 号船`, () => lp.sendGetCar(car.id, path));
}
