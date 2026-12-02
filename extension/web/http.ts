// Shared HTTP helper for web and decision calls: timeout, single 429/503 retry, key redaction.

export const webHttp = { timeoutMs: 30000, retryDelayMs: 1000 };

const ERROR_BODY_CHARS = 300;

interface HttpError extends Error {
  status?: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function redact(text: unknown, secrets: Array<string | null | undefined> = []): string {
  let out = String(text);
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function cancelledError(message = "The request was cancelled."): Error & { cancelled: boolean } {
  return Object.assign(new Error(message), { name: "AbortError", cancelled: true });
}

export async function fetchText(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal | null): Promise<{ ok: boolean; status: number; statusText: string; text: string }> {
  if (signal?.aborted) throw cancelledError();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error("The request timed out."), { name: "AbortError" }));
    }, timeoutMs);
    if (signal) {
      onAbort = () => {
        controller.abort();
        reject(cancelledError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  deadline.catch(() => {});
  try {
    const response = (await Promise.race([fetch(url, { ...init, redirect: "error", signal: controller.signal }), deadline])) as Response;
    let text = "";
    try {
      text = (await Promise.race([response.text(), deadline])) as string;
    } catch (err) {
      if (isObject(err) && err.name === "AbortError") throw err;
    }
    return { ok: response.ok, status: response.status, statusText: response.statusText, text };
  } finally {
    clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export async function requestJson<T = unknown>({ provider, url, method = "GET", headers = {}, body, timeoutMs = webHttp.timeoutMs, secrets = [], signal }: { provider: string; url: string; method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number; secrets?: Array<string | null | undefined>; signal?: AbortSignal | null }): Promise<T> {
  const initHeaders: Record<string, string> = { ...headers };
  if (body !== undefined) {
    initHeaders["Content-Type"] = "application/json";
  }
  const init: RequestInit = { method, headers: initHeaders, redirect: "error" };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  let response: { ok: boolean; status: number; statusText: string; text: string };
  try {
    response = await fetchText(url, init, timeoutMs, signal);
    if (response.status === 429 || response.status === 503) {
      await sleep(webHttp.retryDelayMs);
      response = await fetchText(url, init, timeoutMs, signal);
    }
  } catch (err) {
    const details = isObject(err) ? err : null;
    if (details?.cancelled === true || signal?.aborted) throw cancelledError();
    if (details?.name === "AbortError") throw new Error(`${provider} request timed out after ${timeoutMs / 1000} s.`);
    throw new Error(`${provider} request failed: ${redact(details?.message ?? err, secrets)}`);
  }
  const text = redact(response.text, secrets);
  if (!response.ok) {
    const error: HttpError = new Error(`${provider} ${response.status} ${response.statusText}: ${text.slice(0, ERROR_BODY_CHARS)}`);
    error.status = response.status;
    throw error;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${provider} returned a response that is not valid JSON.`);
  }
}
