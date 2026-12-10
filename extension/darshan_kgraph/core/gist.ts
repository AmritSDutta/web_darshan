// The gist of one saved session: about 100 words from the model, kept with the session. No chrome, DOM or provider imports.
import { KgraphStepError } from "./errors.ts";
import { buildTranscript } from "./ontology.ts";
import { sameSession } from "./root.ts";
import type { KgraphRuntime } from "./runtime.ts";
import type { SessionSources } from "./types.ts";

/** What the prompt asks for, and the most the code lets through. */
export const GIST_WORDS = 100;
export const GIST_MAX_WORDS = 120;

export interface SessionGist {
  version: 1;
  sessionId: string;
  rootAddress?: string;
  text: string;
  /** Turns the session had when the gist was written. */
  turnCount: number;
  createdAt: number;
}

/** The first `max` words, whitespace folded to single spaces. A cut gist ends with an ellipsis. */
export function capWords(text: string, max = GIST_MAX_WORDS): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= max ? words.join(" ") : `${words.slice(0, max).join(" ").replace(/[.,;:!?]+$/, "")}…`;
}

/** Plain text out of whatever the model returned: no code fence, no heading marks, no wrapping quotes. */
export function cleanGist(raw: string): string {
  let text = raw.trim().replace(/^```[a-z]*\s*|\s*```$/gi, "").replace(/^#{1,6}\s+/gm, "").trim();
  if (/^(["“'])[\s\S]*(["”'])$/.test(text)) text = text.slice(1, -1).trim();
  return capWords(text);
}

export function validateGist(value: unknown, sessionId: string): SessionGist | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || v.sessionId !== sessionId || typeof v.text !== "string" || !v.text.trim()) return null;
  if (typeof v.turnCount !== "number" || typeof v.createdAt !== "number") return null;
  if (v.rootAddress !== undefined && typeof v.rootAddress !== "string") return null;
  return { version: 1, sessionId, ...(v.rootAddress ? { rootAddress: v.rootAddress } : {}), text: capWords(v.text), turnCount: v.turnCount, createdAt: v.createdAt };
}

export interface GistStepInput {
  sources: SessionSources;
  turnCount: number;
  runtime: KgraphRuntime;
  /** The rendered gist prompt (extension/prompts/gist.md). */
  prompt: string;
  signal: AbortSignal;
}

/** One model call. Throws KgraphStepError when there is nothing to summarize or the model returns nothing. */
export async function runGistStep({ sources, turnCount, runtime, prompt, signal }: GistStepInput): Promise<{ gist: SessionGist; truncated: boolean }> {
  const transcript = buildTranscript(sources);
  if (transcript.chars === 0) throw new KgraphStepError("This session has no text to summarize.");
  signal.throwIfAborted();
  const result = await runtime.generate({ system: prompt, prompt: `Conversation:\n<<<\n${transcript.text}\n>>>`, signal });
  signal.throwIfAborted();
  const text = cleanGist(result.text);
  if (!text) throw new KgraphStepError("The language model returned no gist.");
  const gist: SessionGist = { version: 1, sessionId: sources.sessionId, ...(sources.rootAddress ? { rootAddress: sources.rootAddress } : {}), text, turnCount, createdAt: runtime.now() };
  return { gist, truncated: transcript.truncated };
}

/** True when a stored gist belongs to this session (same id and same root address). */
export const gistBelongs = (gist: SessionGist, session: { sessionId: string; rootAddress?: string }) => sameSession(gist, session);

export function gistFileName(sessionId: string): string {
  return `darshan_gist_${sessionId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "session"}.md`;
}

/** The Markdown file: the title, the page it was about, the date, then the gist. Text from the conversation is not interpreted. */
export function gistMarkdown(gist: SessionGist, title: string): string {
  const heading = title.replace(/\s+/g, " ").trim() || "Session";
  const lines = [`# Gist: ${heading}`, ""];
  if (gist.rootAddress) lines.push(`Page: ${gist.rootAddress}`);
  lines.push(`Written: ${new Date(gist.createdAt).toISOString().slice(0, 10)}`, "", gist.text, "");
  return lines.join("\n");
}
