// Shared HTTP helper for web and decision calls: timeout, single 429/503 retry, key redaction.

export const webHttp = { timeoutMs: 30000, retryDelayMs: 1000 };

const ERROR_BODY_CHARS = 300;

export function redact(text, secrets = []) {
  let out = String(text);
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function cancelledError(message = "The request was cancelled.") {
  return Object.assign(new Error(message), { name: "AbortError", cancelled: true });
}

export async function fetchText(url, init, timeoutMs, signal) {
  if (signal?.aborted) throw cancelledError();
  const controller = new AbortController();
  let timer;
  let onAbort;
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
    const response = await Promise.race([fetch(url, { ...init, redirect: "error", signal: controller.signal }), deadline]);
    let text = "";
    try {
      text = await Promise.race([response.text(), deadline]);
    } catch (err) {
      if (err?.name === "AbortError") throw err;
    }
    return { ok: response.ok, status: response.status, statusText: response.statusText, text };
  } finally {
    clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export async function requestJson({ provider, url, method = "GET", headers = {}, body, timeoutMs = webHttp.timeoutMs, secrets = [], signal }) {
  const init = { method, headers: { ...headers }, redirect: "error" };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetchText(url, init, timeoutMs, signal);
    if (response.status === 429 || response.status === 503) {
      await sleep(webHttp.retryDelayMs);
      response = await fetchText(url, init, timeoutMs, signal);
    }
  } catch (err) {
    if (err?.cancelled || signal?.aborted) throw cancelledError();
    if (err?.name === "AbortError") throw new Error(`${provider} request timed out after ${timeoutMs / 1000} s.`);
    throw new Error(`${provider} request failed: ${redact(err?.message || err, secrets)}`);
  }
  const text = redact(response.text, secrets);
  if (!response.ok) {
    const error = new Error(`${provider} ${response.status} ${response.statusText}: ${text.slice(0, ERROR_BODY_CHARS)}`);
    error.status = response.status;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${provider} returned a response that is not valid JSON.`);
  }
}
