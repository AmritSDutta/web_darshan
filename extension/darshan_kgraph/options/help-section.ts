// The Help tab: searchable, short directions. Text is set with textContent only.
import { HELP_TOPICS, USER_MANUAL_URL, markParts, queryWords, searchHelp, type HelpTopic } from "./help-content.ts";

function must<T extends HTMLElement>(doc: Document, id: string): T {
  const node = doc.getElementById(id);
  if (!node) throw new Error(`Missing #${id} in options.html`);
  return node as T;
}

export function initHelpSection(doc: Document, topics: HelpTopic[] = HELP_TOPICS): { search(query: string): void } {
  const form = must<HTMLFormElement>(doc, "helpSearchForm");
  const input = must<HTMLInputElement>(doc, "helpSearch");
  const clear = must<HTMLButtonElement>(doc, "helpClearBtn");
  const status = must(doc, "helpStatus");
  const list = must(doc, "helpTopics");
  const manual = must<HTMLAnchorElement>(doc, "helpManualLink");
  manual.href = USER_MANUAL_URL;

  /** Appends text to a node, with the matched words inside <mark>. */
  function marked(node: HTMLElement, text: string, words: string[]): HTMLElement {
    for (const part of markParts(text, words)) {
      if (part.hit) {
        const m = doc.createElement("mark");
        m.textContent = part.text;
        node.append(m);
      } else {
        node.append(doc.createTextNode(part.text));
      }
    }
    return node;
  }

  function render(query: string) {
    const words = queryWords(query);
    const shown = new Set(searchHelp(topics, query));
    list.replaceChildren(
      ...topics
        .filter((t) => shown.has(t.id))
        .map((t) => {
          const box = doc.createElement("details");
          box.className = "help-topic";
          box.dataset.helpId = t.id;
          if (words.length) box.open = true;
          box.append(marked(doc.createElement("summary"), t.title, words));
          const ol = doc.createElement("ol");
          for (const step of t.steps) ol.append(marked(doc.createElement("li"), step, words));
          box.append(ol);
          if (t.tip) {
            const tip = marked(doc.createElement("p"), t.tip, words);
            tip.className = "field-hint help-tip";
            box.append(tip);
          }
          return box;
        }),
    );
    if (!words.length) status.textContent = "";
    else if (!shown.size) status.textContent = `No help topic matches "${query.trim()}". Try fewer or other words, such as "key", "pause" or "graph".`;
    else status.textContent = `${shown.size === 1 ? "1 topic matches" : `${shown.size} topics match`} "${query.trim()}".`;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    render(input.value);
  });
  input.addEventListener("input", () => render(input.value));
  clear.addEventListener("click", () => {
    input.value = "";
    render("");
    input.focus();
  });
  render("");
  return { search: (q: string) => ((input.value = q), render(q)) };
}
