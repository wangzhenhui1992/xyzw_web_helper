const CONFIG_ROOT = "https://xxz-xyzw-res.hortorgames.com/data";
const configsByVersion = new Map();

/** Load the full official configuration, sharing immutable version downloads. */
export async function loadPeriodicTaskConfig() {
  const versionResponse = await fetch(`${CONFIG_ROOT}/version.json`, {
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (!versionResponse.ok) throw new Error("获取周期任务配置版本失败");
  const { version } = await versionResponse.json();
  if (typeof version !== "string" || !/^[\w-]+$/.test(version))
    throw new Error("周期任务配置版本无效");
  if (!configsByVersion.has(version)) {
    configsByVersion.clear();
    const pending = (async () => {
      const response = await fetch(`${CONFIG_ROOT}/${version}/config.json`, {
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error("下载周期任务配置失败");
      const config = await response.json();
      if (!config || typeof config !== "object" || Array.isArray(config))
        throw new Error("周期任务配置格式无效");
      return { ...config, periodicConfigVersion: version };
    })();
    configsByVersion.set(version, pending);
    pending.catch(() => {
      if (configsByVersion.get(version) === pending)
        configsByVersion.delete(version);
    });
  }
  return configsByVersion.get(version);
}
