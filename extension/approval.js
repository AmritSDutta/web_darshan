// Timed user approval helper for egress/page prompts.

export const APPROVAL_TIMEOUT_MS = 60000;
export const APPROVAL_CHOICES = Object.freeze({ ONCE: "once", ALWAYS: "always", DENY: "deny" });

/**
 * Calls `requestApproval({ ...request, signal })` with a timeout.
 * Resolves to `{ choice }` or `{ choice: "deny", timedOut: true }`.
 */
export async function askWithTimeout({ requestApproval, request, timeoutMs = APPROVAL_TIMEOUT_MS }) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ choice: APPROVAL_CHOICES.DENY, timedOut: true });
    }, timeoutMs);
  });
  const answer = new Promise((resolve) => resolve(requestApproval({ ...request, signal: controller.signal }))).then(
    (choice) => ({ choice }),
    () => ({ choice: APPROVAL_CHOICES.DENY }),
  );
  try {
    return await Promise.race([answer, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
