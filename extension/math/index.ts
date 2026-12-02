// builtin_calculate: exact math with the math.js web service (https://api.mathjs.org/v4/).

import { requestJson } from "../web/http.ts";
import { READ_ONLY_ANNOTATIONS } from "../web/result.ts";
import type { WebMcpTool } from "../types.ts";

export const MATH_TOOL_NAME = "builtin_calculate";
export const MATH_URL = "https://api.mathjs.org/v4/";
export const MATH_BUDGET = Object.freeze({ maxCalls: 10 });
export const MATH_LIMITS = Object.freeze({ maxExpressions: 10, maxExpression: 500, maxResult: 2000, maxPrecision: 64, timeoutMs: 15000 });

const LABEL = "math.js";
export const BAD_INPUT_ERROR =
  `Math: give "expressions" as a list of 1 to ${MATH_LIMITS.maxExpressions} non-empty strings of at most ${MATH_LIMITS.maxExpression} characters, ` +
  `and "precision", if any, as a whole number from 1 to ${MATH_LIMITS.maxPrecision}.`;
const SYNTAX_HINT = "Check the math.js syntax (for example 2^3, sqrt(16), 5 cm to inch, det([1, 2; 3, 4])) and try again with a corrected expression.";
const UNAVAILABLE_HINT = "Work the calculation out step by step yourself and tell the user it was not checked by the calculator.";

interface MathResponse {
  error?: unknown;
  result?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const DEFINITION: WebMcpTool = {
  name: MATH_TOOL_NAME,
  description:
    "Evaluate math exactly with math.js: arithmetic, powers and roots, trigonometry (sin(45 deg)), unit conversion " +
    "(5.08 cm in inch), complex numbers (9 / 3 + 2i), matrices (det([-1, 2; 3, 1])), and more. Pass one or more " +
    "expressions; they run in order in one scope, so a = 2 then a * 3 works. Returns each expression with its result. " +
    "The expressions are sent to the public math.js service: do not put personal data in them.",
  inputSchema: {
    type: "object",
    properties: {
      expressions: {
        type: "array",
        minItems: 1,
        maxItems: MATH_LIMITS.maxExpressions,
        items: { type: "string" },
        description: "The expressions to evaluate, in order, in math.js syntax.",
      },
      precision: { type: "integer", minimum: 1, maximum: MATH_LIMITS.maxPrecision, description: "Significant digits in the results. Leave out for full precision." },
    },
    required: ["expressions"],
  },
};

export function getMathTools(): WebMcpTool[] {
  return [{ ...DEFINITION, annotations: { ...READ_ONLY_ANNOTATIONS } }];
}

export function isMathTool(name: string): boolean {
  return name === MATH_TOOL_NAME;
}

let calls = 0;
export function resetMathToolBudget(): void {
  calls = 0;
}

export function cleanExpressions(args: unknown): { expr: string[]; precision?: number } {
  const input = isObject(args) ? args : {};
  const raw = typeof input.expressions === "string" ? [input.expressions] : input.expressions;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MATH_LIMITS.maxExpressions) throw new Error(BAD_INPUT_ERROR);
  const expr = raw.map((value) => (typeof value === "string" ? value.trim() : ""));
  if (expr.some((value) => !value || value.length > MATH_LIMITS.maxExpression)) throw new Error(BAD_INPUT_ERROR);
  const out: { expr: string[]; precision?: number } = { expr };
  const precision = input.precision;
  if (precision !== undefined && precision !== null) {
    if (typeof precision !== "number" || !Number.isInteger(precision) || precision < 1 || precision > MATH_LIMITS.maxPrecision) {
      throw new Error(BAD_INPUT_ERROR);
    }
    out.precision = precision;
  }
  return out;
}

const clip = (value: unknown): string => {
  const text = String(value ?? "");
  return text.length > MATH_LIMITS.maxResult ? `${text.slice(0, MATH_LIMITS.maxResult - 1)}…` : text;
};

function serviceError(err: unknown): string {
  const details = isObject(err) ? err : {};
  const body = String(details.message ?? "").replace(/^math\.js \d+ [^:]*: /, "");
  try {
    const parsed: unknown = JSON.parse(body);
    if (isObject(parsed) && typeof parsed.error === "string" && parsed.error) return parsed.error;
  } catch {}
  return body || "unknown error";
}

export async function executeMathTool(name: string, args: unknown): Promise<Record<string, unknown>> {
  if (!isMathTool(name)) throw new Error(`Unknown math tool: ${name}`);
  if (calls >= MATH_BUDGET.maxCalls) throw new Error(`Calculation limit reached for this turn (${MATH_BUDGET.maxCalls}).`);
  calls += 1;
  const body = cleanExpressions(args);
  let data: MathResponse;
  try {
    data = await requestJson<MathResponse>({ provider: LABEL, url: MATH_URL, method: "POST", body, timeoutMs: MATH_LIMITS.timeoutMs });
  } catch (err) {
    const details = isObject(err) ? err : {};
    if (details.cancelled === true) throw err;
    if (details.status === 400) throw new Error(`math.js could not evaluate the expressions: ${clip(serviceError(err)).slice(0, 300)}. ${SYNTAX_HINT}`);
    const reason = String(details.message ?? err).replace(/^math\.js\s*/, "").slice(0, 200);
    throw new Error(`The math service is unavailable (${reason}). ${UNAVAILABLE_HINT}`);
  }
  if (typeof data.error === "string" && data.error) {
    throw new Error(`math.js could not evaluate the expressions: ${clip(data.error).slice(0, 300)}. ${SYNTAX_HINT}`);
  }
  const results = Array.isArray(data.result) ? data.result : [data.result];
  if (results.length !== body.expr.length || results.some((value) => value === null || value === undefined)) {
    throw new Error(`The math service is unavailable (it returned an unexpected answer). ${UNAVAILABLE_HINT}`);
  }
  const out: { results: Array<{ expression: string; result: string }>; precision?: number } = {
    results: body.expr.map((expression, index) => ({ expression, result: clip(results[index]) })),
  };
  if (body.precision) out.precision = body.precision;
  return out;
}
