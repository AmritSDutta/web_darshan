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

export function toGeminiDeclarations(tools: WebMcpTool[]): Array<Record<string, unknown>> {
  const { list, describe } = prepare(tools);
  return list.map((tool) => ({
    name: schemaToolName(tool),
    description: describe(tool),
    parameters: tool.inputSchema || { type: "object", properties: {} },
  }));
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

export function systemInstruction(extra: string[] = []): string {
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  return [
    "You are an assistant embedded in a browser tab.",
    "User prompts typically refer to the current tab unless stated otherwise.",
    "Use builtin_read_page to read the current page's text, and use the provided WebMCP or built-in tools to query and act when needed.",
    `Today's date is: ${today}`,
    "Whenever the user gives a relative date, convert it to an exact calendar date.",
    "Do not invent tools. Only call the tools that were provided.",
    ...extra,
  ].join("\n");
}
