"use client";

import * as React from "react";

const storagePrefix = "ui:";

export function clearStickyState() {
  try {
    const storage = window.sessionStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith(storagePrefix)) storage.removeItem(key);
    }
  } catch {
    // Storage may be blocked.
  }
}

/**
 * Keeps a piece of UI state (filters, tabs, date ranges) across refreshes and
 * navigation. Auth clears these values when a user signs in or out.
 */
export function useStickyState<T>(
  key: string,
  initial: T
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = React.useState<T>(initial);
  const [loadedKey, setLoadedKey] = React.useState<string | null>(null);
  const initialValue = React.useRef(initial);
  const storageKey = `${storagePrefix}${key}`;

  React.useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(storageKey);
      setValue(stored === null ? initialValue.current : JSON.parse(stored) as T);
    } catch {
      setValue(initialValue.current);
    }
    setLoadedKey(storageKey);
  }, [storageKey]);

  React.useEffect(() => {
    if (loadedKey !== storageKey) return;
    try {
      if (Object.is(value, initialValue.current)) window.sessionStorage.removeItem(storageKey);
      else window.sessionStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Ignore quota or privacy-mode failures.
    }
  }, [loadedKey, storageKey, value]);

  return [value, setValue];
}
