"use client";

import { useCallback, useSyncExternalStore } from "react";

const EVENT = "dealkhoj:local-storage";

function read(key: string, fallback: boolean): boolean {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}

/**
 * A boolean persisted in localStorage and shared by every component using the
 * same key (and across tabs). Server render and hydration use `fallback`.
 */
export function useLocalStorageFlag(key: string, fallback = false) {
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener("storage", onChange);
    window.addEventListener(EVENT, onChange);
    return () => {
      window.removeEventListener("storage", onChange);
      window.removeEventListener(EVENT, onChange);
    };
  }, []);

  const value = useSyncExternalStore(
    subscribe,
    () => read(key, fallback),
    () => fallback,
  );

  const setValue = useCallback(
    (next: boolean | ((current: boolean) => boolean)) => {
      const resolved = typeof next === "function" ? next(read(key, fallback)) : next;
      try {
        window.localStorage.setItem(key, resolved ? "1" : "0");
      } catch {
        // Storage unavailable (private mode); state simply won't persist.
      }
      window.dispatchEvent(new Event(EVENT));
    },
    [key, fallback],
  );

  return [value, setValue] as const;
}
