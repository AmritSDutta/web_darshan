import { encodeToolName } from "./utils.js";

export function generateTemplateFromSchema(schema) {
  if (!schema || typeof schema !== "object") return null;
  if (Object.prototype.hasOwnProperty.call(schema, "const")) return schema.const;
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return generateTemplateFromSchema(schema.oneOf[0]);
  }
  if (Object.prototype.hasOwnProperty.call(schema, "default")) return schema.default;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];

  switch (schema.type) {
    case "object": {
      const obj = {};
      if (schema.properties) {
        for (const key of Object.keys(schema.properties)) {
          obj[key] = generateTemplateFromSchema(schema.properties[key]);
        }
      }
      return obj;
    }
    case "array":
      return schema.items ? [generateTemplateFromSchema(schema.items)] : [];
    case "string":
      if (schema.enum?.length) return schema.enum[0];
      if (schema.format === "date") return new Date().toISOString().substring(0, 10);
      if (schema.format === "email") return "user@example.com";
      if (schema.format === "tel") return "123-456-7890";
      return "example_string";
    case "number":
    case "integer":
      return schema.minimum !== undefined ? schema.minimum : 0;
    case "boolean":
      return false;
    case "null":
      return null;
    default:
      return {};
  }
}

export function toOpenAITools(tools) {
  const { list, describe } = prepare(tools);
  return list.map((tool) => ({
    type: "function",
    function: {
      name: encodeToolName(tool.frameId, tool.name),
      description: describe(tool),
      parameters: tool.inputSchema || { type: "object", properties: {} },
    },
  }));
}

export function toAnthropicTools(tools) {
  const { list, describe } = prepare(tools);
  return list.map((tool) => ({
    name: encodeToolName(tool.frameId, tool.name),
    description: describe(tool),
    input_schema: tool.inputSchema || { type: "object", properties: {} },
  }));
}

export function toGeminiDeclarations(tools) {
  const { list, describe } = prepare(tools);
  return list.map((tool) => ({
    name: encodeToolName(tool.frameId, tool.name),
    description: describe(tool),
    parameters: tool.inputSchema || { type: "object", properties: {} },
  }));
}

// The origin of a tool only tells the model something when tools come from
// more than one origin, so it is added to the description only in that case.
function prepare(tools) {
  const list = tools || [];
  const origins = new Set(list.map((tool) => tool.origin));
  const mixed = origins.size > 1;
  const describe = (tool) =>
    mixed && tool.origin
      ? `[origin: ${tool.origin}] ${tool.description || tool.name}`
      : tool.description || tool.name;
  return { list, describe };
}

export function systemInstruction(extra = []) {
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  return [
    "You are an assistant embedded in a browser tab.",
    "User prompts typically refer to the current tab unless stated otherwise.",
    "Use the provided WebMCP tools to query and act on page content.",
    `Today's date is: ${today}`,
    'Whenever the user gives a relative date, convert it to an exact calendar date.',
    "Do not invent tools. Only call the tools that were provided.",
    ...extra,
  ].join("\n");
}
