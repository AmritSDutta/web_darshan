// builtin_calculate: exact math with the math.js web service (https://api.mathjs.org/v4/).

import { requestJson } from "../web/http.js";
import { READ_ONLY_ANNOTATIONS } from "../web/result.js";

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

const DEFINITION = {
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

export function getMathTools() {
  return [{ ...DEFINITION, annotations: { ...READ_ONLY_ANNOTATIONS } }];
}

export function isMathTool(name) {
  return name === MATH_TOOL_NAME;
}

let calls = 0;
export function resetMathToolBudget() {
  calls = 0;
}

export function cleanExpressions(args) {
  const raw = typeof args?.expressions === "string" ? [args.expressions] : args?.expressions;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MATH_LIMITS.maxExpressions) throw new Error(BAD_INPUT_ERROR);
  const expr = raw.map((e) => (typeof e === "string" ? e.trim() : ""));
  if (expr.some((e) => !e || e.length > MATH_LIMITS.maxExpression)) throw new Error(BAD_INPUT_ERROR);
  const out = { expr };
  if (args.precision !== undefined && args.precision !== null) {
    const p = args.precision;
    if (!Number.isInteger(p) || p < 1 || p > MATH_LIMITS.maxPrecision) throw new Error(BAD_INPUT_ERROR);
    out.precision = p;
  }
  return out;
}

const clip = (s) => {
  const text = String(s ?? "");
  return text.length > MATH_LIMITS.maxResult ? `${text.slice(0, MATH_LIMITS.maxResult - 1)}…` : text;
};

function serviceError(err) {
  const body = String(err?.message || "").replace(/^math\.js \d+ [^:]*: /, "");
  try {
    const parsed = JSON.parse(body);
    if (typeof parsed?.error === "string" && parsed.error) return parsed.error;
  } catch {}
  return body || "unknown error";
}

export async function executeMathTool(name, args) {
  if (!isMathTool(name)) throw new Error(`Unknown math tool: ${name}`);
  if (calls >= MATH_BUDGET.maxCalls) throw new Error(`Calculation limit reached for this turn (${MATH_BUDGET.maxCalls}).`);
  calls += 1;
  const body = cleanExpressions(args);
  let data;
  try {
    data = await requestJson({ provider: LABEL, url: MATH_URL, method: "POST", body, timeoutMs: MATH_LIMITS.timeoutMs });
  } catch (err) {
    if (err?.cancelled) throw err;
    if (err?.status === 400) throw new Error(`math.js could not evaluate the expressions: ${clip(serviceError(err)).slice(0, 300)}. ${SYNTAX_HINT}`);
    const reason = String(err?.message || err).replace(/^math\.js\s*/, "").slice(0, 200);
    throw new Error(`The math service is unavailable (${reason}). ${UNAVAILABLE_HINT}`);
  }
  if (typeof data?.error === "string" && data.error) {
    throw new Error(`math.js could not evaluate the expressions: ${clip(data.error).slice(0, 300)}. ${SYNTAX_HINT}`);
  }
  const results = Array.isArray(data?.result) ? data.result : [data?.result];
  if (results.length !== body.expr.length || results.some((r) => r === null || r === undefined)) {
    throw new Error(`The math service is unavailable (it returned an unexpected answer). ${UNAVAILABLE_HINT}`);
  }
  const out = { results: body.expr.map((expression, i) => ({ expression, result: clip(results[i]) })) };
  if (body.precision) out.precision = body.precision;
  return out;
}
