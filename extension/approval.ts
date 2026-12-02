// Timed user approval helper for egress/page prompts.

export const APPROVAL_TIMEOUT_MS = 60000;
export const APPROVAL_CHOICES = Object.freeze({ ONCE: "once", ALWAYS: "always", DENY: "deny" } as const);



export interface AskWithTimeoutArgs<TRequest extends Record<string, unknown> = Record<string, unknown>> {
  requestApproval: (request: TRequest & { signal: AbortSignal }) => Promise<string> | string;
  request: TRequest;
  timeoutMs?: number;
}

/**
 * Calls `requestApproval({ ...request, signal })` with a timeout.
 * Resolves to `{ choice }` or `{ choice: "deny", timedOut: true }`.
 */
export async function askWithTimeout<TRequest extends Record<string, unknown> = Record<string, unknown>>({
  requestApproval,
  request,
  timeoutMs = APPROVAL_TIMEOUT_MS,
}: AskWithTimeoutArgs<TRequest>): Promise<{ choice: string; timedOut?: boolean }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ choice: string; timedOut: boolean }>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ choice: APPROVAL_CHOICES.DENY, timedOut: true });
    }, timeoutMs);
  });
  const answer = Promise.resolve()
    .then(() => requestApproval({ ...request, signal: controller.signal } as TRequest & { signal: AbortSignal }))
    .then((choice) => ({ choice }), () => ({ choice: APPROVAL_CHOICES.DENY }));
  try {
    return await Promise.race([answer, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
