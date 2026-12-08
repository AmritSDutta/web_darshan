// The darshan_kgraph prompts live with every other prompt in extension/prompts/.
// PROMPTS renders them with the default persona and today's month; runs use kgraphPrompts(persona) instead.
import { DEFAULT_PERSONA, kgraphPrompts } from "../prompts/index.ts";

export { kgraphPrompts };
export const PROMPTS = kgraphPrompts(DEFAULT_PERSONA);
