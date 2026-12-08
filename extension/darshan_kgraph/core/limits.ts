// Fixed limits of the darshan_kgraph core. Documented in docs/kgraph.mdx.
export const MAX_TOPICS = 30;
export const MAX_RELATIONS = 150;
/** Characters of conversation sent to the model. The newest part is kept. */
export const ONTOLOGY_CHAR_BUDGET = 24_000;
/** A session with less text than this is "short": no model call is made. */
export const MIN_SESSION_CHARS = 200;
export const MAX_LABEL_CHARS = 80;
export const MAX_DEFINITION_CHARS = 400;
export const MAX_EVIDENCE_CHARS = 300;
/** Steps in the learning path block. */
export const MAX_PATH_STEPS = 150;
