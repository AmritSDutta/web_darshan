import type { TopicStatus } from "../core/types.ts";
import type { EdgeType } from "./types.ts";

export const STATUS_INFO: Record<TopicStatus, { label: string; badge: string }> = {
  covered: { label: "Covered", badge: "C" },
  missed_prior: { label: "Missed prior", badge: "M" },
  cover_next: { label: "Cover next", badge: "N" },
  unknown_unknown: { label: "Unknown unknown", badge: "?" },
};

export type MarkerKind = "arrow" | "triangle" | "diamond" | "none";

/** Relation types differ by line pattern, width and end marker, not only by colour. */
export const EDGE_STYLES: Record<EdgeType, { label: string; dash: string; width: number; marker: MarkerKind }> = {
  REQUIRES: { label: "requires", dash: "", width: 2.6, marker: "arrow" },
  USES: { label: "uses", dash: "7 4", width: 2, marker: "arrow" },
  IS_A: { label: "is a", dash: "", width: 1.8, marker: "triangle" },
  PART_OF: { label: "part of", dash: "1 5", width: 2.6, marker: "diamond" },
  CAUSES: { label: "causes", dash: "11 3 2 3", width: 2.2, marker: "arrow" },
  CONTRASTS_WITH: { label: "contrasts with", dash: "16 6", width: 2, marker: "none" },
  RELATED_TO: { label: "related to", dash: "", width: 1.1, marker: "none" },
  LEADS_TO: { label: "leads to", dash: "", width: 3.6, marker: "arrow" },
};

export const NODE_RADIUS = 18;
/** A topic's radius grows with its importance (cProbeScore, 0 to 1): 15 to 21, and 18 at 0.5. A topic without a score keeps 18. */
export function topicRadius(importance: number | undefined): number {
  return importance === undefined || !Number.isFinite(importance) ? NODE_RADIUS : 15 + 6 * Math.min(1, Math.max(0, importance));
}
