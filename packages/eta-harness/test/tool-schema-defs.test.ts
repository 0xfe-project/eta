import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import {
  defineTool,
  hoistLocalDefs,
  text,
  toKernelTool,
} from "../src/tools/tool";

describe("hoistLocalDefs / defineTool", () => {
  it("returns flat schemas untouched by reference", () => {
    const parameters = Type.Object({
      summary: Type.String(),
      definitions: Type.String(),
      $defs: Type.Optional(Type.Number()),
    });
    const tool = defineTool({
      name: "flat",
      description: "flat schema",
      parameters,
      execute: () => text("ok"),
    });
    expect(tool.parameters).toBe(parameters);
  });

  it("hoists nested $defs to the root and keeps runtime validation working", async () => {
    const recursiveList = Type.Unsafe<unknown>({
      $defs: {
        item: {
          anyOf: [
            { type: "string" },
            { type: "array", items: { $ref: "#/$defs/item" } },
          ],
        },
      },
      $ref: "#/$defs/item",
    } as never);

    const tool = defineTool({
      name: "nested",
      description: "nested defs",
      parameters: Type.Object({
        value: recursiveList,
      }),
      execute: () => text("accepted"),
    });

    const json = JSON.parse(JSON.stringify(tool.parameters)) as Record<
      string,
      unknown
    >;
    expect(json.$defs).toHaveProperty("item");
    expect(
      (json.properties as Record<string, Record<string, unknown>>).value.$defs,
    ).toBeUndefined();
    expect(
      (json.properties as Record<string, Record<string, unknown>>).value.$ref,
    ).toBe("#/$defs/item");

    const kernelTool = toKernelTool(tool, () => ({}));
    const ok = await kernelTool.execute(
      { value: ["a", ["b", "c"]] },
      { toolCallId: "c1", turn: 1, signal: new AbortController().signal },
    );
    expect(ok.isError).toBeUndefined();

    const bad = await kernelTool.execute(
      { value: ["a", [123]] },
      { toolCallId: "c2", turn: 1, signal: new AbortController().signal },
    );
    expect(bad.isError).toBe(true);
    expect(bad.content[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("invalid arguments for nested"),
    });
  });

  it("renames colliding nested $defs and rewrites legacy definitions refs", async () => {
    const first = Type.Unsafe<unknown>({
      $defs: { node: { type: "string", minLength: 2 } },
      $ref: "#/$defs/node",
    } as never);
    const second = Type.Unsafe<unknown>({
      definitions: { node: { type: "integer", minimum: 10 } },
      $ref: "#/definitions/node",
    } as never);

    const normalized = hoistLocalDefs(
      Type.Object({
        a: first,
        b: second,
      }),
    );

    const json = JSON.parse(JSON.stringify(normalized)) as {
      $defs: Record<string, unknown>;
      properties: Record<string, Record<string, unknown>>;
    };
    expect(Object.keys(json.$defs).sort()).toEqual(["node", "node_2"]);
    expect(json.properties.a.$defs).toBeUndefined();
    expect(json.properties.b.definitions).toBeUndefined();
    expect(json.properties.a.$ref).toBe("#/$defs/node");
    expect(json.properties.b.$ref).toBe("#/$defs/node_2");

    const kernelTool = toKernelTool(
      {
        name: "collide",
        description: "colliding defs",
        parameters: Type.Object({ a: first, b: second }),
        execute: () => text("ok"),
      },
      () => ({}),
    );

    const ok = await kernelTool.execute(
      { a: "hi", b: 12 },
      { toolCallId: "c1", turn: 1, signal: new AbortController().signal },
    );
    expect(ok.isError).toBeUndefined();

    const bad = await kernelTool.execute(
      { a: "hi", b: 3 },
      { toolCallId: "c2", turn: 1, signal: new AbortController().signal },
    );
    expect(bad.isError).toBe(true);
  });
});
