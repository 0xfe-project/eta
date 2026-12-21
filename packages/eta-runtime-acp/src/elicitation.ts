/**
 * Map ACP `elicitation/create` (`mode: "form"`) requests onto Eta's `AskPayload` / Inbox channel
 * and turn user responses back into `CreateElicitationResponse`.
 *
 * Agent-neutral and pure except for `executeElicitationPlan` / `runElicitation`, which step
 * sequentially through the session's `RuntimeAsk` accessor.
 */
import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
  ElicitationContentValue,
  ElicitationPropertySchema,
  ElicitationSchema,
  EnumOption,
  StringFormat,
} from "@agentclientprotocol/sdk";
import type { InboxResponse } from "@eta/client-contracts";
import type { AskPayload } from "@eta/core/session";
import type { RuntimeAsk } from "@eta/server";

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

interface StringConstraints {
  readonly minLength: number | undefined;
  readonly maxLength: number | undefined;
  readonly pattern: RegExp | undefined;
  readonly patternSource: string | undefined;
  readonly format: StringFormat | undefined;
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
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/;

const CANCELLED: CreateElicitationResponse = { action: "cancel" };
const DECLINED = { ok: false as const, action: "decline" as const };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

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

function isValidCalendarDate(
  year: number,
  month: number,
  day: number,
): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isValidStringFormat(value: string, format: StringFormat): boolean {
  switch (format) {
    case "email":
      return EMAIL_RE.test(value);
    case "uri":
      try {
        return new URL(value).protocol.length > 0;
      } catch {
        return false;
      }
    case "date": {
      const match = DATE_RE.exec(value);
      if (match === null) return false;
      return isValidCalendarDate(
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
      );
    }
    case "date-time": {
      const match = DATE_TIME_RE.exec(value);
      if (match === null) return false;
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = Number(match[6]);
      if (!isValidCalendarDate(year, month, day)) return false;
      if (hour > 23 || minute > 59 || second > 59) return false;
      if (match[8] !== undefined && match[9] !== undefined) {
        if (Number(match[8]) > 23 || Number(match[9]) > 59) return false;
      }
      return !Number.isNaN(Date.parse(value));
    }
    default:
      return false;
  }
}

function compileStringConstraints(
  prop: Record<string, unknown>,
): StringConstraints | undefined {
  const minLength = optionalNumber(prop.minLength);
  const maxLength = optionalNumber(prop.maxLength);
  if (
    minLength !== undefined &&
    maxLength !== undefined &&
    minLength > maxLength
  )
    return undefined;
  let pattern: RegExp | undefined;
  let patternSource: string | undefined;
  if (prop.pattern !== undefined && prop.pattern !== null) {
    if (typeof prop.pattern !== "string") return undefined;
    try {
      pattern = new RegExp(prop.pattern);
      patternSource = prop.pattern;
    } catch {
      return undefined;
    }
  }
  let format: StringFormat | undefined;
  if (prop.format !== undefined && prop.format !== null) {
    if (
      prop.format !== "email" &&
      prop.format !== "uri" &&
      prop.format !== "date" &&
      prop.format !== "date-time"
    )
      return undefined;
    format = prop.format;
  }
  return { minLength, maxLength, pattern, patternSource, format };
}

function matchesStringConstraints(
  value: string,
  constraints: StringConstraints,
): boolean {
  if (
    constraints.minLength !== undefined &&
    value.length < constraints.minLength
  )
    return false;
  if (
    constraints.maxLength !== undefined &&
    value.length > constraints.maxLength
  )
    return false;
  if (constraints.pattern !== undefined && !constraints.pattern.test(value))
    return false;
  if (
    constraints.format !== undefined &&
    !isValidStringFormat(value, constraints.format)
  )
    return false;
  return true;
}

function choicesFromEnumOptions(raw: unknown): Choice[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const parsed: { value: string; title: string; description?: string }[] = [];
  const counts = new Map<string, number>();
  for (const item of raw) {
    if (!isRecord(item)) return undefined;
    const option = item as unknown as EnumOption;
    if (typeof option.const !== "string" || typeof option.title !== "string")
      return undefined;
    const description = optionalString(option.description);
    parsed.push({
      value: option.const,
      title: option.title,
      ...(description === undefined ? {} : { description }),
    });
    counts.set(option.title, (counts.get(option.title) ?? 0) + 1);
  }
  return parsed.map((option) => ({
    value: option.value,
    label:
      (counts.get(option.title) ?? 0) > 1
        ? `${option.title} (${option.value})`
        : option.title,
    ...(option.description === undefined
      ? {}
      : { description: option.description }),
  }));
}

function choicesFromStringEnum(raw: unknown): Choice[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: Choice[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return undefined;
    out.push({ value: item, label: item });
  }
  return out;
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

function parseBooleanWord(raw: string): boolean | undefined {
  const word = raw.trim().toLowerCase();
  if (AFFIRMATIVE.has(word)) return true;
  if (NEGATIVE.has(word)) return false;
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
  return parseBooleanWord(response.text);
}

function stringHint(
  constraints: StringConstraints,
  defaultValue: string | undefined,
): string | undefined {
  const parts: string[] = [];
  if (constraints.format !== undefined)
    parts.push(`format: ${constraints.format}`);
  if (constraints.minLength !== undefined)
    parts.push(`min length: ${constraints.minLength}`);
  if (constraints.maxLength !== undefined)
    parts.push(`max length: ${constraints.maxLength}`);
  if (constraints.patternSource !== undefined)
    parts.push(`pattern: ${constraints.patternSource}`);
  if (defaultValue !== undefined) parts.push(`default: ${defaultValue}`);
  return parts.length === 0 ? undefined : parts.join(", ");
}

function numberHint(
  kind: "number" | "integer",
  min: number | undefined,
  max: number | undefined,
  defaultValue: number | undefined,
): string | undefined {
  const parts: string[] = [kind === "integer" ? "integer" : "number"];
  if (min !== undefined) parts.push(`min: ${min}`);
  if (max !== undefined) parts.push(`max: ${max}`);
  if (defaultValue !== undefined) parts.push(`default: ${defaultValue}`);
  return parts.join(", ");
}

function headerFor(
  message: string,
  schema: ElicitationSchema,
  key: string,
  prop: Record<string, unknown>,
  multiField: boolean,
  isBoolean: boolean,
): { prompt: string; baseContext: (string | undefined)[] } {
  const trimmedMessage = message.trim();
  const schemaTitle = optionalString(schema.title);
  const schemaDesc = optionalString(schema.description);
  const propTitle = optionalString(prop.title);
  const propDesc = optionalString(prop.description);
  if (!multiField) {
    const prompt = trimmedMessage || propTitle || key;
    const redundantConfirmTitle =
      isBoolean && propTitle?.toLowerCase() === "confirm";
    return {
      prompt,
      baseContext: [
        schemaTitle,
        schemaDesc,
        redundantConfirmTitle ? undefined : propTitle,
        propDesc,
      ],
    };
  }
  const label = propTitle || key;
  const lines = trimmedMessage === "" ? [] : trimmedMessage.split(/\r?\n/);
  const headline = lines[0]?.trim() ?? "";
  const prompt = headline !== "" ? `${headline} — ${label}` : label;
  return {
    prompt,
    baseContext: [
      lines.length > 1 ? trimmedMessage : undefined,
      schemaDesc,
      propDesc,
    ],
  };
}

function stepForProperty(
  message: string,
  schema: ElicitationSchema,
  key: string,
  rawProp: ElicitationPropertySchema,
  multiField: boolean,
): ElicitationStep | undefined {
  if (!isRecord(rawProp)) return undefined;
  const prop = rawProp as Record<string, unknown>;
  const propType = prop.type;
  const { prompt, baseContext } = headerFor(
    message,
    schema,
    key,
    prop,
    multiField,
    propType === "boolean",
  );

  switch (propType) {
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
      const constraints = compileStringConstraints(prop);
      if (constraints === undefined) return undefined;
      const isEnum = Array.isArray(prop.oneOf) || Array.isArray(prop.enum);
      if (isEnum) {
        const choices = Array.isArray(prop.oneOf)
          ? choicesFromEnumOptions(prop.oneOf)
          : choicesFromStringEnum(prop.enum);
        if (choices === undefined) return undefined;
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
            if (!matchesStringConstraints(matched.value, constraints))
              return DECLINED;
            return { ok: true, value: matched.value };
          },
        };
      }
      const defaultValue = optionalString(prop.default);
      const context = uniqueContext(prompt, [
        ...baseContext,
        stringHint(constraints, defaultValue),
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
          const value = constraints.format === undefined ? raw : raw.trim();
          if (!matchesStringConstraints(value, constraints)) return DECLINED;
          return { ok: true, value };
        },
      };
    }

    case "array": {
      if (!isRecord(prop.items)) return undefined;
      const items = prop.items;
      const choices = Array.isArray(items.anyOf)
        ? choicesFromEnumOptions(items.anyOf)
        : Array.isArray(items.oneOf)
          ? choicesFromEnumOptions(items.oneOf)
          : items.type === "string" && Array.isArray(items.enum)
            ? choicesFromStringEnum(items.enum)
            : undefined;
      if (choices === undefined) return undefined;
      const minItems = optionalNumber(prop.minItems);
      const maxItems = optionalNumber(prop.maxItems);
      if (
        (minItems !== undefined &&
          maxItems !== undefined &&
          minItems > maxItems) ||
        (minItems !== undefined && minItems > choices.length)
      )
        return undefined;
      const hints: string[] = [];
      if (minItems !== undefined) hints.push(`min selections: ${minItems}`);
      if (maxItems !== undefined) hints.push(`max selections: ${maxItems}`);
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
          if (minItems !== undefined && values.length < minItems)
            return DECLINED;
          if (maxItems !== undefined && values.length > maxItems)
            return DECLINED;
          return { ok: true, value: values };
        },
      };
    }

    case "number":
    case "integer": {
      const min = optionalNumber(prop.minimum);
      const max = optionalNumber(prop.maximum);
      const exclusiveMin = optionalNumber(prop.exclusiveMinimum);
      const exclusiveMax = optionalNumber(prop.exclusiveMaximum);
      if (min !== undefined && max !== undefined && min > max) return undefined;
      const defaultValue = optionalNumber(prop.default);
      const context = uniqueContext(prompt, [
        ...baseContext,
        numberHint(propType, min, max, defaultValue),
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
          const trimmed = raw.trim();
          if (!DECIMAL_RE.test(trimmed)) return DECLINED;
          const parsed = Number(trimmed);
          if (!Number.isFinite(parsed)) return DECLINED;
          const value = Object.is(parsed, -0) ? 0 : parsed;
          if (propType === "integer" && !Number.isInteger(value))
            return DECLINED;
          if (min !== undefined && value < min) return DECLINED;
          if (max !== undefined && value > max) return DECLINED;
          if (exclusiveMin !== undefined && value <= exclusiveMin)
            return DECLINED;
          if (exclusiveMax !== undefined && value >= exclusiveMax)
            return DECLINED;
          return { ok: true, value };
        },
      };
    }

    default:
      return undefined;
  }
}

/** Translate an ACP `elicitation/create` request into sequential Eta `AskQuestion` steps. */
export function planElicitation(
  request: CreateElicitationRequest,
): ElicitationPlan {
  if (request.mode !== "form") return { ok: false, response: CANCELLED };
  const rawSchema = (request as { requestedSchema?: unknown }).requestedSchema;
  if (!isRecord(rawSchema)) return { ok: false, response: CANCELLED };
  const schema = rawSchema as ElicitationSchema;
  if (schema.type !== undefined && schema.type !== "object")
    return { ok: false, response: CANCELLED };
  if (schema.properties !== undefined && !isRecord(schema.properties))
    return { ok: false, response: CANCELLED };
  const properties = schema.properties ?? {};
  if (schema.required !== undefined && schema.required !== null) {
    if (!Array.isArray(schema.required))
      return { ok: false, response: CANCELLED };
    for (const name of schema.required) {
      if (typeof name !== "string" || !Object.hasOwn(properties, name))
        return { ok: false, response: CANCELLED };
    }
  }
  const entries = Object.entries(properties);
  if (entries.length === 0) {
    const prompt =
      request.message.trim() || optionalString(schema.title) || "Confirm?";
    const context = uniqueContext(prompt, [
      optionalString(schema.title),
      optionalString(schema.description),
    ]);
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
  const steps: ElicitationStep[] = [];
  for (const [key, prop] of entries) {
    const step = stepForProperty(
      request.message,
      schema,
      key,
      prop,
      multiField,
    );
    if (step === undefined) return { ok: false, response: CANCELLED };
    steps.push(step);
  }
  return { ok: true, steps };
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
