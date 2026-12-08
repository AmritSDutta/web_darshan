// Types owned by the core. It imports nothing from the chat, provider or sidebar code.

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface TypedQuestion {
  prompt: string;
  options?: string[];
}

export interface TypedAnswer {
  answer: string;
  confidence?: number;
}

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

export interface SessionMessage {
  sender: "user" | "assistant";
  text: string;
}

/** What a step reads. Only `messages` is filled by this extension; the rest stay empty. */
export interface SessionSources {
  sessionId: string;
  /** Root address of the page the chat happened on; "" or absent when it had none. */
  rootAddress?: string;
  messages: SessionMessage[];
  canvasLabels?: string[];
  referenceUrls?: string[];
  imageTexts?: string[];
}

export const RELATION_TYPES = ["REQUIRES", "USES", "IS_A", "PART_OF", "CAUSES", "CONTRASTS_WITH", "RELATED_TO"] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export type Origin = "session" | "general";
export const TOPIC_STATUSES = ["covered", "missed_prior", "cover_next", "unknown_unknown"] as const;
export type TopicStatus = (typeof TOPIC_STATUSES)[number];

export interface Topic {
  /** Deterministic: the folded label, so the same topic gets the same id on every rebuild. */
  id: string;
  label: string;
  definition: string;
  origin: Origin;
  /** Set by the learning path step. */
  status?: TopicStatus;
  /** True when the learning path step added this topic to the ontology. */
  onPath?: boolean;
  /** For an "unknown_unknown" topic: one sentence on why a learner in this conversation would not notice it. */
  why?: string;
  /** Up to three general-knowledge details written by Annotate in earlier 3.0.0 builds. Still accepted; no longer produced or shown. */
  details?: string[];
}

export interface Relation {
  /** `${from}|${type}|${to}` */
  id: string;
  from: string;
  to: string;
  type: RelationType;
  origin: Origin;
  /** A sentence from the conversation (session) or the model (general) that supports it. */
  evidence: string;
}

export interface PathStep {
  /** Prerequisite topic id. */
  from: string;
  /** Dependent topic id. */
  to: string;
}

export interface OntologyRecord {
  version: 1;
  sessionId: string;
  /** Root address of the session's page (same value as in its profile). Absent when the page had none. */
  rootAddress?: string;
  /** Topic id of the main topic of the session. */
  mainTopic?: string;
  topics: Topic[];
  relations: Relation[];
  /** Written by the learning path step. */
  path?: { steps: PathStep[]; generatedAt: number; readsChat: boolean };
  createdAt: number;
  updatedAt: number;
}

export interface StudyQuestion {
  topicId: string;
  question: string;
  /** A short pointer to the answer, for self-checking. */
  answerHint?: string;
}

export interface ReadingLink {
  topicId: string;
  title: string;
  url: string;
}

/** Study questions of one session, saved under darshan_kgraph_study:<sessionId>. */
export interface StudySet {
  version: 1;
  sessionId: string;
  generatedAt: number;
  questions: StudyQuestion[];
  links: ReadingLink[];
}
