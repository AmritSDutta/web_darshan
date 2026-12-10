// One fetch for every request that carries a provider API key (chat, probes, suggestions, kgraph steps).
// - Redirects are never followed: a redirect is a new destination, and a custom header such as
//   x-goog-api-key would travel with it (browsers drop only Authorization across origins).
// - No cookies are sent or stored.
// - A request that gets no complete answer within MODEL_REQUEST_TIMEOUT_MS fails instead of waiting forever.

export const MODEL_REQUEST_TIMEOUT_MS = 180_000;

export const REDIRECT_BLOCKED_MESSAGE = "The provider redirected the request. Redirects are blocked to protect your API key; use the final base URL.";

const timeoutMessage = (ms: number) => `The model did not answer within ${Math.round(ms / 1000)} seconds.`;

export async function modelFetch(
  url: string,
  init: RequestInit = {},
  { fetchImpl = globalThis.fetch.bind(globalThis), timeoutMs = MODEL_REQUEST_TIMEOUT_MS }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, redirect: "manual", credentials: "omit", signal });
  } catch (error) {
    if (timeout.aborted && !init.signal?.aborted) throw new Error(timeoutMessage(timeoutMs));
    throw error;
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) throw new Error(REDIRECT_BLOCKED_MESSAGE);
  // The timeout signal stays live while the body is read; turn its abort into the same message.
  return new Proxy(res, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (prop !== "json" && prop !== "text") return value.bind(target);
      return async () => {
        try {
          return await value.call(target);
        } catch (error) {
          if (timeout.aborted && !init.signal?.aborted) throw new Error(timeoutMessage(timeoutMs));
          throw error;
        }
      };
    },
  });
}
