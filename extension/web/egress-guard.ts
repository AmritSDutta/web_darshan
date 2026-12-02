// Egress guard: prompts for user approval before fetching/scraping a host not on the active tab or in the user's message.

import { askWithTimeout, APPROVAL_CHOICES, APPROVAL_TIMEOUT_MS } from "../approval.ts";
import { normalizeHost } from "./url-guard.ts";
import type { WebToolArgs } from "./result.ts";

type EgressRequest = {
  kind: "egress";
  tool: { name: string };
  urls: string[];
  reason: string;
};

const GATED: Record<string, (args: WebToolArgs) => unknown[]> = {
  builtin_firecrawl_scrape: (args) => [args.url],
  builtin_tinyfish_fetch: (args) => (Array.isArray(args.urls) ? args.urls : []),
};

export function isEgressTool(toolName: string): boolean {
  return Object.hasOwn(GATED, toolName);
}

export function urlsFor(toolName: string, args: WebToolArgs): string[] | null {
  if (!isEgressTool(toolName)) return null;
  return GATED[toolName]!(args)
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .map((value) => value.trim());
}

export function hostOfUrl(value: unknown): string | null {
  let url: URL;
  try {
    url = new URL(String(value));
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = normalizeHost(url.hostname);
  return host || null;
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`)\]}]+/gi;
const DOMAIN_IN_TEXT = /(?<![\w@.-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(?![\w-])/gi;
const IPV4_IN_TEXT = /(?<![\w.])(\d{1,3}(?:\.\d{1,3}){3})(?!\w|\.\w)/g;

export function hostsInText(message: unknown): Set<string> {
  const hosts = new Set<string>();
  const text = String(message ?? "");
  const add = (candidate: string) => {
    const host = hostOfUrl(`http://${candidate}`);
    if (host) hosts.add(host);
  };
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const host = hostOfUrl(match[0].replace(/[.,;:!?]+$/, ""));
    if (host) hosts.add(host);
  }
  for (const match of text.matchAll(DOMAIN_IN_TEXT)) add(match[1]!);
  for (const match of text.matchAll(IPV4_IN_TEXT)) add(match[1]!);
  return hosts;
}

export function createEgressGuard({
  allowedHosts,
  requestApproval,
  timeoutMs = APPROVAL_TIMEOUT_MS,
}: {
  allowedHosts: Iterable<string> | (() => Iterable<string>);
  requestApproval: (request: EgressRequest) => Promise<string>;
  timeoutMs?: number;
}): { run(toolName: string, args: WebToolArgs, execute: () => Promise<unknown>): Promise<unknown> } {
  const allowed = () => {
    const list = typeof allowedHosts === "function" ? allowedHosts() : allowedHosts;
    return new Set([...(list ?? [])].map(normalizeHost).filter((host): host is string => Boolean(host)));
  };

  return {
    async run(toolName, args, execute) {
      const urls = urlsFor(toolName, args);
      if (urls === null) return execute();
      const known = allowed();
      const outside = [...new Set(urls.map(hostOfUrl).filter((host): host is string => host !== null && !known.has(host)))];
      if (!outside.length) return execute();

      const hostList = outside.join(", ");
      const reason = outside.length === 1
        ? `${hostList} is not the page you are on, and you did not type it in your message.`
        : `${hostList} are not the page you are on, and you did not type them in your message.`;
      const { choice, timedOut } = await askWithTimeout<EgressRequest>({
        requestApproval,
        request: { kind: "egress", tool: { name: toolName }, urls, reason },
        timeoutMs,
      });
      if (choice !== APPROVAL_CHOICES.ONCE) {
        throw new Error(`The user did not allow fetching ${hostList}.${timedOut ? " No answer within 60 seconds." : ""}`);
      }
      return execute();
    },
  };
}
