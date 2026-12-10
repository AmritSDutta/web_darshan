// Help tab topics: short, plain directions for everyday use. The full guide is UserManual.md in the repository.
// Plain data only; help-section.ts renders it with textContent.

export interface HelpTopic {
  id: string;
  title: string;
  /** Numbered steps, one short sentence each. */
  steps: string[];
  tip?: string;
  /** Extra words people may search for (not shown). */
  words?: string;
}

export const USER_MANUAL_URL = "https://github.com/AmritSDutta/webmcp_darshan/blob/main/UserManual.md";

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: "start",
    title: "Getting started",
    steps: [
      "Click the Web Darshan icon in the Chrome toolbar to open the side panel next to the page.",
      "Click the gear (⚙) in the side panel to open this page, then open the Settings tab.",
      "Pick an AI provider on the Language model tab and paste its API key.",
      "Click ⚡ Test Connection. A green result means the key works, and it opens Save. Click Save.",
      "Go back to the side panel, type a question about the page, and press Enter.",
    ],
    tip: "Pin the icon (puzzle piece in the toolbar, then the pin) so it is always one click away.",
    words: "begin first time setup install open side panel toolbar icon",
  },
  {
    id: "key",
    title: "Add or change your AI key",
    steps: [
      "Open Settings, then the Language model tab.",
      "Choose the Active provider: Gemini, OpenAI or an OpenAI-compatible service.",
      "Paste the API key from your provider's website. The eye button (👁) shows or hides it.",
      "Click ⚡ Test Connection, then Save. Save opens only after a successful test.",
    ],
    tip: "Keys are stored encrypted on this device and sent only to the provider you picked. A red ✕ next to a provider means it still needs a key.",
    words: "api key gemini openai provider model password token credential badge",
  },
  {
    id: "chat",
    title: "Ask about the page you are on",
    steps: [
      "Open the side panel on the page.",
      "Type your request in the box at the bottom. Enter sends; Shift+Enter starts a new line.",
      "The answer appears as a card. Small cards in between show which tools the assistant used.",
      "Click Clear to start a fresh conversation.",
    ],
    tip: "Token counts under an answer show how much text went to the AI (↑) and came back (↓).",
    words: "chat question prompt send message conversation answer reply clear tokens",
  },
  {
    id: "approve",
    title: "Approve or refuse a change to the page",
    steps: [
      "When the assistant wants to run a tool that can change the page, the side panel asks you first.",
      "Read the tool name and what it will send.",
      "Click Allow once, Always allow from this origin (until you switch tabs), or Deny.",
    ],
    tip: "Tools that only read the page run without asking. You can turn the question off in Settings, but keeping it on is safer.",
    words: "allow deny permission approval confirm prompt tool change safe",
  },
  {
    id: "tools",
    title: "Run a page tool yourself",
    steps: [
      "Open the tools section at the top of the side panel. It lists the tools this page offers.",
      "Pick a tool, edit the Input Arguments if needed, and click Execute Tool.",
      "The result appears below the button.",
    ],
    tip: "No tools listed? The page may not offer any. Refresh the page and reopen the side panel.",
    words: "webmcp tool execute manual run arguments json list",
  },
  {
    id: "pause",
    title: "Pause on a sensitive site",
    steps: [
      "Click ⏸ in the side panel header. The extension stops reading or acting on this tab.",
      "Click ▶ to resume.",
    ],
    tip: "Do not use the extension on banking, payment or other financial sites, or on sensitive government sites. Pause, or close the side panel there.",
    words: "pause resume stop privacy bank sensitive government safe",
  },
  {
    id: "highlight",
    title: "Highlight related text on the page",
    steps: [
      "Type a few words in the side panel box.",
      "Click Highlight. Matching passages on the visible part of the page are marked.",
      "To let the AI pick the passages instead, choose \"With the AI model\" in Settings, Additional Settings.",
    ],
    tip: "\"Without AI\" is the default. It works on this device and sends nothing.",
    words: "highlight mark find passage visible text",
  },
  {
    id: "web",
    title: "Let the assistant search the web",
    steps: [
      "Open Settings, then the Web search tab.",
      "Tick Enable web search tools and choose a provider (Tavily works without a key).",
      "Click Save. The assistant asks you before it opens a web address outside the page.",
    ],
    words: "web search internet tavily firecrawl tinyfish online",
  },
  {
    id: "decision",
    title: "Add a decision model (optional)",
    steps: [
      "Open Settings, then the Decision model tab, and choose a provider.",
      "Click Save. It gives short yes/no or pick-one answers, and checks the \"unknown unknown\" topics of a learning path.",
    ],
    words: "decision jev typesafe yes no choice",
  },
  {
    id: "sessions",
    title: "Turn a conversation into a study map",
    steps: [
      "Chat in the side panel as usual. Each conversation is saved on this device as a session.",
      "Open the Sessions tab and click a session (click it again to deselect it). Sessions of the site you are on are listed first.",
      "Click Update. The AI lists the topics and how they connect (the ontology), then a learning path.",
      "Keep this page open while it runs. Use Cancel to stop and Retry if something fails.",
    ],
    tip: "A session needs a bit of conversation first (about a few paragraphs). Tick \"Learning path also reads the chat\" for a path based on the whole chat.",
    words: "session update ontology learning path saved conversation map run cancel retry",
  },
  {
    id: "graph",
    title: "Read the graph",
    steps: [
      "After Update, open the Graph tab.",
      "Switch between Ontology (all topics) and Learning path (what to study, in order).",
      "Click a topic to see its Details, which ends with its Importance (a bigger topic is more important). Topics lists them all, and Glossary gives short definitions.",
      "Use − / + to zoom, Expand for a bigger view, and Filters to hide kinds of topics.",
      "To look at another session that already has a graph, type in the Switch session box next to the name and pick one.",
    ],
    tip: "On the learning path, numbers show a suggested order: 1 is where to start. Colours mean Covered, Missed prior (learn first), Cover next, and Unknown unknown (?), a blind spot worth checking.",
    words: "graph importance size switch session picker zoom expand filter details topics glossary legend colours numbers order unknown covered missed prior cover next",
  },
  {
    id: "questions",
    title: "Get study questions",
    steps: [
      "On the Graph tab, click Suggest questions. The topics that matter most in the graph are chosen for you (up to 8).",
      "Read them in the Questions panel, most important topics first. With web search set up, reading links are added.",
    ],
    words: "study questions quiz learn suggest reading links",
  },
  {
    id: "rename",
    title: "Rename a session",
    steps: [
      "On the Sessions tab, select a session.",
      "Type a new name of up to 15 characters in the box at the top right of its panel and press the pencil button (or Enter).",
    ],
    tip: "The name is kept when you chat more in that session.",
    words: "rename name title session",
  },
  {
    id: "gist",
    title: "Keep a short gist of a session",
    steps: [
      "On the Sessions tab, select a session and press Gist. The first time, confirm that the conversation may be sent to your AI service.",
      "Use the download arrow to save the gist as a Markdown file, or the clipboard button to copy it.",
    ],
    tip: "A gist is written once and kept with the session. The download and clipboard buttons stay greyed out until it exists.",
    words: "gist summary short download copy clipboard markdown session",
  },
  {
    id: "session-view",
    title: "See how your sessions relate",
    steps: [
      "Open the Session view tab. Each circle is a session, and lines join sessions about similar things.",
      "Move the Link threshold slider to show fewer or more lines.",
      "Sessions about similar things share a colour and a letter. Click Re-evaluate clusters to group them again from scratch.",
      "Click a session, then Open session, to look at it. ← All sessions goes back.",
    ],
    tip: "Solid circles are saved sessions, dashed ones are archived. Groups are also updated after each Update.",
    words: "session view similar related circles threshold cluster group colour re-evaluate",
  },
  {
    id: "archive",
    title: "Deleted sessions and the archive",
    steps: [
      "Deleting a session keeps its study map in the Archive tab on this device.",
      "Use Download to save the whole archive as a file, and Choose file… to bring one back.",
      "Delete archive removes it for good.",
    ],
    tip: "\"Clear saved conversations\" also removes archived sessions older than the days set in Settings, Additional Settings.",
    words: "archive deleted restore backup download keep days",
  },
  {
    id: "memory",
    title: "See or delete what is stored",
    steps: [
      "Open the Memory tab to see how much the extension stores on this device.",
      "To erase everything, tick \"I understand…\" and click Delete all conversations and memory.",
      "Tick the archive option too if the archive should go as well.",
    ],
    tip: "Your API keys and settings are kept. To only stop saving chats, untick \"Save conversations on this device\" in Settings.",
    words: "memory delete erase clear storage privacy space size reset",
  },
  {
    id: "look",
    title: "Change the look and the writing style",
    steps: [
      "Pick a theme from the list at the top right of the side panel. This page follows it.",
      "In Settings, Additional Settings, choose a Persona: Technologist, General or Student. Answers are written for that reader.",
    ],
    words: "theme colour dark light appearance persona style student",
  },
  {
    id: "privacy",
    title: "What leaves your computer",
    steps: [
      "Your questions, the chat and what the assistant reads from the page go to the AI provider you chose.",
      "Web search words go to the search provider, if you turned it on.",
      "Saved sessions, study maps, the archive and your keys stay on this device.",
    ],
    tip: "The Privacy Policy link at the bottom of this page has the full details.",
    words: "privacy data sent share secure encrypted local",
  },
  {
    id: "trouble",
    title: "Something is not working",
    steps: [
      "No tools listed: refresh the page, then reopen the side panel.",
      "Red ✕ next to a provider: add its key in Settings, click ⚡ Test Connection, then Save.",
      "Save is greyed out: click ⚡ Test Connection first. Any change closes Save again until the next test.",
      "\"The tool list belongs to another tab\": you switched tabs while it worked. Send the request again.",
      "The Graph tab is greyed out: pick a session on the Sessions tab first.",
      "A banner says the scripts were not rebuilt: whoever installed the extension needs to rebuild and reload it.",
    ],
    words: "problem error broken fix not working help issue greyed disabled banner",
  },
];

/** Lower case without accents, for matching. */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** The words of a query, folded; empty for a blank query. */
export function queryWords(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/** Ids of the topics that contain every word of the query (all topics for a blank query). */
export function searchHelp(topics: HelpTopic[], query: string): string[] {
  const words = queryWords(query);
  return topics
    .filter((t) => {
      const hay = fold([t.title, ...t.steps, t.tip ?? "", t.words ?? ""].join(" "));
      return words.every((w) => hay.includes(w));
    })
    .map((t) => t.id);
}

/** Splits text into parts, marking the parts that match one of the (folded) words. */
export function markParts(text: string, words: string[]): { text: string; hit: boolean }[] {
  if (!words.length) return [{ text, hit: false }];
  const folded = fold(text);
  // Folding drops combining accents, which can shorten the text; then positions no longer line up, so the
  // text is shown unmarked rather than marked in the wrong place.
  if (folded.length !== text.length) return [{ text, hit: false }];
  const hits: boolean[] = new Array(text.length).fill(false);
  for (const w of words) {
    for (let i = folded.indexOf(w); i !== -1; i = folded.indexOf(w, i + 1)) hits.fill(true, i, i + w.length);
  }
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === hits[i]) last.text += text[i];
    else parts.push({ text: text[i], hit: hits[i] });
  }
  return parts;
}
