// Prompt texts as strings. esbuild bundles the Markdown files (see scripts/build.mjs).
// Node tests do not import this file; they pass fixture prompts to the steps.
import ontology from "./prompts/ontology.md";
import learningPath from "./prompts/learning-path.md";
import annotate from "./prompts/annotate.md";
import questions from "./prompts/questions.md";

export const PROMPTS = { ontology, learningPath, annotate, questions } as const;
