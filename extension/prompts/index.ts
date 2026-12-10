// Every prompt the extension sends, except the decision model's (extension/decision/), one file per prompt.
// A prompt starts with {persona} and carries the month-resolution date ("Let's deliberate as of {current_month},
// {current_year}."). At use, renderPrompt replaces {persona} with the chosen persona's lines and the date
// placeholders with the current month and year. Files in fragments/ are pieces of a prompt (the Session Ontology
// Context block goes inside the chat system prompt; the tool date goes at the end of each tool's text), so they
// have no persona line of their own.
import { fillDate } from "../date-suffix.ts";
import chatSystem from "./chat-system.md";
import suggestQuery from "./suggest-query.md";
import connectionPing from "./connection-ping.md";
import ontology from "./ontology.md";
import learningPath from "./learning-path.md";
import questions from "./questions.md";
import gist from "./gist.md";
import ontologyContext from "./fragments/ontology-context.md";
import toolDate from "./fragments/tool-date.md";
import technologist from "./personas/technologist.md";
import general from "./personas/general.md";
import student from "./personas/student.md";

export const PERSONAS = [
  { id: "technologist", label: "Technologist" },
  { id: "general", label: "General" },
  { id: "student", label: "Student" },
] as const;
export type Persona = (typeof PERSONAS)[number]["id"];
export const DEFAULT_PERSONA: Persona = "technologist";

const PERSONA_LINES: Record<Persona, string> = { technologist, general, student };

/** The prompt templates, as read from the files. */
export const PROMPT_TEMPLATES = { chatSystem, suggestQuery, connectionPing, ontology, learningPath, questions, gist } as const;
export type PromptName = keyof typeof PROMPT_TEMPLATES;
export const PROMPT_PARTS = { ontologyContext, toolDate } as const;

export function asPersona(x: unknown): Persona {
  return PERSONAS.some((p) => p.id === x) ? (x as Persona) : DEFAULT_PERSONA;
}

export function personaLines(persona: unknown): string {
  return PERSONA_LINES[asPersona(persona)].trim();
}

export interface RenderOptions {
  persona?: unknown;
  date?: Date | string | number;
  /** Other {name} placeholders of a template (for example {tools}). */
  values?: Record<string, string>;
}

/** Fills a template: the persona lines, the month and year, then any other values. */
export function renderTemplate(template: string, { persona, date, values = {} }: RenderOptions = {}): string {
  let text = template.replaceAll("{persona}", personaLines(persona));
  for (const [k, v] of Object.entries(values)) text = text.replaceAll(`{${k}}`, v);
  return fillDate(text, date).trim();
}

export function renderPrompt(name: PromptName, options: RenderOptions = {}): string {
  return renderTemplate(PROMPT_TEMPLATES[name], options);
}

/** The date line put at the end of each tool's text, at month resolution. No persona. */
export function toolDateLine(date?: Date | string | number): string {
  return fillDate(PROMPT_PARTS.toolDate, date).trim();
}

/** The prompts of the ontology, learning path and questions steps, ready to send. */
export function kgraphPrompts(persona: unknown, date?: Date | string | number) {
  return {
    ontology: renderPrompt("ontology", { persona, date }),
    learningPath: renderPrompt("learningPath", { persona, date }),
    questions: renderPrompt("questions", { persona, date }),
  };
}
