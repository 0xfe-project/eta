/**
 * Map ACP `elicitation/create` (`mode: "form"`) requests onto Eta's `AskPayload` / Inbox channel
 * and turn user responses back into `CreateElicitationResponse`.
 *
 * Schema parsing and response validation are powered by `zod`.
 */
import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
  ElicitationContentValue,
  StringFormat,
} from "@agentclientprotocol/sdk";
import type { InboxResponse } from "@eta/client-contracts";
import type { AskPayload } from "@eta/core/session";
import type { RuntimeAsk } from "@eta/server";
import * as z from "zod";

export type AskQuestion = Omit<AskPayload, "questionId">;

export interface ElicitationStep {
  /** Property key in the resulting `content` object; `undefined` for an empty object confirm. */
  readonly key: string | undefined;
  readonly question: AskQuestion;
  readonly parse: (
    response: InboxResponse,
  ) =>
    | { ok: true; value?: ElicitationContentValue }
    | { ok: false; action: "decline" };
}

export type ElicitationPlan =
  | { ok: true; steps: readonly ElicitationStep[] }
  | { ok: false; response: CreateElicitationResponse };

interface Choice {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
}

const CONFIRM_LABEL = "Confirm";
const DENY_LABEL = "Deny";

const AFFIRMATIVE = new Set([
  "confirm",
  "yes",
  "y",
  "true",
  "1",
  "allow",
  "ok",
]);
const NEGATIVE = new Set(["deny", "no", "n", "false", "0", "reject", "cancel"]);
const DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;

const CANCELLED: CreateElicitationResponse = { action: "cancel" };
const DECLINED = { ok: false as const, action: "decline" as const };

/* ----------------------------------------------------------------- schemas */

const optionalTrimmedText = z
  .unknown()
  .optional()
  .transform((value): string | undefined => {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  });

const optionalFiniteNumber = z
  .unknown()
  .optional()
  .transform((value): number | undefined =>
    typeof value === "number" && Number.isFinite(value) ? value : undefined,
  );

const enumOptionSchema = z.object({
  const: z.string(),
  title: z.string(),
  description: optionalTrimmedText,
});

const stringFormatSchema = z.enum(["email", "uri", "date", "date-time"]);

const baseMetaShape = {
  title: optionalTrimmedText,
  description: optionalTrimmedText,
};

const booleanPropSchema = z.object({
  ...baseMetaShape,
  type: z.literal("boolean"),
});

const stringPropSchema = z
  .object({
    ...baseMetaShape,
    type: z.literal("string"),
    minLength: optionalFiniteNumber,
    maxLength: optionalFiniteNumber,
    pattern: z.string().nullish(),
    format: stringFormatSchema.nullish(),
    default: optionalTrimmedText,
    oneOf: z.array(enumOptionSchema).min(1).optional(),
    enum: z.array(z.string()).min(1).optional(),
  })
  .superRefine((prop, ctx) => {
    if (
      prop.minLength !== undefined &&
      prop.maxLength !== undefined &&
      prop.minLength > prop.maxLength
    ) {
      ctx.addIssue({ code: "custom", message: "minLength > maxLength" });
    }
    if (prop.pattern != null) {
      try {
        // eslint-disable-next-line no-new
        new RegExp(prop.pattern);
      } catch {
        ctx.addIssue({ code: "custom", message: "invalid pattern" });
      }
    }
  });

const arrayItemsSchema = z.union([
  z.object({ anyOf: z.array(enumOptionSchema).min(1) }),
  z.object({ oneOf: z.array(enumOptionSchema).min(1) }),
  z.object({
    type: z.literal("string"),
    enum: z.array(z.string()).min(1),
  }),
]);

const arrayPropSchema = z
  .object({
    ...baseMetaShape,
    type: z.literal("array"),
    items: arrayItemsSchema,
    minItems: optionalFiniteNumber,
    maxItems: optionalFiniteNumber,
  })
  .superRefine((prop, ctx) => {
    const count =
      "anyOf" in prop.items
        ? prop.items.anyOf.length
        : "oneOf" in prop.items
          ? prop.items.oneOf.length
          : prop.items.enum.length;
    if (
      (prop.minItems !== undefined &&
        prop.maxItems !== undefined &&
        prop.minItems > prop.maxItems) ||
      (prop.minItems !== undefined && prop.minItems > count)
    ) {
      ctx.addIssue({ code: "custom", message: "invalid item bounds" });
    }
  });

const numberPropSchema = z
  .object({
    ...baseMetaShape,
    type: z.enum(["number", "integer"]),
    minimum: optionalFiniteNumber,
    maximum: optionalFiniteNumber,
    exclusiveMinimum: optionalFiniteNumber,
    exclusiveMaximum: optionalFiniteNumber,
    default: optionalFiniteNumber,
  })
  .superRefine((prop, ctx) => {
    if (
      prop.minimum !== undefined &&
      prop.maximum !== undefined &&
      prop.minimum > prop.maximum
    ) {
      ctx.addIssue({ code: "custom", message: "minimum > maximum" });
    }
  });

const propertySchema = z.union([
  booleanPropSchema,
  stringPropSchema,
  arrayPropSchema,
  numberPropSchema,
]);

type ParsedProperty = z.infer<typeof propertySchema>;

const requestedSchemaParser = z
  .object({
    type: z.literal("object").optional(),
    title: optionalTrimmedText,
    description: optionalTrimmedText,
    properties: z.record(z.string(), propertySchema).optional(),
    required: z.array(z.string()).nullish(),
  })
  .superRefine((schema, ctx) => {
    const props = schema.properties ?? {};
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(props, name)) {
        ctx.addIssue({ code: "custom", message: `missing required ${name}` });
      }
    }
  });

const formRequestSchema = z.object({
  mode: z.literal("form"),
  message: z.string(),
  requestedSchema: requestedSchemaParser,
});

type ParsedRequestedSchema = z.infer<typeof requestedSchemaParser>;

/* ----------------------------------------------------------------- helpers */

function uniqueContext(
  prompt: string,
  parts: readonly (string | undefined)[],
): string | undefined {
  const seen = new Set<string>([prompt.trim().toLowerCase()]);
  const out: string[] = [];
  for (const part of parts) {
    if (part === undefined) continue;
    const trimmed = part.trim();
    if (trimmed === "") continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out.length === 0 ? undefined : out.join("\n\n");
}

function buildStringValidator(prop: z.infer<typeof stringPropSchema>) {
  let schema: z.ZodType<string> = z.string();
  const format: StringFormat | undefined = prop.format ?? undefined;
  if (format === "email") schema = z.email();
  else if (format === "uri") schema = z.url();
  else if (format === "date") schema = z.iso.date();
  else if (format === "date-time") schema = z.iso.datetime({ offset: true });

  if (prop.minLength !== undefined) {
    const min = prop.minLength;
    schema = schema.refine((value) => value.length >= min);
  }
  if (prop.maxLength !== undefined) {
    const max = prop.maxLength;
    schema = schema.refine((value) => value.length <= max);
  }
  if (prop.pattern != null) {
    const re = new RegExp(prop.pattern);
    schema = schema.refine((value) => re.test(value));
  }
  return schema;
}

function buildNumberValidator(prop: z.infer<typeof numberPropSchema>) {
  let schema = prop.type === "integer" ? z.number().int() : z.number();
  if (prop.minimum !== undefined) schema = schema.gte(prop.minimum);
  if (prop.maximum !== undefined) schema = schema.lte(prop.maximum);
  if (prop.exclusiveMinimum !== undefined)
    schema = schema.gt(prop.exclusiveMinimum);
  if (prop.exclusiveMaximum !== undefined)
    schema = schema.lt(prop.exclusiveMaximum);
  return schema;
}

function choicesFromEnumOptions(
  options: readonly z.infer<typeof enumOptionSchema>[],
): Choice[] {
  const counts = new Map<string, number>();
  for (const option of options) {
    counts.set(option.title, (counts.get(option.title) ?? 0) + 1);
  }
  return options.map((option) => ({
    value: option.const,
    label:
      (counts.get(option.title) ?? 0) > 1
        ? `${option.title} (${option.const})`
        : option.title,
    ...(option.description === undefined
      ? {}
      : { description: option.description }),
  }));
}

function matchChoice(
  token: string,
  choices: readonly Choice[],
): Choice | undefined {
  const exactLabel = choices.find((choice) => choice.label === token);
  if (exactLabel !== undefined) return exactLabel;
  const exactValue = choices.find((choice) => choice.value === token);
  if (exactValue !== undefined) return exactValue;
  const lowered = token.toLowerCase();
  const labelMatches = choices.filter(
    (choice) => choice.label.toLowerCase() === lowered,
  );
  if (labelMatches.length === 1) return labelMatches[0];
  const valueMatches = choices.filter(
    (choice) => choice.value.toLowerCase() === lowered,
  );
  if (valueMatches.length === 1) return valueMatches[0];
  return undefined;
}

function optionDescriptions(choices: readonly Choice[]): string | undefined {
  const lines = choices
    .filter((choice) => choice.description !== undefined)
    .map((choice) => `- ${choice.label}: ${choice.description}`);
  return lines.length === 0 ? undefined : lines.join("\n");
}

function singleRawText(response: InboxResponse): string | undefined {
  if (response.kind === "freeform") return response.text;
  if (response.kind === "selection" && response.selections.length === 1)
    return response.selections[0];
  return undefined;
}

function parseBooleanResponse(response: InboxResponse): boolean | undefined {
  if (response.kind === "none") return undefined;
  if (response.kind === "selection") {
    if (response.selections.length !== 1) return undefined;
    const lowered = response.selections[0]!.trim().toLowerCase();
    if (lowered === "confirm") return true;
    if (lowered === "deny") return false;
    return undefined;
  }
  const word = response.text.trim().toLowerCase();
  if (AFFIRMATIVE.has(word)) return true;
  if (NEGATIVE.has(word)) return false;
  return undefined;
}

function headerFor(
  message: string,
  schema: ParsedRequestedSchema,
  key: string,
  prop: ParsedProperty,
  multiField: boolean,
): { prompt: string; baseContext: (string | undefined)[] } {
  const trimmedMessage = message.trim();
  if (!multiField) {
    const prompt = trimmedMessage || prop.title || key;
    const redundantConfirmTitle =
      prop.type === "boolean" && prop.title?.toLowerCase() === "confirm";
    return {
      prompt,
      baseContext: [
        schema.title,
        schema.description,
        redundantConfirmTitle ? undefined : prop.title,
        prop.description,
      ],
    };
  }
  const label = prop.title || key;
  const lines = trimmedMessage === "" ? [] : trimmedMessage.split(/\r?\n/);
  const headline = lines[0]?.trim() ?? "";
  const prompt = headline !== "" ? `${headline} — ${label}` : label;
  return {
    prompt,
    baseContext: [
      lines.length > 1 ? trimmedMessage : undefined,
      schema.description,
      prop.description,
    ],
  };
}

function stepForProperty(
  message: string,
  schema: ParsedRequestedSchema,
  key: string,
  prop: ParsedProperty,
  multiField: boolean,
): ElicitationStep {
  const { prompt, baseContext } = headerFor(
    message,
    schema,
    key,
    prop,
    multiField,
  );

  switch (prop.type) {
    case "boolean": {
      const context = uniqueContext(prompt, baseContext);
      return {
        key,
        question: {
          question: prompt,
          ...(context === undefined ? {} : { context }),
          options: [CONFIRM_LABEL, DENY_LABEL],
          multi: false,
        },
        parse: (response) => {
          const parsed = parseBooleanResponse(response);
          return parsed === undefined ? DECLINED : { ok: true, value: parsed };
        },
      };
    }

    case "string": {
      const validator = buildStringValidator(prop);
      if (prop.oneOf !== undefined || prop.enum !== undefined) {
        const choices =
          prop.oneOf !== undefined
            ? choicesFromEnumOptions(prop.oneOf)
            : prop.enum!.map((value) => ({ value, label: value }));
        const context = uniqueContext(prompt, [
          ...baseContext,
          optionDescriptions(choices),
        ]);
        return {
          key,
          question: {
            question: prompt,
            ...(context === undefined ? {} : { context }),
            options: choices.map((choice) => choice.label),
            multi: false,
          },
          parse: (response) => {
            if (response.kind === "none") return DECLINED;
            const raw = singleRawText(response);
            if (raw === undefined) return DECLINED;
            const matched = matchChoice(raw.trim(), choices);
            if (matched === undefined) return DECLINED;
            return validator.safeParse(matched.value).success
              ? { ok: true, value: matched.value }
              : DECLINED;
          },
        };
      }
      const hints: string[] = [];
      if (prop.format != null) hints.push(`format: ${prop.format}`);
      if (prop.minLength !== undefined)
        hints.push(`min length: ${prop.minLength}`);
      if (prop.maxLength !== undefined)
        hints.push(`max length: ${prop.maxLength}`);
      if (prop.pattern != null) hints.push(`pattern: ${prop.pattern}`);
      if (prop.default !== undefined) hints.push(`default: ${prop.default}`);
      const context = uniqueContext(prompt, [
        ...baseContext,
        hints.length === 0 ? undefined : hints.join(", "),
      ]);
      return {
        key,
        question: {
          question: prompt,
          ...(context === undefined ? {} : { context }),
        },
        parse: (response) => {
          if (response.kind === "none") return DECLINED;
          const raw = singleRawText(response);
          if (raw === undefined) return DECLINED;
          const value = prop.format == null ? raw : raw.trim();
          return validator.safeParse(value).success
            ? { ok: true, value }
            : DECLINED;
        },
      };
    }

    case "array": {
      const choices =
        "anyOf" in prop.items
          ? choicesFromEnumOptions(prop.items.anyOf)
          : "oneOf" in prop.items
            ? choicesFromEnumOptions(prop.items.oneOf)
            : prop.items.enum.map((value) => ({ value, label: value }));
      let validator = z.array(z.string());
      if (prop.minItems !== undefined) validator = validator.min(prop.minItems);
      if (prop.maxItems !== undefined) validator = validator.max(prop.maxItems);
      const hints: string[] = [];
      if (prop.minItems !== undefined)
        hints.push(`min selections: ${prop.minItems}`);
      if (prop.maxItems !== undefined)
        hints.push(`max selections: ${prop.maxItems}`);
      const context = uniqueContext(prompt, [
        ...baseContext,
        optionDescriptions(choices),
        hints.length === 0 ? undefined : hints.join(", "),
      ]);
      return {
        key,
        question: {
          question: prompt,
          ...(context === undefined ? {} : { context }),
          options: choices.map((choice) => choice.label),
          multi: true,
        },
        parse: (response) => {
          if (response.kind === "none") return DECLINED;
          const tokens =
            response.kind === "selection"
              ? response.selections
              : response.text
                  .split(",")
                  .map((token) => token.trim())
                  .filter((token) => token !== "");
          if (tokens.length === 0) return DECLINED;
          const values: string[] = [];
          const seen = new Set<string>();
          for (const token of tokens) {
            const matched = matchChoice(token.trim(), choices);
            if (matched === undefined) return DECLINED;
            if (!seen.has(matched.value)) {
              seen.add(matched.value);
              values.push(matched.value);
            }
          }
          return validator.safeParse(values).success
            ? { ok: true, value: values }
            : DECLINED;
        },
      };
    }

    case "number":
    case "integer": {
      const validator = buildNumberValidator(prop);
      const hints: string[] = [prop.type];
      if (prop.minimum !== undefined) hints.push(`min: ${prop.minimum}`);
      if (prop.maximum !== undefined) hints.push(`max: ${prop.maximum}`);
      if (prop.default !== undefined) hints.push(`default: ${prop.default}`);
      const context = uniqueContext(prompt, [...baseContext, hints.join(", ")]);
      return {
        key,
        question: {
          question: prompt,
          ...(context === undefined ? {} : { context }),
        },
        parse: (response) => {
          if (response.kind === "none") return DECLINED;
          const raw = singleRawText(response);
          if (raw === undefined) return DECLINED;
          const trimmed = raw.trim();
          if (!DECIMAL_RE.test(trimmed)) return DECLINED;
          const parsed = Number(trimmed);
          const value = Object.is(parsed, -0) ? 0 : parsed;
          return validator.safeParse(value).success
            ? { ok: true, value }
            : DECLINED;
        },
      };
    }
  }
}

/** Translate an ACP `elicitation/create` request into sequential Eta `AskQuestion` steps. */
export function planElicitation(
  request: CreateElicitationRequest,
): ElicitationPlan {
  const parsed = formRequestSchema.safeParse(request);
  if (!parsed.success) return { ok: false, response: CANCELLED };
  const { message, requestedSchema: schema } = parsed.data;
  const entries = Object.entries(schema.properties ?? {});
  if (entries.length === 0) {
    const prompt = message.trim() || schema.title || "Confirm?";
    const context = uniqueContext(prompt, [schema.title, schema.description]);
    return {
      ok: true,
      steps: [
        {
          key: undefined,
          question: {
            question: prompt,
            ...(context === undefined ? {} : { context }),
            options: [CONFIRM_LABEL, DENY_LABEL],
            multi: false,
          },
          parse: (response) =>
            parseBooleanResponse(response) === true ? { ok: true } : DECLINED,
        },
      ],
    };
  }
  const multiField = entries.length > 1;
  return {
    ok: true,
    steps: entries.map(([key, prop]) =>
      stepForProperty(message, schema, key, prop, multiField),
    ),
  };
}

/** Purely fold pre-collected Inbox answers back into a `CreateElicitationResponse`. */
export function resolveElicitation(
  request: CreateElicitationRequest,
  answers: readonly InboxResponse[],
): CreateElicitationResponse {
  const plan = planElicitation(request);
  if (!plan.ok) return plan.response;
  const content: Record<string, ElicitationContentValue> = {};
  for (let i = 0; i < plan.steps.length; i += 1) {
    const step = plan.steps[i]!;
    const response = answers[i] ?? { kind: "none" };
    const parsed = step.parse(response);
    if (!parsed.ok) return { action: parsed.action };
    if (step.key !== undefined && parsed.value !== undefined)
      content[step.key] = parsed.value;
  }
  return { action: "accept", content };
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** Ask each planned step sequentially through `ask`, aborting cleanly on cancellation. */
export async function executeElicitationPlan(
  steps: readonly ElicitationStep[],
  ask: RuntimeAsk,
  options: { signal?: AbortSignal; questionIdPrefix?: string } = {},
): Promise<CreateElicitationResponse> {
  const { signal, questionIdPrefix = `elicit-${crypto.randomUUID()}` } =
    options;
  if (isAborted(signal)) return CANCELLED;
  const content: Record<string, ElicitationContentValue> = {};
  for (let i = 0; i < steps.length; i += 1) {
    if (isAborted(signal)) return CANCELLED;
    const step = steps[i]!;
    const questionId =
      steps.length === 1 ? questionIdPrefix : `${questionIdPrefix}:${i}`;
    const response = await ask.ask(
      { questionId, ...step.question },
      signal === undefined ? {} : { signal },
    );
    if (isAborted(signal)) return CANCELLED;
    const parsed = step.parse(response);
    if (!parsed.ok) return { action: parsed.action };
    if (step.key !== undefined && parsed.value !== undefined)
      content[step.key] = parsed.value;
  }
  return { action: "accept", content };
}

/** Plan and run an ACP `elicitation/create` request against the session's ask channel. */
export async function runElicitation(
  request: CreateElicitationRequest,
  ask: RuntimeAsk | undefined,
  options: { signal?: AbortSignal; questionIdPrefix?: string } = {},
): Promise<CreateElicitationResponse> {
  if (ask === undefined || options.signal?.aborted === true) return CANCELLED;
  const plan = planElicitation(request);
  if (!plan.ok) return plan.response;
  return await executeElicitationPlan(plan.steps, ask, options);
}
