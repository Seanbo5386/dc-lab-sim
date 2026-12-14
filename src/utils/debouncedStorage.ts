import type { StateStorage } from "zustand/middleware";
import { logger } from "@/utils/logger";

type PendingWrite = {
  value: string;
  timer: ReturnType<typeof setTimeout>;
  deadline: ReturnType<typeof setTimeout>;
};

/** Keep the trailing write, but bound the wait even on a busy dashboard. */
export function createDebouncedStorage(
  delay = 2000,
  maxWait = 10000,
): StateStorage {
  const pending = new Map<string, PendingWrite>();

  function cancel(name: string) {
    const entry = pending.get(name);
    if (!entry) return;
    clearTimeout(entry.timer);
    clearTimeout(entry.deadline);
    pending.delete(name);
    if (!pending.size) {
      window.removeEventListener("pagehide", flushAll);
      document.removeEventListener("visibilitychange", onVisibility);
    }
    return entry;
  }

  function flush(name: string) {
    const entry = cancel(name);
    if (!entry) return;
    try {
      localStorage.setItem(name, entry.value);
    } catch (error) {
      logger.warn("Could not save simulation progress", error);
    }
  }

  function flushAll() {
    pending.forEach((_, name) => flush(name));
  }
  function onVisibility() {
    if (document.hidden) flushAll();
  }

  return {
    getItem: (name) => localStorage.getItem(name),
    setItem(name, value) {
      const old = pending.get(name);
      if (old) clearTimeout(old.timer);
      if (!pending.size) {
        window.addEventListener("pagehide", flushAll);
        document.addEventListener("visibilitychange", onVisibility);
      }
      pending.set(name, {
        value,
        timer: setTimeout(() => flush(name), delay),
        deadline: old?.deadline ?? setTimeout(() => flush(name), maxWait),
      });
    },
    removeItem(name) {
      cancel(name);
      localStorage.removeItem(name);
    },
  };
}
