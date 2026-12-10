import type { Origin, RelationType, TopicStatus } from "../core/types.ts";

export type ViewKind = "ontology" | "path";

export interface GNode {
  id: string;
  label: string;
  definition: string;
  origin: Origin;
  status?: TopicStatus;
  onPath?: boolean;
  /** cProbeScore of the topic (0 to 1), computed on the whole saved record. Sets the node size. */
  importance?: number;
  /** Learning path view: 1..N position from the suggested start. */
  step?: number;
}

export type EdgeType = RelationType | "LEADS_TO";

export interface GEdge {
  id: string;
  from: string;
  to: string;
  type: EdgeType;
  /** "path" for "leads to" steps. */
  origin: Origin | "path";
  evidence: string;
}

export interface GraphModel {
  nodes: GNode[];
  /** Learning path view: the number of numbered steps (N). */
  stepCount?: number;
  edges: GEdge[];
  mainTopic?: string;
}

export interface Filters {
  origins: Origin[];
  relationTypes: RelationType[];
  /** "none" matches topics without a status. */
  statuses: (TopicStatus | "none")[];
}

export interface Point {
  x: number;
  y: number;
}
export type Positions = Map<string, Point>;

export interface Scene {
  model: GraphModel;
  positions: Positions;
  view: ViewKind;
  /** Topic shown in Details. */
  selectedId: string | null;
  /** Topic whose relations are highlighted (Enter). */
  anchorId: string | null;
  /** Topic that has keyboard focus (roving tab stop). */
  cursorId: string | null;
  features: Record<string, boolean>;
  zoom: number;
  /** Move DOM focus to the cursor topic after drawing (set after a key press). */
  restoreFocus: boolean;
}

export interface RenderHandlers {
  onSelect(id: string): void;
  onAnchor(id: string | null): void;
  onCursor(id: string): void;
}

export interface GraphRenderer {
  render(scene: Scene): void;
  destroy(): void;
}
