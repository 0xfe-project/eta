import type { ProviderHeaders } from "@eta/client-contracts";
import { uiText } from "../i18n";

/** RFC 7230 token: the header names the host accepts. */
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^\w`|~-]+$/;
export const MAX_PROVIDER_HEADERS = 32;
const MAX_HEADER_NAME_LENGTH = 128;
export const MAX_HEADER_VALUE_LENGTH = 8192;
export const MAX_PROVIDER_URL_LENGTH = 2_000;

export type UrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; reason: "empty" | "invalid" | "too_long" };

export function validateProviderUrl(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: false, reason: "empty" };
  if (trimmed.length > MAX_PROVIDER_URL_LENGTH)
    return { ok: false, reason: "too_long" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !parsed.hostname ||
    parsed.username.length > 0 ||
    parsed.password.length > 0
  ) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, url: trimmed };
}

export interface HeaderDraft {
  id: number;
  name: string;
  value: string;
}

export type HeaderValidationError =
  | { kind: "name_required"; rowId: number }
  | { kind: "invalid_name"; rowId: number; name: string }
  | { kind: "duplicate_name"; rowId: number; name: string }
  | { kind: "value_newline"; rowId: number; name: string }
  | { kind: "value_too_long"; rowId: number; name: string }
  | { kind: "too_many"; max: number };

export type HeadersBuildResult =
  | { ok: true; headers: ProviderHeaders | null }
  | { ok: false; error: HeaderValidationError };

/** Builds editable header rows from saved headers, or a single starter row when empty. */
export function draftsFromHeaders(
  headers: ProviderHeaders | undefined,
  nextId: () => number,
): HeaderDraft[] {
  const entries = Object.entries(headers ?? {});
  if (entries.length === 0) return [{ id: nextId(), name: "", value: "" }];
  return entries.map(([name, value]) => ({
    id: nextId(),
    name,
    value: value ?? "",
  }));
}

/**
 * Validates and converts header drafts into a `ProviderHeaders` map (or `null` when empty).
 * Empty values become `null` to suppress default transport headers (e.g. `User-Agent`).
 */
export function buildProviderHeaders(
  drafts: readonly HeaderDraft[],
): HeadersBuildResult {
  const entries: [string, string | null][] = [];
  const seen = new Set<string>();
  for (const draft of drafts) {
    const name = draft.name.trim();
    const rawValue = draft.value;
    if (name.length === 0 && rawValue.trim().length === 0) {
      if (/[\r\n]/.test(rawValue))
        return { ok: false, error: { kind: "name_required", rowId: draft.id } };
      continue;
    }
    if (name.length === 0)
      return { ok: false, error: { kind: "name_required", rowId: draft.id } };
    if (name.length > MAX_HEADER_NAME_LENGTH || !HEADER_NAME_PATTERN.test(name))
      return {
        ok: false,
        error: { kind: "invalid_name", rowId: draft.id, name },
      };
    const lower = name.toLowerCase();
    if (seen.has(lower))
      return {
        ok: false,
        error: { kind: "duplicate_name", rowId: draft.id, name },
      };
    seen.add(lower);
    if (/[\r\n]/.test(rawValue))
      return {
        ok: false,
        error: { kind: "value_newline", rowId: draft.id, name },
      };
    if (rawValue.length > MAX_HEADER_VALUE_LENGTH)
      return {
        ok: false,
        error: { kind: "value_too_long", rowId: draft.id, name },
      };
    const trimmedValue = rawValue.trim();
    entries.push([name, trimmedValue.length === 0 ? null : trimmedValue]);
    if (entries.length > MAX_PROVIDER_HEADERS)
      return {
        ok: false,
        error: { kind: "too_many", max: MAX_PROVIDER_HEADERS },
      };
  }
  return {
    ok: true,
    headers: entries.length > 0 ? Object.fromEntries(entries) : null,
  };
}

/** Summarises saved headers for the collapsed row; `null` values are marked omitted. */
export function formatHeadersSummary(
  headers: ProviderHeaders | undefined,
  labels: { none: string; suppressed: string },
): string {
  const entries = Object.entries(headers ?? {});
  if (entries.length === 0) return labels.none;
  return entries
    .map(([name, value]) =>
      value === null ? `${name} (${labels.suppressed})` : name,
    )
    .join(", ");
}

/** Why the custom headers cannot be saved, in the user's language. */
export function headerErrorText(error: HeaderValidationError): string {
  switch (error.kind) {
    case "name_required":
      return uiText("sourceHeaderNameRequired");
    case "invalid_name":
      return uiText("sourceHeaderInvalidName", { name: error.name });
    case "duplicate_name":
      return uiText("sourceHeaderDuplicate", { name: error.name });
    case "value_newline":
      return uiText("sourceHeaderValueNewline", { name: error.name });
    case "value_too_long":
      return uiText("sourceHeaderValueTooLong", { name: error.name });
    case "too_many":
      return uiText("sourceHeadersTooMany", { max: error.max });
  }
}
