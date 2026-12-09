// Fixed limits of the darshan_kgraph core. Documented in docs/kgraph.mdx.
export const MAX_TOPICS = 30;
export const MAX_RELATIONS = 150;
/** Characters of conversation sent to the model. The newest part is kept. */
export const ONTOLOGY_CHAR_BUDGET = 24_000;
/** A session with less text than this is "short": no model call is made. */
export const MIN_SESSION_CHARS = 750;
export const MAX_LABEL_CHARS = 80;
export const MAX_DEFINITION_CHARS = 400;
export const MAX_EVIDENCE_CHARS = 300;
/** Steps in the learning path block. */
export const MAX_PATH_STEPS = 150;
/** Topic details (written by Annotate in earlier 3.0.0 builds; still accepted when a record carries them). */
export const MAX_DETAILS_PER_TOPIC = 3;
export const MAX_DETAIL_CHARS = 240;
/** Suggest questions: topics per call, questions per topic, characters, links per topic. */
export const MAX_QUESTION_TOPICS = 8;
/** Suggest questions picks the top share of topics by probe score (rounded up), at most MAX_QUESTION_TOPICS. */
export const QUESTION_TOPIC_SHARE = 0.8;
export const MAX_QUESTIONS_PER_TOPIC = 3;
export const MAX_QUESTION_CHARS = 300;
export const MAX_HINT_CHARS = 300;
export const MAX_LINKS_PER_TOPIC = 2;
/** Unknown unknowns: at most this many new ones per learning path run, and the length of their "why" note. */
export const MAX_UNKNOWN_UNKNOWNS = 6;
export const MAX_WHY_CHARS = 240;
/** Decision model cohesion gate: a candidate stays only when it scores at least this on COHESION_TIERS (1 to 5). */
export const COHESION_MIN_SCORE = 4;
