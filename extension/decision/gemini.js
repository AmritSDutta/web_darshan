// Gemini adapter: Google's Decisions API, POST https://generativelanguage.googleapis.com/v1beta/decisions.

import { requestJson } from "../web/http.js";
import { legendFor, validateState, MAX_JEV_STATE_CHARS } from "./common.js";

const DECISIONS_URL = "https://generativelanguage.googleapis.com/v1beta/decisions";
const LABEL = "Gemini";

function mapQuestion(question) {
  const instructions = question.instructions;
  if (question.type === "yes_no") return { type: "noul", ...(instructions ? { instructions } : {}) };
  if (question.type === "choice") {
    return {
      type: "choice",
      ...(instructions ? { instructions } : {}),
      criteria: Object.fromEntries(question.options.map((o) => [o.value, o.description])),
    };
  }
  return { type: "score", ...(instructions ? { instructions } : {}), criteria: question.tiers };
}

const isNumber = (n) => typeof n === "number" && Number.isFinite(n);
const bad = (reason) => new Error(`${LABEL}: ${reason}`);

function parseAnswer(question, answer) {
  if (!answer || typeof answer !== "object") throw bad("the response has no decision answer.");
  const out = {};
  if (question.type === "yes_no") {
    if (!isNumber(answer.noul) || answer.noul < 0 || answer.noul > 1) throw bad('"noul" must be a number from 0 to 1.');
    out.value = answer.noul >= 0.5;
  } else if (question.type === "choice") {
    if (typeof answer.choice !== "string" || !question.options.some((o) => o.value === answer.choice)) throw bad('"choice" is not one of the options.');
    out.value = answer.choice;
    if (answer.probabilities && typeof answer.probabilities === "object") {
      const probs = {};
      for (const o of question.options) if (isNumber(answer.probabilities[o.value])) probs[o.value] = answer.probabilities[o.value];
      if (Object.keys(probs).length) out.probabilities = probs;
    }
  } else {
    const top = question.tiers.length - 1;
    if (!isNumber(answer.score) || answer.score < 0 || answer.score > top) throw bad(`"score" must be a number from 0 to ${top}.`);
    out.value = answer.score + 1;
    out.legend = legendFor(question);
  }
  if (isNumber(answer.confidence)) out.confidence = answer.confidence;
  return out;
}

export async function decideWithGemini({ settings, state, question }) {
  const key = settings.geminiApiKey;
  validateState(state, MAX_JEV_STATE_CHARS);
  const model = settings.decisionGeminiModel;
  const data = await requestJson({
    provider: LABEL,
    url: DECISIONS_URL,
    method: "POST",
    headers: { "x-goog-api-key": key },
    body: { model, input: state, questions: { decision: mapQuestion(question) } },
    secrets: [key],
  });
  return { model, ...parseAnswer(question, data?.answers?.decision) };
}
