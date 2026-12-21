/**
 * Unit tests for ACP `elicitation/create` (`mode: "form"`) schema mapping, response parsing,
 * validation/coercion, sequential execution, and cancel/decline handling.
 */
import type { CreateElicitationRequest } from "@agentclientprotocol/sdk";
import type { InboxResponse } from "@eta/client-contracts";
import type { AskPayload } from "@eta/core/session";
import type { RuntimeAsk } from "@eta/server";
import type {
  AskQuestion,
  ElicitationPlan,
  ElicitationStep,
} from "../src/elicitation";
import { describe, expect, it } from "vitest";
import {
  executeElicitationPlan,
  planElicitation,
  resolveElicitation,
  runElicitation,
} from "../src/elicitation";

function formRequest(
  message: string,
  requestedSchema: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): CreateElicitationRequest {
  return {
    mode: "form",
    sessionId: "s-1",
    message,
    requestedSchema,
    ...extra,
  } as CreateElicitationRequest;
}

describe("boolean confirmations (including OMP ctx.ui.confirm pattern)", () => {
  it("maps a boolean confirm schema to Confirm/Deny and accepts true/false", () => {
    const req = formRequest("Run `git push origin main`?", {
      type: "object",
      properties: {
        confirm: {
          type: "boolean",
          title: "Confirm",
          description: "Push commits to remote",
        },
      },
      required: ["confirm"],
    });
    const plan: ElicitationPlan = planElicitation(req);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const step: ElicitationStep = plan.steps[0]!;
    const question: AskQuestion = step.question;
    expect(step.key).toBe("confirm");
    // Redundant "Confirm" title is omitted from context for boolean fields.
    expect(question).toEqual({
      question: "Run `git push origin main`?",
      context: "Push commits to remote",
      options: ["Confirm", "Deny"],
      multi: false,
    });

    expect(
      resolveElicitation(req, [{ kind: "selection", selections: ["Confirm"] }]),
    ).toEqual({ action: "accept", content: { confirm: true } });
    expect(
      resolveElicitation(req, [{ kind: "selection", selections: ["Deny"] }]),
    ).toEqual({ action: "accept", content: { confirm: false } });
    expect(
      resolveElicitation(req, [{ kind: "freeform", text: "yes" }]),
    ).toEqual({ action: "accept", content: { confirm: true } });
    expect(resolveElicitation(req, [{ kind: "freeform", text: "no" }])).toEqual(
      { action: "accept", content: { confirm: false } },
    );
    expect(resolveElicitation(req, [{ kind: "none" }])).toEqual({
      action: "decline",
    });
    expect(
      resolveElicitation(req, [{ kind: "freeform", text: "maybe" }]),
    ).toEqual({ action: "decline" });
  });

  it("supports custom boolean property keys and empty object confirm schemas", () => {
    const keyed = formRequest("Allow force push?", {
      type: "object",
      properties: {
        allow: { type: "boolean", title: "Allow operation" },
      },
    });
    expect(
      resolveElicitation(keyed, [
        { kind: "selection", selections: ["Confirm"] },
      ]),
    ).toEqual({ action: "accept", content: { allow: true } });
    expect(
      resolveElicitation(keyed, [{ kind: "selection", selections: ["Deny"] }]),
    ).toEqual({ action: "accept", content: { allow: false } });

    const empty = formRequest("Continue deployment?", {
      type: "object",
      properties: {},
    });
    expect(
      resolveElicitation(empty, [
        { kind: "selection", selections: ["Confirm"] },
      ]),
    ).toEqual({
      action: "accept",
      content: {},
    });
    expect(
      resolveElicitation(empty, [{ kind: "selection", selections: ["Deny"] }]),
    ).toEqual({
      action: "decline",
    });
    expect(resolveElicitation(empty, [{ kind: "none" }])).toEqual({
      action: "decline",
    });
  });
});

describe("single-select and multi-select schemas", () => {
  it("maps string enum to single-select and accepts label/value/case-insensitive matches", () => {
    const req = formRequest("Pick a target environment", {
      type: "object",
      properties: {
        env: { type: "string", enum: ["staging", "production"] },
      },
    });
    const plan = planElicitation(req);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.steps[0]!.question).toMatchObject({
      options: ["staging", "production"],
      multi: false,
    });
    expect(
      resolveElicitation(req, [{ kind: "selection", selections: ["staging"] }]),
    ).toEqual({ action: "accept", content: { env: "staging" } });
    expect(
      resolveElicitation(req, [{ kind: "freeform", text: "PRODUCTION" }]),
    ).toEqual({ action: "accept", content: { env: "production" } });
    expect(
      resolveElicitation(req, [{ kind: "selection", selections: ["unknown"] }]),
    ).toEqual({ action: "decline" });
  });

  it("maps titled oneOf with descriptions and disambiguates duplicate titles", () => {
    const req = formRequest("Choose a region", {
      type: "object",
      properties: {
        region: {
          type: "string",
          oneOf: [
            { const: "us-east-1", title: "US", description: "Virginia" },
            { const: "us-west-2", title: "US", description: "Oregon" },
            { const: "eu-central-1", title: "EU", description: "Frankfurt" },
          ],
        },
      },
    });
    const plan = planElicitation(req);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.steps[0]!.question.options).toEqual([
      "US (us-east-1)",
      "US (us-west-2)",
      "EU",
    ]);
    expect(plan.steps[0]!.question.context).toContain(
      "- US (us-east-1): Virginia",
    );
    expect(plan.steps[0]!.question.context).toContain("- EU: Frankfurt");

    expect(
      resolveElicitation(req, [{ kind: "selection", selections: ["EU"] }]),
    ).toEqual({ action: "accept", content: { region: "eu-central-1" } });
    expect(
      resolveElicitation(req, [
        { kind: "selection", selections: ["US (us-west-2)"] },
      ]),
    ).toEqual({ action: "accept", content: { region: "us-west-2" } });
    expect(
      resolveElicitation(req, [{ kind: "freeform", text: "us-east-1" }]),
    ).toEqual({ action: "accept", content: { region: "us-east-1" } });
    // Ambiguous freeform title does not match.
    expect(resolveElicitation(req, [{ kind: "freeform", text: "US" }])).toEqual(
      { action: "decline" },
    );
  });

  it("maps multi-select array (items.enum and items.anyOf) with minItems/maxItems and deduplication", () => {
    const enumReq = formRequest("Select checks", {
      type: "object",
      properties: {
        checks: {
          type: "array",
          minItems: 1,
          maxItems: 2,
          items: { type: "string", enum: ["lint", "typecheck", "test"] },
        },
      },
    });
    const plan = planElicitation(enumReq);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.steps[0]!.question).toMatchObject({
      options: ["lint", "typecheck", "test"],
      multi: true,
    });
    expect(
      resolveElicitation(enumReq, [
        { kind: "selection", selections: ["lint", "test", "lint"] },
      ]),
    ).toEqual({ action: "accept", content: { checks: ["lint", "test"] } });
    expect(
      resolveElicitation(enumReq, [
        { kind: "freeform", text: "lint, typecheck" },
      ]),
    ).toEqual({ action: "accept", content: { checks: ["lint", "typecheck"] } });
    expect(
      resolveElicitation(enumReq, [
        { kind: "selection", selections: ["lint", "typecheck", "test"] },
      ]),
    ).toEqual({ action: "decline" });
    expect(
      resolveElicitation(enumReq, [
        { kind: "selection", selections: ["bogus"] },
      ]),
    ).toEqual({ action: "decline" });

    const anyOfReq = formRequest("Pick scopes", {
      type: "object",
      properties: {
        scopes: {
          type: "array",
          items: {
            anyOf: [
              { const: "read:repo", title: "Read repos" },
              { const: "write:pr", title: "Write PRs" },
            ],
          },
        },
      },
    });
    expect(
      resolveElicitation(anyOfReq, [
        { kind: "selection", selections: ["Read repos", "Write PRs"] },
      ]),
    ).toEqual({
      action: "accept",
      content: { scopes: ["read:repo", "write:pr"] },
    });

    // Impossible minItems is cancelled at plan time.
    const impossible = formRequest("Pick too many", {
      type: "object",
      properties: {
        tags: {
          type: "array",
          minItems: 3,
          items: { type: "string", enum: ["a", "b"] },
        },
      },
    });
    expect(planElicitation(impossible)).toEqual({
      ok: false,
      response: { action: "cancel" },
    });
  });
});

describe("free-text string, number, and integer validation", () => {
  it("validates string minLength, maxLength, pattern, and formats", () => {
    const emailReq = formRequest("Enter email", {
      type: "object",
      properties: {
        email: { type: "string", format: "email", minLength: 5, maxLength: 50 },
      },
    });
    const plan = planElicitation(emailReq);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.steps[0]!.question.options).toBeUndefined();
    expect(plan.steps[0]!.question.multi).toBeUndefined();

    expect(
      resolveElicitation(emailReq, [{ kind: "freeform", text: " a@b.co " }]),
    ).toEqual({ action: "accept", content: { email: "a@b.co" } });
    expect(
      resolveElicitation(emailReq, [
        { kind: "freeform", text: "not-an-email" },
      ]),
    ).toEqual({ action: "decline" });

    const uriReq = formRequest("Enter URL", {
      type: "object",
      properties: { url: { type: "string", format: "uri" } },
    });
    expect(
      resolveElicitation(uriReq, [
        { kind: "freeform", text: "https://example.com/a" },
      ]),
    ).toEqual({ action: "accept", content: { url: "https://example.com/a" } });
    expect(
      resolveElicitation(uriReq, [{ kind: "freeform", text: "just words" }]),
    ).toEqual({ action: "decline" });

    const dateReq = formRequest("Enter date", {
      type: "object",
      properties: { day: { type: "string", format: "date" } },
    });
    expect(
      resolveElicitation(dateReq, [{ kind: "freeform", text: "2026-02-28" }]),
    ).toEqual({ action: "accept", content: { day: "2026-02-28" } });
    expect(
      resolveElicitation(dateReq, [{ kind: "freeform", text: "2026-02-30" }]),
    ).toEqual({ action: "decline" });

    const dtReq = formRequest("Enter timestamp", {
      type: "object",
      properties: { at: { type: "string", format: "date-time" } },
    });
    expect(
      resolveElicitation(dtReq, [
        { kind: "freeform", text: "2026-05-01T12:30:00Z" },
      ]),
    ).toEqual({ action: "accept", content: { at: "2026-05-01T12:30:00Z" } });
    expect(
      resolveElicitation(dtReq, [
        { kind: "freeform", text: "2026-05-01 12:30:00" },
      ]),
    ).toEqual({ action: "decline" });

    const patReq = formRequest("Enter branch", {
      type: "object",
      properties: {
        branch: { type: "string", pattern: "^[a-z]+/[a-z0-9-]+$" },
      },
    });
    expect(
      resolveElicitation(patReq, [{ kind: "freeform", text: "feat/test-1" }]),
    ).toEqual({ action: "accept", content: { branch: "feat/test-1" } });
    expect(
      resolveElicitation(patReq, [{ kind: "freeform", text: "BAD BRANCH" }]),
    ).toEqual({ action: "decline" });

    const badRegex = formRequest("Broken", {
      type: "object",
      properties: { x: { type: "string", pattern: "[unclosed" } },
    });
    expect(planElicitation(badRegex)).toEqual({
      ok: false,
      response: { action: "cancel" },
    });
  });

  it("coerces strict decimals for number and enforces integers and bounds", () => {
    const numReq = formRequest("Threshold", {
      type: "object",
      properties: {
        ratio: { type: "number", minimum: 0, maximum: 1 },
      },
    });
    expect(
      resolveElicitation(numReq, [{ kind: "freeform", text: "0.75" }]),
    ).toEqual({ action: "accept", content: { ratio: 0.75 } });
    expect(
      resolveElicitation(numReq, [{ kind: "freeform", text: "-0" }]),
    ).toEqual({ action: "accept", content: { ratio: 0 } });
    for (const bad of ["", "   ", "abc", "0x10", "1.5", "-0.1", "NaN"]) {
      expect(
        resolveElicitation(numReq, [{ kind: "freeform", text: bad }]),
      ).toEqual({ action: "decline" });
    }

    const intReq = formRequest("Retries", {
      type: "object",
      properties: {
        retries: { type: "integer", minimum: 1, maximum: 5 },
      },
    });
    expect(
      resolveElicitation(intReq, [{ kind: "freeform", text: "3" }]),
    ).toEqual({ action: "accept", content: { retries: 3 } });
    expect(
      resolveElicitation(intReq, [{ kind: "freeform", text: "3.14" }]),
    ).toEqual({ action: "decline" });
    expect(
      resolveElicitation(intReq, [{ kind: "freeform", text: "0" }]),
    ).toEqual({ action: "decline" });
  });
});

describe("multi-field sequential execution and failure modes", () => {
  it("asks multi-field forms sequentially, aggregates content, and short-circuits on decline or abort", async () => {
    const req = formRequest("Deploy settings\nProvide details below.", {
      type: "object",
      properties: {
        env: { type: "string", title: "Environment", enum: ["dev", "prod"] },
        replicas: { type: "integer", title: "Replicas", minimum: 1 },
      },
      required: ["env", "replicas"],
    });
    const asked: AskPayload[] = [];
    const answers: InboxResponse[] = [
      { kind: "selection", selections: ["prod"] },
      { kind: "freeform", text: "4" },
    ];
    const ask: RuntimeAsk = {
      ask: async (payload) => {
        asked.push(payload);
        return answers[asked.length - 1]!;
      },
    };
    const plan = planElicitation(req);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(
      await executeElicitationPlan(plan.steps, ask, { questionIdPrefix: "q" }),
    ).toEqual({
      action: "accept",
      content: { env: "prod", replicas: 4 },
    });
    expect(asked.map((item) => item.questionId)).toEqual(["q:0", "q:1"]);
    expect(asked[0]!.question).toBe("Deploy settings — Environment");
    expect(asked[0]!.context).toContain("Provide details below.");

    // Decline on first field never asks the second.
    const declinedAsked: AskPayload[] = [];
    const decliningAsk: RuntimeAsk = {
      ask: async (payload) => {
        declinedAsked.push(payload);
        return { kind: "none" };
      },
    };
    expect(await runElicitation(req, decliningAsk)).toEqual({
      action: "decline",
    });
    expect(declinedAsked).toHaveLength(1);

    // Abort mid-flight returns cancel without asking subsequent fields.
    const controller = new AbortController();
    const abortedAsked: AskPayload[] = [];
    const abortingAsk: RuntimeAsk = {
      ask: async (payload) => {
        abortedAsked.push(payload);
        controller.abort();
        return { kind: "selection", selections: ["prod"] };
      },
    };
    expect(
      await runElicitation(req, abortingAsk, { signal: controller.signal }),
    ).toEqual({ action: "cancel" });
    expect(abortedAsked).toHaveLength(1);
  });

  it("immediately cancels unsupported modes, invalid schemas, missing ask channel, and pre-aborted signals", async () => {
    const urlReq = {
      mode: "url",
      sessionId: "s-1",
      elicitationId: "e-1",
      message: "Sign in",
      url: "https://example.com/auth",
    } as CreateElicitationRequest;
    expect(planElicitation(urlReq)).toEqual({
      ok: false,
      response: { action: "cancel" },
    });

    const customMode = {
      mode: "_custom",
      sessionId: "s-1",
      message: "Custom",
    } as CreateElicitationRequest;
    expect(planElicitation(customMode)).toEqual({
      ok: false,
      response: { action: "cancel" },
    });

    const nestedObject = formRequest("Nested", {
      type: "object",
      properties: { inner: { type: "object" } },
    });
    expect(planElicitation(nestedObject)).toEqual({
      ok: false,
      response: { action: "cancel" },
    });

    const missingRequired = formRequest("Missing", {
      type: "object",
      properties: { a: { type: "string" } },
      required: ["b"],
    });
    expect(planElicitation(missingRequired)).toEqual({
      ok: false,
      response: { action: "cancel" },
    });

    const valid = formRequest("Confirm?", {
      type: "object",
      properties: { confirm: { type: "boolean" } },
    });
    expect(await runElicitation(valid, undefined)).toEqual({
      action: "cancel",
    });

    const controller = new AbortController();
    controller.abort();
    const neverAsk: RuntimeAsk = {
      ask: async () => {
        throw new Error("must not be called");
      },
    };
    expect(
      await runElicitation(valid, neverAsk, { signal: controller.signal }),
    ).toEqual({ action: "cancel" });
  });
});
