import { expect, test } from "bun:test";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { qoderTurn } from "./qoder-wire.ts";

test("MCP discovery preserves schema keywords and accepts boolean properties", () => {
  const parameters = {
    type: "object" as const,
    properties: {
      anyValue: true,
      forbidden: false,
      label: { $ref: "#/$defs/label" },
    },
    $defs: { label: { type: "string", minLength: 1 } },
    required: ["label"],
    additionalProperties: false,
    "x-eta-note": "keep this metadata",
  };
  const original = structuredClone(parameters);
  const { declarations } = qoderTurn({
    model: "auto",
    messages: [{ role: "user", content: "Inspect" }],
    tools: [{ type: "function", function: { name: "inspect", parameters } }],
  });
  const { tools } = ListToolsResultSchema.parse({ tools: declarations });
  expect(tools[0].inputSchema).toEqual({
    ...original,
    properties: {
      anyValue: {},
      forbidden: { not: {} },
      label: original.properties.label,
    },
  });
  expect(parameters).toEqual(original);
});

test("a terminal token limit withholds a tool call without an assistant stop reason", () => {
  const { receive } = qoderTurn({
    model: "auto",
    messages: [{ role: "user", content: "Inspect" }],
    tools: [{ type: "function", function: { name: "inspect" } }],
  });
  expect(
    receive({
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: "cut", name: "mcp__eta__inspect", input: {} },
        ],
      },
    }),
  ).toBeUndefined();
  expect(
    receive({ type: "result", subtype: "success", stop_reason: "max_tokens" }),
  ).toEqual({ content: null, finish_reason: "length" });
});
