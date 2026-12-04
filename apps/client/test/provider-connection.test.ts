import { expect, test } from "nsh/test";
import {
  buildProviderHeaders,
  draftsFromHeaders,
  formatHeadersSummary,
  MAX_HEADER_VALUE_LENGTH,
  MAX_PROVIDER_HEADERS,
  MAX_PROVIDER_URL_LENGTH,
  validateProviderUrl,
} from "../src/pages/settings/models/provider-connection";

test("validateProviderUrl accepts http(s) URLs and trims surrounding spaces", () => {
  expect(validateProviderUrl("  https://api.example.com/v1  ")).toEqual({
    ok: true,
    url: "https://api.example.com/v1",
  });
  expect(validateProviderUrl("http://127.0.0.1:11434/v1")).toEqual({
    ok: true,
    url: "http://127.0.0.1:11434/v1",
  });
});

test("validateProviderUrl rejects empty, non-http schemes, embedded credentials, and overly long URLs", () => {
  expect(validateProviderUrl("   ")).toEqual({ ok: false, reason: "empty" });
  expect(validateProviderUrl("ftp://example.com/v1")).toEqual({
    ok: false,
    reason: "invalid",
  });
  expect(validateProviderUrl("javascript:alert(1)")).toEqual({
    ok: false,
    reason: "invalid",
  });
  expect(validateProviderUrl("example.com/v1")).toEqual({
    ok: false,
    reason: "invalid",
  });
  expect(validateProviderUrl("https://user:pass@example.com/v1")).toEqual({
    ok: false,
    reason: "invalid",
  });
  expect(
    validateProviderUrl(
      `https://example.com/${"a".repeat(MAX_PROVIDER_URL_LENGTH)}`,
    ),
  ).toEqual({ ok: false, reason: "too_long" });
});

test("buildProviderHeaders builds headers, maps empty values to null suppression, and returns null when empty", () => {
  expect(
    buildProviderHeaders([
      { id: 1, name: "  X-Team ", value: " core " },
      { id: 2, name: "User-Agent", value: "" },
      { id: 3, name: "X-Blanks", value: "   " },
      { id: 4, name: "", value: "" },
    ]),
  ).toEqual({
    ok: true,
    headers: {
      "X-Team": "core",
      "User-Agent": null,
      "X-Blanks": null,
    },
  });

  expect(buildProviderHeaders([])).toEqual({ ok: true, headers: null });
  expect(buildProviderHeaders([{ id: 1, name: " ", value: " " }])).toEqual({
    ok: true,
    headers: null,
  });
});

test("buildProviderHeaders rejects missing names, invalid token chars, duplicates, newlines, long values, and >32 entries", () => {
  expect(buildProviderHeaders([{ id: 1, name: "", value: "secret" }])).toEqual({
    ok: false,
    error: { kind: "name_required", rowId: 1 },
  });

  expect(
    buildProviderHeaders([{ id: 2, name: "Bad Header", value: "x" }]),
  ).toEqual({
    ok: false,
    error: { kind: "invalid_name", rowId: 2, name: "Bad Header" },
  });

  expect(buildProviderHeaders([{ id: 3, name: "X-Key:", value: "x" }])).toEqual(
    {
      ok: false,
      error: { kind: "invalid_name", rowId: 3, name: "X-Key:" },
    },
  );

  expect(
    buildProviderHeaders([
      { id: 1, name: "X-Key", value: "one" },
      { id: 2, name: "x-key", value: "two" },
    ]),
  ).toEqual({
    ok: false,
    error: { kind: "duplicate_name", rowId: 2, name: "x-key" },
  });

  expect(
    buildProviderHeaders([{ id: 4, name: "X-Test", value: "a\r\nb" }]),
  ).toEqual({
    ok: false,
    error: { kind: "value_newline", rowId: 4, name: "X-Test" },
  });

  expect(
    buildProviderHeaders([{ id: 5, name: "X-Test", value: "\n" }]),
  ).toEqual({
    ok: false,
    error: { kind: "value_newline", rowId: 5, name: "X-Test" },
  });

  expect(
    buildProviderHeaders([
      {
        id: 6,
        name: "X-Long",
        value: "a".repeat(MAX_HEADER_VALUE_LENGTH + 1),
      },
    ]),
  ).toEqual({
    ok: false,
    error: { kind: "value_too_long", rowId: 6, name: "X-Long" },
  });

  const many = Array.from({ length: MAX_PROVIDER_HEADERS + 1 }, (_, i) => ({
    id: i + 1,
    name: `X-Header-${i}`,
    value: "ok",
  }));
  expect(buildProviderHeaders(many)).toEqual({
    ok: false,
    error: { kind: "too_many", max: MAX_PROVIDER_HEADERS },
  });
});

test("draftsFromHeaders and formatHeadersSummary handle empty and suppressed entries", () => {
  let next = 1;
  expect(draftsFromHeaders(undefined, () => next++)).toEqual([
    { id: 1, name: "", value: "" },
  ]);
  expect(
    draftsFromHeaders({ "X-Team": "core", "User-Agent": null }, () => next++),
  ).toEqual([
    { id: 2, name: "X-Team", value: "core" },
    { id: 3, name: "User-Agent", value: "" },
  ]);

  expect(
    formatHeadersSummary(undefined, { none: "None", suppressed: "omitted" }),
  ).toBe("None");
  expect(
    formatHeadersSummary(
      { "X-Team": "core", "User-Agent": null },
      { none: "None", suppressed: "omitted" },
    ),
  ).toBe("X-Team, User-Agent (omitted)");
});
