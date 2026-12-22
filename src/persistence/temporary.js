// A live socket, a tab identifier and the game launch material expire with the
// page. Never put the copied BIN hex or multi-window state in Web Storage.
export function memory() {
  const items = new Map();
  return {
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => {
      items.set(k, String(v));
    },
    removeItem: (k) => {
      items.delete(k);
    },
    clear: () => items.clear(),
  };
}
export const launchStorage = memory();
export const connectionStorage = memory();
export function coordinateTabs(receive) {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel("xyzw-presence-v1");
  function publish(key, value) {
    if (key.startsWith("ws_connection_"))
      channel.postMessage({ key, newValue: value });
  }
  const { setItem, removeItem } = connectionStorage;
  connectionStorage.setItem = (key, value) => {
    setItem(key, value);
    publish(key, value);
  };
  connectionStorage.removeItem = (key) => {
    removeItem(key);
    publish(key, null);
  };
  channel.onmessage = ({ data }) => {
    if (data?.key?.startsWith?.("ws_connection_")) {
      if (data.newValue === null) removeItem(data.key);
      else setItem(data.key, data.newValue);
      receive(data);
    }
  };
  return () => {
    channel.close();
    Object.assign(connectionStorage, { setItem, removeItem });
  };
}
