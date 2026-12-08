// "Session search options", in chrome.storage.local under the darshan_kgraph_past_ prefix.
import { PAST_DEFAULT_THRESHOLD } from "./core/past-search.ts";

export const PAST_ENABLED_KEY = "darshan_kgraph_past_enabled";
export const PAST_THRESHOLD_KEY = "darshan_kgraph_past_threshold";

export interface PastSettings {
  /** Search archived (deleted) sessions too. Live sessions are always searched. Off by default. */
  enabled: boolean;
  /** Jaccard threshold, 0 to 1. */
  threshold: number;
}

export function clampThreshold(x: unknown): number {
  const n = typeof x === "number" ? x : Number(x);
  if (!Number.isFinite(n)) return PAST_DEFAULT_THRESHOLD;
  return Math.min(1, Math.max(0, Math.round(n * 100) / 100));
}

export async function loadPastSettings(area: Pick<chrome.storage.StorageArea, "get"> = chrome.storage.local): Promise<PastSettings> {
  const v = await area.get([PAST_ENABLED_KEY, PAST_THRESHOLD_KEY]);
  return { enabled: v[PAST_ENABLED_KEY] === true, threshold: v[PAST_THRESHOLD_KEY] === undefined ? PAST_DEFAULT_THRESHOLD : clampThreshold(v[PAST_THRESHOLD_KEY]) };
}

export async function savePastSettings(s: PastSettings, area: Pick<chrome.storage.StorageArea, "set"> = chrome.storage.local): Promise<void> {
  await area.set({ [PAST_ENABLED_KEY]: s.enabled === true, [PAST_THRESHOLD_KEY]: clampThreshold(s.threshold) });
}
