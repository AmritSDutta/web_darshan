// Renders assistant Markdown replies into DOM elements via markdown-it's token stream.
// Never uses innerHTML; every text value is inserted via textContent / node creation.

import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });

export const MAX_DEPTH = 50;

const ALLOWED_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "ul", "ol", "li", "blockquote",
  "table", "thead", "tbody", "tr", "th", "td",
  "strong", "em", "s",
]);

const SAFE_LINK = /^(?:https?:|mailto:)/i;

export function isSafeLink(href: unknown): href is string {
  return typeof href === "string" && SAFE_LINK.test(href.trim());
}

interface MarkdownToken {
  type: string;
  tag: string;
  nesting: number;
  hidden?: boolean;
  content: string;
  children?: MarkdownToken[] | null;
  attrGet(name: string): string | null;
}

function el(doc: Document, tag: string, className = "", text?: string): HTMLElement {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderMarkdown(doc: Document, text: unknown): HTMLElement {
  const tokens = md.parse(String(text ?? ""), {});
  const root = el(doc, "div", "md-body");
  const stack: Array<{ node: HTMLElement }> = [{ node: root }];
  const top = () => stack[stack.length - 1]!.node;

  function open(node: HTMLElement) {
    if (stack.length > MAX_DEPTH) throw new Error("Markdown is nested too deeply.");
    top().append(node);
    stack.push({ node });
  }

  function passthrough() {
    if (stack.length > MAX_DEPTH) throw new Error("Markdown is nested too deeply.");
    stack.push({ node: top() });
  }

  function close() {
    if (stack.length <= 1) throw new Error("Unbalanced Markdown tokens.");
    stack.pop();
  }

  function openTag(token: MarkdownToken) {
    const tag = token.tag;
    if (token.type === "paragraph_open" && token.hidden) return passthrough();
    if (token.type === "link_open") {
      const href = token.attrGet("href");
      if (!isSafeLink(href)) return passthrough();
      const link = el(doc, "a");
      link.setAttribute("href", href.trim());
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
      return open(link);
    }
    if (!ALLOWED_TAGS.has(tag)) return passthrough();
    const node = el(doc, tag);
    if (tag === "ol") {
      const start = Number.parseInt(token.attrGet("start") ?? "", 10);
      if (Number.isFinite(start) && start !== 1) node.setAttribute("start", String(start));
    }
    return open(node);
  }

  function inline(children: MarkdownToken[] | null | undefined) {
    for (const child of children ?? []) {
      if (child.nesting === 1) openTag(child);
      else if (child.nesting === -1) close();
      else if (child.type === "text" || child.type === "html_inline") top().append(child.content);
      else if (child.type === "code_inline") top().append(el(doc, "code", "", child.content));
      else if (child.type === "softbreak") top().append("\n");
      else if (child.type === "hardbreak") top().append(el(doc, "br"));
      else if (child.type === "image") {
        top().append(el(doc, "span", "md-image", child.content || child.attrGet("src") || ""));
      } else if (child.content) top().append(child.content);
    }
  }

  for (const token of tokens) {
    if (token.type === "inline") inline(token.children);
    else if (token.type === "fence" || token.type === "code_block") {
      const pre = el(doc, "pre");
      pre.append(el(doc, "code", "", token.content));
      top().append(pre);
    } else if (token.type === "hr") top().append(el(doc, "hr"));
    else if (token.nesting === 1) openTag(token);
    else if (token.nesting === -1) close();
    else if (token.type === "html_block" && token.content) top().append(el(doc, "p", "", token.content));
  }
  if (stack.length !== 1) throw new Error("Unbalanced Markdown tokens.");
  return root;
}
