import { ref } from "vue";
import { base64ToAb, encodeValue } from "@/persistence/codec";
import {
  appStorage,
  entriesStartingWith,
  flushWorkspace,
} from "@/persistence/store";
// Hook 返回类型
interface UseIndexedDBReturn {
  // 状态
  isReady: Ref<boolean>;
  error: Ref<string | null>;

  // 操作方法
  storeArrayBuffer: (
    key: string,
    data: ArrayBuffer,
    metadata?: Record<string, any>,
  ) => Promise<boolean>;
  getArrayBuffer: (key: string) => Promise<ArrayBuffer | null>;
  getAllKeys: () => Promise<string[]>;
  deleteArrayBuffer: (key: string) => Promise<boolean>;
  clearAll: () => Promise<boolean>;
  getStorageInfo: () => Promise<{ totalSize: number; keyCount: number }>;
}

// Kept as a compatibility hook for BIN importers. Login material is only
// decoded in memory, never written to a browser database.
export function useIndexedDB(): UseIndexedDBReturn {
  const error = ref<string | null>(null);
  const rows = () => entriesStartingWith("bin:");
  const read = (key: string) => {
    const raw = appStorage.getItem(`bin:${key}`);
    return raw ? JSON.parse(raw) : null;
  };
  const getArrayBuffer = async (key: string) => {
    const record = read(key);
    return record ? base64ToAb(record.data.b64) : null;
  };
  const persist = async (mutate: () => void) => {
    try {
      error.value = null;
      mutate();
      await flushWorkspace();
      return true;
    } catch {
      error.value = "登录资料未能保存，请检查数据库连接";
      return false;
    }
  };
  return {
    isReady: ref(true),
    error,
    getArrayBuffer,
    storeArrayBuffer: async (key, data, metadata) =>
      persist(() => {
        const createdAt = read(key)?.createdAt ?? new Date();
        const record = encodeValue({
          id: key,
          data,
          metadata,
          createdAt,
          updatedAt: new Date(),
        });
        appStorage.setItem(`bin:${key}`, JSON.stringify(record));
      }),
    getAllKeys: async () => rows().map(([key]) => key.slice(4)),
    deleteArrayBuffer: async (key) =>
      persist(() => appStorage.removeItem(`bin:${key}`)),
    clearAll: async () =>
      persist(() => {
        for (const [key] of rows()) appStorage.removeItem(key);
      }),
    getStorageInfo: async () => {
      const records = rows();
      const totalSize = records.reduce(
        (size, [, raw]) =>
          size + base64ToAb(JSON.parse(raw).data.b64).byteLength,
        0,
      );
      return { totalSize, keyCount: records.length };
    },
  };
}
export default useIndexedDB;
