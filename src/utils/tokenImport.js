export function isDouyinMethod(method) {
  return method === "dyWxQrcode" || method === "dyQrcode";
}

export function isQrMethod(method) {
  return method === "wxQrcode" || isDouyinMethod(method);
}

const positiveId = (id) =>
  typeof id === "string"
    ? /^[1-9]\d{0,19}$/.test(id)
    : Number.isSafeInteger(id) && id > 0;

export function validQrRole(role) {
  return (
    positiveId(role?.roleId) &&
    positiveId(role.serverId) &&
    Number.isSafeInteger(Number(role.serverId))
  );
}

// A structured login may share its ID across servers. Keep the selected
// server-list identity for the subsequent role_getroleinfo check.
export function validQrCredentials(data, role) {
  if (!data || !validQrRole(role)) return false;
  if (
    data.serverId !== undefined &&
    (!positiveId(data.serverId) ||
      String(data.serverId) !== String(role.serverId))
  )
    return false;
  if (data.roleId !== undefined && !positiveId(data.roleId)) return false;
  if (data.token != null || data.gameToken != null) {
    const direct = data.token || data.gameToken;
    return (
      typeof direct === "string" &&
      !!direct.trim() &&
      (data.roleId === undefined || String(data.roleId) === String(role.roleId))
    );
  }
  return typeof data.roleToken === "string" && !!data.roleToken.trim();
}

// Launch material stays in memory. Never resolve a game window by nickname.
export function roleLoginBin(role, read, generate) {
  if (role.combUser && !isDouyinMethod(role.importMethod)) {
    if (!validQrRole(role)) throw new Error("请重新导入并确认角色和区服");
    return generate(role.combUser, role.serverId);
  }
  return read(role.id);
}

export function hostedMatch(role, managed) {
  return managed.find(
    (r) =>
      role.roleId != null &&
      r.gameId != null &&
      String(r.gameId) === String(role.roleId),
  );
}

export function usesBinRefresh(method) {
  return method === "bin" || method === "mobile" || isQrMethod(method);
}

export function canRefreshMethod(method) {
  return (
    method === "url" || method === "wxForceLogout" || usesBinRefresh(method)
  );
}

// Upgrading a manual token prevents cleanup but adds no refresh credential.
export function isPermanentToken(token) {
  return (
    token?.upgradedToPermanent === true || canRefreshMethod(token?.importMethod)
  );
}

// A role export is an append-only input, never a replacement for the workspace.
export function validateRole(role) {
  if (
    typeof role?.id !== "string" ||
    !role.id.trim() ||
    role.id.length > 192 ||
    /\p{Cc}/u.test(role.id) ||
    Object.hasOwn(Object.prototype, role.id) ||
    role.id === "prototype"
  )
    throw new Error("角色标识无效，请检查文件");
  if (
    typeof role.name !== "string" ||
    !role.name.trim() ||
    typeof role.token !== "string" ||
    !role.token.trim()
  )
    throw new Error("角色名称和 Token 均不能为空");
  if (
    role.wsUrl &&
    (typeof role.wsUrl !== "string" || !/^wss?:\/\//i.test(role.wsUrl))
  )
    throw new Error("自定义连接地址格式无效");
}

export function previewTokenImport(data, existing, records = new Map()) {
  if (!Array.isArray(data?.tokens) || !data.tokens.length)
    throw new Error("没有可导入的角色，原列表未更改");
  const ids = new Set(existing.map((r) => r.id));
  const credentials = new Set(existing.map((r) => r.token.trim()));
  const identities = new Set(
    existing.filter((r) => r.roleId).map((r) => String(r.roleId)),
  );
  const added = [];
  const skipped = [];
  const missing = [];
  const fileIds = new Set();
  for (const role of data.tokens) {
    validateRole(role);
    if (fileIds.has(role.id))
      throw new Error("文件内角色标识重复，请核对后再导入");
    fileIds.add(role.id);
    if (
      ids.has(role.id) ||
      credentials.has(role.token.trim()) ||
      (role.roleId && identities.has(String(role.roleId)))
    ) {
      skipped.push(role);
      continue;
    }
    ids.add(role.id);
    credentials.add(role.token.trim());
    if (role.roleId) identities.add(String(role.roleId));
    if (usesBinRefresh(role.importMethod) && !role.combUser) missing.push(role);
    added.push(role);
  }
  const targets = new Set(added.map((r) => r.id));
  const taskIds = new Set(
    JSON.parse(records.get("scheduledTasks") ?? "[]").map((t) => t.id),
  );
  const tasks = [];
  if (data.scheduledTasks != null && !Array.isArray(data.scheduledTasks))
    throw new Error("任务列表格式错误");
  for (const task of data.scheduledTasks ?? []) {
    if (
      !task?.id ||
      taskIds.has(task.id) ||
      !Array.isArray(task.selectedTokens) ||
      !task.selectedTokens.length ||
      !task.selectedTokens.every((id) => targets.has(id)) ||
      !Array.isArray(task.selectedTasks)
    )
      continue;
    tasks.push({ ...task, enabled: false });
    taskIds.add(task.id);
  }
  const settings = new Map();
  if (
    data.batchSettings &&
    !records.has("batchSettings") &&
    typeof data.batchSettings === "object" &&
    !Array.isArray(data.batchSettings)
  )
    settings.set("batchSettings", JSON.stringify(data.batchSettings));
  if (Array.isArray(data.tokenSettings))
    for (const item of data.tokenSettings) {
      if (
        !targets.has(item?.tokenId) ||
        !item.settings ||
        typeof item.settings !== "object" ||
        Array.isArray(item.settings)
      )
        continue;
      const k = `daily-settings:${item.tokenId}`;
      if (!records.has(k))
        settings.set(
          k,
          JSON.stringify({ ...item.settings, costsReviewed: false }),
        );
    }
  return { added, skipped, missing, tasks, settings };
}

export function pruneRoleReferences(records, valid) {
  const keep = (ids) =>
    Array.isArray(ids) ? ids.filter((id) => valid.has(id)) : [];
  if (
    records.has("selectedTokenId") &&
    !valid.has(records.get("selectedTokenId"))
  ) {
    records.delete("selectedTokenId");
    records.delete("selectedRoleInfo");
  }
  if (records.has("tokenGroups")) {
    const groups = JSON.parse(records.get("tokenGroups"));
    for (const group of groups) group.tokenIds = keep(group.tokenIds);
    records.set("tokenGroups", JSON.stringify(groups));
  }
  if (records.has("scheduledTasks")) {
    const tasks = JSON.parse(records.get("scheduledTasks"));
    for (const task of tasks) {
      const members = keep(task.selectedTokens);
      if (!members.length || members.length !== task.selectedTokens.length)
        task.enabled = false;
      task.selectedTokens = members;
    }
    records.set("scheduledTasks", JSON.stringify(tasks));
  }
}
