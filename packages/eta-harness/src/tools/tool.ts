/**
 * Harness tools (REFACTOR.md §6.2).
 *
 * The kernel's tool surface is deliberately minimal: a name, a description, an
 * `execute`, and whatever the host puts in `toolContext`. What a real tool needs
 * is a little more — a parameter schema for the provider to see, validated
 * arguments before anything runs, a typed context (the execution environment),
 * and a result that can carry images as well as text.
 *
 * `defineTool` is that layer, and it is the only way the built-in tools are
 * written. Validation is fail-closed: bad arguments come back to the model as a
 * readable error result, and the tool body never runs on them.
 */
import type {
  ImageContent,
  KernelTool,
  TextContent,
  ToolCallInfo,
} from "@eta/core";
import type { Static, TSchema } from "typebox";
import { Compile } from "typebox/compile";

/** What a tool answers with: content blocks, and optionally details for the host. */
export interface ToolResult<TDetails = unknown> {
  content: (TextContent | ImageContent)[];
  details?: TDetails | undefined;
  isError?: boolean | undefined;
  /** A tool that ends the run (the loop stops after adopting its result). */
  terminate?: boolean | undefined;
}

/** What a tool is handed when it runs. */
export interface ToolRun<TContext> {
  /** The kernel's call facts: id, turn, the run's abort signal. */
  call: ToolCallInfo;
  /** The context this run resolved for tools (`ExecutionToolContext` for the built-ins). */
  context: TContext;
  /** Report progress; only accepted while the call is still running. */
  update: (partial: ToolResult, options?: { checkpoint?: boolean }) => void;
}

/** A tool as the harness writes it. */
export interface HarnessTool<
  TContext,
  TParameters extends TSchema = TSchema,
  TDetails = unknown,
> {
  name: string;
  /** The name a UI shows; defaults to {@link name}. */
  label?: string | undefined;
  description: string;
  parameters: TParameters;
  /**
   * Normalize what the model sent before it is validated — a JSON string where
   * an array belongs, a single object where a list belongs, a legacy field name.
   * Models send what they send; the tool absorbs it or says why it cannot.
   */
  prepareArguments?: ((args: unknown) => unknown) | undefined;
  // A method, not a property: its parameters are checked bivariantly, which is
  // what lets a tool with typed arguments be stored as a `HarnessTool<TContext>`.
  // eslint-disable-next-line ts/method-signature-style
  execute(
    args: Static<TParameters>,
    run: ToolRun<TContext>,
  ): Promise<ToolResult<TDetails>> | ToolResult<TDetails>;
}

const SCHEMA_MAP_KEYWORDS = new Set([
  "properties",
  "patternProperties",
  "dependentSchemas",
  "$defs",
  "definitions",
]);

const SCHEMA_VALUE_KEYWORDS = new Set(["const", "enum", "default", "examples"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encodePointerToken(name: string): string {
  return name.replaceAll("~", "~0").replaceAll("/", "~1");
}

function decodePointerToken(token: string): string {
  return token.replaceAll("~1", "/").replaceAll("~0", "~");
}

function hasNestedDefs(node: unknown, isRoot: boolean): boolean {
  if (Array.isArray(node))
    return node.some((item) => hasNestedDefs(item, false));
  if (!isPlainRecord(node)) return false;
  if (
    !isRoot &&
    (isPlainRecord(node.$defs) || isPlainRecord(node.definitions))
  ) {
    return true;
  }
  for (const [key, value] of Object.entries(node)) {
    if (SCHEMA_VALUE_KEYWORDS.has(key)) continue;
    if (SCHEMA_MAP_KEYWORDS.has(key)) {
      if (isPlainRecord(value)) {
        for (const entry of Object.values(value)) {
          if (hasNestedDefs(entry, false)) return true;
        }
      }
      continue;
    }
    if (hasNestedDefs(value, false)) return true;
  }
  return false;
}

/**
 * Lift nested `$defs` / `definitions` blocks to the root `$defs` of a tool's
 * parameter schema so local `#/$defs/...` references always resolve from the
 * serialized JSON Schema document root (JSON Schema Draft 2020-12 / Gemini).
 *
 * Schemas without nested definitions are returned untouched (same reference).
 */
export function hoistLocalDefs<T extends TSchema>(schema: T): T {
  if (!isPlainRecord(schema) || !hasNestedDefs(schema, true)) return schema;

  const rootDefs: Record<string, unknown> = isPlainRecord(schema.$defs)
    ? { ...schema.$defs }
    : {};

  const allocate = (name: string): string => {
    if (!Object.hasOwn(rootDefs, name)) {
      rootDefs[name] = undefined;
      return name;
    }
    let suffix = 2;
    while (Object.hasOwn(rootDefs, `${name}_${suffix}`)) suffix += 1;
    const unique = `${name}_${suffix}`;
    rootDefs[unique] = undefined;
    return unique;
  };

  const rewriteRef = (
    ref: string,
    renames: ReadonlyMap<string, string>,
  ): string => {
    let encoded: string | undefined;
    let fromDefinitions = false;
    if (ref.startsWith("#/$defs/")) {
      encoded = ref.slice("#/$defs/".length);
    } else if (ref.startsWith("#/definitions/")) {
      encoded = ref.slice("#/definitions/".length);
      fromDefinitions = true;
    }
    if (encoded === undefined || encoded.includes("/")) return ref;
    const name = decodePointerToken(encoded);
    const target = renames.get(name);
    if (target === undefined) return ref;
    if (!fromDefinitions && target === name) return ref;
    return `#/$defs/${encodePointerToken(target)}`;
  };

  const visit = (
    node: unknown,
    isRoot: boolean,
    renames: ReadonlyMap<string, string>,
  ): unknown => {
    if (Array.isArray(node)) {
      return node.map((item) => visit(item, false, renames));
    }
    if (!isPlainRecord(node)) return node;

    let activeRenames = renames;
    const hoistedEntries: [string, unknown][] = [];

    if (!isRoot) {
      for (const keyword of ["$defs", "definitions"] as const) {
        const block = node[keyword];
        if (!isPlainRecord(block)) continue;
        if (activeRenames === renames) activeRenames = new Map(renames);
        for (const [name, defSchema] of Object.entries(block)) {
          const target = allocate(name);
          (activeRenames as Map<string, string>).set(name, target);
          hoistedEntries.push([target, defSchema]);
        }
      }
    }

    for (const [target, defSchema] of hoistedEntries) {
      rootDefs[target] = visit(defSchema, false, activeRenames);
    }

    // Preserve TypeBox symbol metadata (e.g. `[Kind]`) via object spread.
    const out: Record<string, unknown> = { ...node };
    if (!isRoot) {
      if (isPlainRecord(node.$defs)) delete out.$defs;
      if (isPlainRecord(node.definitions)) delete out.definitions;
    }
    if (typeof out.$ref === "string") {
      out.$ref = rewriteRef(out.$ref, activeRenames);
    }

    for (const [key, value] of Object.entries(node)) {
      if (
        !isRoot &&
        (key === "$defs" || key === "definitions") &&
        isPlainRecord(value)
      ) {
        continue;
      }
      if (isRoot && key === "$defs") continue;
      if (SCHEMA_VALUE_KEYWORDS.has(key) || key === "$ref") continue;
      if (SCHEMA_MAP_KEYWORDS.has(key)) {
        if (isPlainRecord(value)) {
          const mapped: Record<string, unknown> = {};
          for (const [entryKey, entryVal] of Object.entries(value)) {
            mapped[entryKey] = visit(entryVal, false, activeRenames);
          }
          out[key] = mapped;
        }
        continue;
      }
      out[key] = visit(value, false, activeRenames);
    }

    return out;
  };

  if (isPlainRecord(schema.$defs)) {
    for (const [name, defSchema] of Object.entries(schema.$defs)) {
      rootDefs[name] = visit(defSchema, false, new Map());
    }
  }

  const normalized = visit(schema, true, new Map()) as Record<string, unknown>;
  normalized.$defs = rootDefs;
  return normalized as T;
}

/** Build a harness tool. */
export function defineTool<
  TContext,
  TParameters extends TSchema,
  TDetails = unknown,
>(
  tool: HarnessTool<TContext, TParameters, TDetails>,
): HarnessTool<TContext, TParameters, TDetails> {
  const parameters = hoistLocalDefs(tool.parameters);
  return parameters === tool.parameters ? tool : { ...tool, parameters };
}

/** Text-only result. */
export function text<TDetails = undefined>(
  content: string,
  details?: TDetails,
): ToolResult<TDetails> {
  return {
    content: [{ type: "text", text: content }],
    ...(details === undefined ? {} : { details }),
  } as ToolResult<TDetails>;
}

/** A result the model should read as a failure. */
export function toolError(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * Adapt a harness tool into the kernel's tool shape.
 *
 * `contextOf` turns whatever the run put in `toolContext` into this tool's
 * context; a tool that needs one and finds none fails loudly rather than
 * running against `undefined`.
 */
export function toKernelTool<TContext, TParameters extends TSchema, TDetails>(
  tool: HarnessTool<TContext, TParameters, TDetails>,
  contextOf: (toolContext: unknown) => TContext,
): KernelTool<Static<TParameters>, ToolResult<TDetails>> & {
  parameters: TParameters;
} {
  // Compiled once per tool: the validator is what makes a checked call cheap
  // enough to do on every one of them.
  const parameters = hoistLocalDefs(tool.parameters);
  const validator = Compile(parameters);
  return {
    name: tool.name,
    description: tool.description,
    parameters,
    async execute(
      rawArgs: unknown,
      call: ToolCallInfo,
    ): Promise<ToolResult<TDetails>> {
      const args =
        tool.prepareArguments === undefined
          ? rawArgs
          : tool.prepareArguments(rawArgs);
      if (!validator.Check(args)) {
        const problems = validator
          .Errors(args)
          .slice(0, 3)
          .map(
            (error) =>
              `${error.instancePath.length === 0 ? "arguments" : error.instancePath} ${error.message}`,
          )
          .join("; ");
        return toolError(
          `invalid arguments for ${tool.name}: ${problems}`,
        ) as ToolResult<TDetails>;
      }
      const context = contextOf(call.toolContext);
      return await tool.execute(args as Static<TParameters>, {
        call,
        context,
        update: (partial: ToolResult, options?: { checkpoint?: boolean }) =>
          call.update?.(partial, options),
      });
    },
  };
}

/** Adapt several tools at once. */
export function toKernelTools<TContext>(
  tools: readonly HarnessTool<TContext, TSchema, unknown>[],
  contextOf: (toolContext: unknown) => TContext,
): (KernelTool<unknown, ToolResult<unknown>> & { parameters: TSchema })[] {
  return tools.map((tool) => toKernelTool(tool, contextOf));
}
