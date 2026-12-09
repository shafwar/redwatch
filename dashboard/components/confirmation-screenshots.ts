import { useSyncExternalStore } from "react";

const change = "redwatch:confirmation-screenshot";
const seen = new Set<string>();

function hasScreenshot(key: string) {
  if (seen.has(key)) return true;
  try {
    return window.sessionStorage.getItem(change + ":" + key) === "1";
  } catch {
    return false;
  }
}

function subscribe(listener: () => void) {
  window.addEventListener(change, listener);
  return () => window.removeEventListener(change, listener);
}

export function recordScreenshot(key: string) {
  if (hasScreenshot(key)) return;
  seen.add(key);
  try {
    window.sessionStorage.setItem(change + ":" + key, "1");
  } catch {
    // The in-memory record still covers loops and scene switches.
  }
  window.dispatchEvent(new Event(change));
}

export function useRecordedScreenshot(key: string | undefined) {
  return useSyncExternalStore(subscribe, () => Boolean(key && hasScreenshot(key)), () => false);
}
