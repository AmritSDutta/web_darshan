// One confirmation per provider before a session's conversation is first sent to it.
export const CONSENT_KEY = "darshan_kgraph_consent";

export function needsConsent(provider: string, confirmed: readonly string[]): boolean {
  return !confirmed.includes(provider);
}

export function withConsent(provider: string, confirmed: readonly string[]): string[] {
  return confirmed.includes(provider) ? [...confirmed] : [...confirmed, provider];
}

export function consentMessage(providerLabel: string, action = "Building the ontology"): string {
  return `${action} sends this session's conversation to ${providerLabel}, the language model you selected in Settings. You are asked once per provider.\n\nContinue?`;
}

export async function loadConfirmed(area: Pick<chrome.storage.StorageArea, "get">): Promise<string[]> {
  const stored = await area.get(CONSENT_KEY);
  const value = stored[CONSENT_KEY];
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
}

export async function saveConfirmed(area: Pick<chrome.storage.StorageArea, "set">, confirmed: string[]): Promise<void> {
  await area.set({ [CONSENT_KEY]: confirmed });
}

export function searchConsentMessage(searchLabel: string): string {
  return `Reading links search the web for the selected topic names with ${searchLabel}, the web search provider you selected in Settings. Only the topic names are sent, not the conversation. You are asked once per provider.\n\nContinue?`;
}
