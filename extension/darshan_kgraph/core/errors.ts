/** A step failed for a reason the user can act on. The message names the cause and never holds keys or conversation text. */
export class KgraphStepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KgraphStepError";
  }
}
