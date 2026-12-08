import { renderPrompt, toolDateLine } from "./prompts/index.ts";
import { encodeToolName } from "./utils.ts";
import type { WebMcpTool } from "./types.ts";

export function generateTemplateFromSchema(schema: unknown): unknown {
  if (!schema || typeof schema !== "object") return null;
  const node = schema as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(node, "const")) return node.const;
  const oneOf = node.oneOf;
  if (Array.isArray(oneOf) && oneOf.length > 0) {
    return generateTemplateFromSchema(oneOf[0]);
  }
  if (Object.prototype.hasOwnProperty.call(node, "default")) return node.default;
  const examples = node.examples;
  if (Array.isArray(examples) && examples.length > 0) return examples[0];

  switch (node.type) {
    case "object": {
      const obj: Record<string, unknown> = {};
      const properties = node.properties;
      if (properties && typeof properties === "object" && !Array.isArray(properties)) {
        const props = properties as Record<string, unknown>;
        for (const key of Object.keys(props)) {
          obj[key] = generateTemplateFromSchema(props[key]);
        }
      }
      return obj;
    }
    case "array":
      return node.items !== undefined ? [generateTemplateFromSchema(node.items)] : [];
    case "string": {
      const values = node.enum;
      if (Array.isArray(values) && values.length) return values[0];
      if (node.format === "date") return new Date().toISOString().substring(0, 10);
      if (node.format === "email") return "user@example.com";
      if (node.format === "tel") return "123-456-7890";
      return "example_string";
    }
    case "number":
    case "integer":
      return node.minimum !== undefined ? node.minimum : 0;
    case "boolean":
      return false;
    case "null":
      return null;
    default:
      return {};
  }
}

function schemaToolName(tool: WebMcpTool): string {
  return tool?.source === "builtin" ? tool.name : encodeToolName(tool.frameId, tool.name);
}

export function toOpenAITools(tools: WebMcpTool[]): Array<Record<string, unknown>> {
  const { list, describe } = prepare(tools);
  return list.map((tool) => ({
    type: "function",
    function: {
      name: schemaToolName(tool),
      description: describe(tool),
      parameters: tool.inputSchema || { type: "object", properties: {} },
    },
  }));
}

// Gemini accepts only an OpenAPI 3.0 subset of JSON Schema and answers 400 on any
// other keyword ($schema, additionalProperties, ...). Unsupported keywords are
// dropped and a few common ones are translated (type arrays, const, oneOf).
const GEMINI_SCHEMA_KEYS = new Set([
  "type", "format", "title", "description", "nullable", "enum", "properties", "required",
  "items", "minItems", "maxItems", "minimum", "maximum", "minLength", "maxLength",
  "pattern", "anyOf", "propertyOrdering", "default", "example",
]);
const MAX_SCHEMA_DEPTH = 32;

export function sanitizeSchemaForGemini(schema: unknown, depth = 0): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema) || depth > MAX_SCHEMA_DEPTH) return {};
  const src = { ...(schema as Record<string, unknown>) };

  if (Array.isArray(src.type)) {
    const types = src.type.filter((t) => typeof t === "string");
    const nonNull = types.filter((t) => t !== "null");
    if (types.includes("null")) src.nullable = true;
    src.type = nonNull[0];
  }
  if (Object.prototype.hasOwnProperty.call(src, "const") && src.enum === undefined) {
    src.enum = [src.const];
  }
  if (Array.isArray(src.oneOf) && src.anyOf === undefined) src.anyOf = src.oneOf;
  if (Array.isArray(src.enum)) src.enum = src.enum.map(String);
  if (src.type === "integer" || src.type === "number") {
    if (src.format !== undefined && typeof src.format !== "string") delete src.format;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (!GEMINI_SCHEMA_KEYS.has(key) || value === undefined) continue;
    if (key === "properties") {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const props: Record<string, unknown> = {};
      for (const [name, sub] of Object.entries(value as Record<string, unknown>)) {
        props[name] = sanitizeSchemaForGemini(sub, depth + 1);
      }
      out.properties = props;
    } else if (key === "items") {
      out.items = sanitizeSchemaForGemini(value, depth + 1);
    } else if (key === "anyOf") {
      if (Array.isArray(value)) out.anyOf = value.map((v) => sanitizeSchemaForGemini(v, depth + 1));
    } else if (key === "required") {
      if (Array.isArray(value)) out.required = value.filter((v) => typeof v === "string");
    } else {
      out[key] = value;
    }
  }
  if (out.type === undefined && out.properties !== undefined) out.type = "object";
  if (out.type === undefined && Array.isArray(out.enum)) out.type = "string";
  return out;
}

export function toGeminiDeclarations(tools: WebMcpTool[]): Array<Record<string, unknown>> {
  const { list, describe } = prepare(tools);
  return list.map((tool) => {
    const parameters = sanitizeSchemaForGemini(tool.inputSchema);
    const hasProps = parameters.properties && Object.keys(parameters.properties as object).length > 0;
    return {
      name: schemaToolName(tool),
      description: describe(tool),
      // Gemini rejects an OBJECT schema with empty properties; omit parameters instead.
      ...(hasProps ? { parameters } : {}),
    };
  });
}

export const MAX_TOOLS = 20;
export const MAX_DESCRIPTION_CHARS = 2000;
export const MAX_SCHEMA_CHARS = 8000;
export const MAX_TOTAL_METADATA_CHARS = 40000;

export function capTools(tools: WebMcpTool[] | null | undefined): WebMcpTool[] {
  const capped: WebMcpTool[] = [];
  let totalChars = 0;

  for (const tool of (tools || []).slice(0, MAX_TOOLS)) {
    const desc = String(tool.description || "").slice(0, MAX_DESCRIPTION_CHARS);
    const rawSchema = (tool.inputSchema || {}) as Record<string, unknown>;
    let schemaStr: string;
    try {
      schemaStr = JSON.stringify(rawSchema);
    } catch {
      schemaStr = "{}";
    }
    const schema = schemaStr.length <= MAX_SCHEMA_CHARS ? rawSchema : { type: "object", properties: {} };
    const toolSize = desc.length + JSON.stringify(schema).length;

    if (totalChars + toolSize > MAX_TOTAL_METADATA_CHARS && capped.length > 0) {
      break;
    }

    capped.push({
      ...tool,
      description: desc,
      inputSchema: schema,
    });
    totalChars += toolSize;
  }

  return capped;
}

// The origin of a tool only tells the model something when tools come from
// more than one origin, so it is added to the description only in that case.
function prepare(tools: WebMcpTool[]): { list: WebMcpTool[]; describe: (tool: WebMcpTool) => string } {
  const list = capTools(tools);
  const origins = new Set(list.map((tool) => tool.origin));
  const mixed = origins.size > 1;
  const describe = (tool: WebMcpTool) =>
    mixed && tool.origin
      ? `[origin: ${tool.origin}] ${tool.description || tool.name}`
      : tool.description || tool.name;
  return { list, describe };
}

/** The chat's system prompt (extension/prompts/chat-system.md) for the chosen persona, at month resolution. */
export function systemInstruction(extra: string[] = [], persona?: unknown, date?: Date | string | number): string {
  return [renderPrompt("chatSystem", { persona, date }), ...extra].join("\n");
}

/** Every tool's text carries the same month-resolution date as the prompts (extension/prompts/parts/tool-date.md). */
export function withToolDate(tools: WebMcpTool[], date?: Date | string | number): WebMcpTool[] {
  const line = toolDateLine(date);
  return tools.map((t) => ({ ...t, description: `${t.description || t.name} ${line}` }));
}
