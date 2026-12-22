import { appStorage } from "./store.js";

// The game tool uses the Storage interface. Only its durable settings belong
// to the role. Keep runtime identifiers and duplicate BIN hex out of backups.
const durable = (key) =>
  [
    "scriptToolPosition",
    "bin_tool_position",
    "userScripts",
    "userScripts_meta",
    "userScripts_chunked",
  ].includes(key) ||
  key.startsWith("GM_") ||
  key.startsWith("userScript_code_");

export function gamePreferences(runtime, id) {
  if (!id) throw new Error("游戏窗口缺少角色");
  const name = `game-settings:${id}`;
  const settings = new Map(
    JSON.parse(appStorage.getItem(name) ?? "[]").filter(([key]) =>
      durable(key),
    ),
  );
  const save = () => {
    if (settings.size) appStorage.setItem(name, JSON.stringify([...settings]));
    else appStorage.removeItem(name);
  };
  return {
    get length() {
      return runtime.length + settings.size;
    },
    key(i) {
      return i < runtime.length
        ? runtime.key(i)
        : ([...settings.keys()][i - runtime.length] ?? null);
    },
    getItem(key) {
      return durable(key) ? (settings.get(key) ?? null) : runtime.getItem(key);
    },
    setItem(key, value) {
      if (!durable(key)) return runtime.setItem(key, value);
      settings.set(key, String(value));
      save();
    },
    removeItem(key) {
      if (!durable(key)) return runtime.removeItem(key);
      if (settings.delete(key)) save();
    },
    clear() {
      runtime.clear();
      settings.clear();
      save();
    },
  };
}
