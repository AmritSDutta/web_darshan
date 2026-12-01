// Jev adapter: TypeSafe's official System One API, POST https://api.typesafe.ai/v1/systemone.

import { requestJson } from "../web/http.js";
import { MAX_JEV_STATE_CHARS, legendFor, validateState } from "./common.js";

export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
const LABEL = "Jev";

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

export async function decideWithJev({ settings, state, question }) {
  const key = String(settings.jevApiKey ?? "").trim();
  validateState(state, MAX_JEV_STATE_CHARS);
  const model = settings.jevDecisionModel;
  const data = await requestJson({
    provider: LABEL,
    url: JEV_URL,
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: { model, state, questions: { decision: mapQuestion(question) } },
    secrets: [key],
  });
  return { model, ...parseAnswer(question, data?.answers?.decision) };
}
