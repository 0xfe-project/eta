import type { PermissionOption } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import {
  ACP_PERMISSION_QUESTION_PREFIX,
  buildPermissionAsk,
  CANCELLED_PERMISSION,
  isNonInteractiveConfirmBlock,
  NON_INTERACTIVE_CONFIRM_GUIDANCE,
  PERMISSION_ALLOW_ONCE,
  PERMISSION_DENY,
  resolvePermissionAnswer,
  selectPermissionOptions,
} from "../src/permissions";

describe("selectPermissionOptions", () => {
  it("binds strictly to allow_once and reject_once regardless of order or duplicate display names", () => {
    const options: PermissionOption[] = [
      { optionId: "persist", name: "Continue", kind: "allow_always" },
      { optionId: "no:4", name: "Continue", kind: "reject_once" },
      { optionId: "ok:7", name: "Continue", kind: "allow_once" },
      { optionId: "never", name: "Never", kind: "reject_always" },
    ];
    const result = selectPermissionOptions(options);
    expect(result).toEqual({
      ok: true,
      bound: {
        allowChoices: [
          {
            label: PERMISSION_ALLOW_ONCE,
            option: { optionId: "ok:7", name: "Continue", kind: "allow_once" },
          },
        ],
        rejectOnce: { optionId: "no:4", name: "Continue", kind: "reject_once" },
      },
    });
  });

  it("binds multiple allow_once options individually when names are distinct, and refuses to guess when names conflict or are blank", () => {
    const distinct: PermissionOption[] = [
      { optionId: "allow-ro", name: "Read only", kind: "allow_once" },
      { optionId: "allow-net", name: "With network", kind: "allow_once" },
      { optionId: "deny-1", name: "Deny once", kind: "reject_once" },
      { optionId: "deny-2", name: "Deny alt", kind: "reject_once" },
    ];
    const okResult = selectPermissionOptions(distinct);
    expect(okResult).toEqual({
      ok: true,
      bound: {
        allowChoices: [
          {
            label: `${PERMISSION_ALLOW_ONCE}: Read only`,
            option: {
              optionId: "allow-ro",
              name: "Read only",
              kind: "allow_once",
            },
          },
          {
            label: `${PERMISSION_ALLOW_ONCE}: With network`,
            option: {
              optionId: "allow-net",
              name: "With network",
              kind: "allow_once",
            },
          },
        ],
        // Multiple reject_once options are ambiguous -> undefined (Deny falls back to cancelled).
        rejectOnce: undefined,
      },
    });

    for (const ambiguous of [
      [
        { optionId: "a1", name: "Continue", kind: "allow_once" },
        { optionId: "a2", name: "continue", kind: "allow_once" },
      ],
      [
        { optionId: "a1", name: "Read only", kind: "allow_once" },
        { optionId: "a2", name: "   ", kind: "allow_once" },
      ],
    ] as PermissionOption[][]) {
      const rejected = selectPermissionOptions(ambiguous);
      expect(rejected.ok).toBe(false);
      if (!rejected.ok) expect(rejected.reason).toContain("refusing to guess");
    }
  });

  it("refuses to escalate to allow_always when allow_once is missing", () => {
    for (const options of [
      [{ optionId: "persist", name: "Always allow", kind: "allow_always" }],
      [
        { optionId: "persist", name: "Always allow", kind: "allow_always" },
        { optionId: "no:4", name: "Reject", kind: "reject_once" },
      ],
    ] as PermissionOption[][]) {
      const result = selectPermissionOptions(options);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toContain("allow_once");
        expect(result.reason).toContain("allow_always");
      }
    }
  });

  it("rejects empty, reject-only, missing-id, and duplicate optionId lists", () => {
    for (const options of [
      [],
      [{ optionId: "no:4", name: "Reject", kind: "reject_once" }],
      [{ optionId: "never", name: "Reject always", kind: "reject_always" }],
      [{ optionId: "", name: "Allow", kind: "allow_once" }],
      [
        { optionId: "dup", name: "Allow", kind: "allow_once" },
        { optionId: "dup", name: "Always", kind: "allow_always" },
      ],
      [
        { optionId: "dup", name: "Allow", kind: "allow_once" },
        { optionId: "dup", name: "Reject", kind: "reject_once" },
      ],
    ] as PermissionOption[][]) {
      expect(selectPermissionOptions(options).ok).toBe(false);
    }
  });
});

describe("buildPermissionAsk", () => {
  it("builds a trusted single-select ask with sanitized summary and one-time scope", () => {
    const ask = buildPermissionAsk(
      `${ACP_PERMISSION_QUESTION_PREFIX}req-1`,
      "Fake Agent",
      {
        toolCallId: "t-1",
        title: "Write\nout.txt",
        kind: "edit",
        locations: [{ path: "src/app.ts", line: 42 }],
        rawInput: { path: "src/app.ts", bytes: 12 },
      },
    );
    expect(ask).toMatchObject({
      questionId: `${ACP_PERMISSION_QUESTION_PREFIX}req-1`,
      question: 'Allow Fake Agent to run "Write out.txt" once?',
      options: [PERMISSION_ALLOW_ONCE, PERMISSION_DENY],
      multi: false,
    });
    expect(ask.context).toContain("Action kind: edit");
    expect(ask.context).toContain("Target: src/app.ts:42");
    expect(ask.context).toContain("this single request only");
  });
});

describe("resolvePermissionAnswer", () => {
  const withReject = {
    allowChoices: [
      {
        label: PERMISSION_ALLOW_ONCE,
        option: {
          optionId: "ok:7",
          name: "Allow",
          kind: "allow_once" as const,
        },
      },
    ],
    rejectOnce: {
      optionId: "no:4",
      name: "Deny",
      kind: "reject_once" as const,
    },
  };
  const withoutReject = {
    allowChoices: withReject.allowChoices,
    rejectOnce: undefined,
  };
  const multiAllow = {
    allowChoices: [
      {
        label: `${PERMISSION_ALLOW_ONCE}: Read only`,
        option: {
          optionId: "allow-ro",
          name: "Read only",
          kind: "allow_once" as const,
        },
      },
      {
        label: `${PERMISSION_ALLOW_ONCE}: With network`,
        option: {
          optionId: "allow-net",
          name: "With network",
          kind: "allow_once" as const,
        },
      },
    ],
    rejectOnce: undefined,
  };

  it("grants only on exact single Allow once selection", () => {
    expect(
      resolvePermissionAnswer(
        { kind: "selection", selections: [PERMISSION_ALLOW_ONCE] },
        withReject,
      ),
    ).toEqual({
      response: { outcome: { outcome: "selected", optionId: "ok:7" } },
      allowed: true,
    });
  });

  it("binds multi allow_once selections to their exact optionId and rejects bare Allow once", () => {
    expect(
      resolvePermissionAnswer(
        {
          kind: "selection",
          selections: [`${PERMISSION_ALLOW_ONCE}: With network`],
        },
        multiAllow,
      ),
    ).toEqual({
      response: { outcome: { outcome: "selected", optionId: "allow-net" } },
      allowed: true,
    });
    expect(
      resolvePermissionAnswer(
        { kind: "selection", selections: [PERMISSION_ALLOW_ONCE] },
        multiAllow,
      ),
    ).toMatchObject({
      response: CANCELLED_PERMISSION,
      allowed: false,
    });
  });

  it("maps Deny to reject_once optionId when present, or cancelled when absent", () => {
    expect(
      resolvePermissionAnswer(
        { kind: "selection", selections: [PERMISSION_DENY] },
        withReject,
      ),
    ).toMatchObject({
      response: { outcome: { outcome: "selected", optionId: "no:4" } },
      allowed: false,
    });
    expect(
      resolvePermissionAnswer(
        { kind: "selection", selections: [PERMISSION_DENY] },
        withoutReject,
      ),
    ).toMatchObject({
      response: CANCELLED_PERMISSION,
      allowed: false,
    });
  });

  it("never grants on freeform, case variants, raw optionIds, kinds, multi-select, or none", () => {
    for (const bad of [
      { kind: "none" as const },
      { kind: "freeform" as const, text: "Allow once" },
      { kind: "freeform" as const, text: "allow" },
      { kind: "selection" as const, selections: ["allow once"] },
      { kind: "selection" as const, selections: ["ALLOW ONCE"] },
      { kind: "selection" as const, selections: ["ok:7"] },
      { kind: "selection" as const, selections: ["allow_once"] },
      { kind: "selection" as const, selections: ["persist"] },
      {
        kind: "selection" as const,
        selections: [PERMISSION_ALLOW_ONCE, PERMISSION_DENY],
      },
      { kind: "selection" as const, selections: [] },
    ]) {
      const resolved = resolvePermissionAnswer(bad, withReject);
      expect(resolved.allowed).toBe(false);
      expect(resolved.response).toEqual(CANCELLED_PERMISSION);
    }
  });
});

describe("isNonInteractiveConfirmBlock", () => {
  it("matches explicit non-interactive confirmation errors without false positives on ordinary errors", () => {
    expect(
      isNonInteractiveConfirmBlock(
        'Eval prelude "deploy" requires approval but no interactive UI is available.',
      ),
    ).toBe(true);
    expect(
      isNonInteractiveConfirmBlock(
        "Operation aborted: ctx.ui.confirm returned false in non-interactive mode.",
      ),
    ).toBe(true);
    expect(
      isNonInteractiveConfirmBlock(
        "Hook requires interactive confirmation before continuing.",
      ),
    ).toBe(true);
    expect(
      isNonInteractiveConfirmBlock(
        "Confirmation required, but running in non-interactive terminal.",
      ),
    ).toBe(true);
    expect(
      isNonInteractiveConfirmBlock("Approval required but stdin is not a TTY"),
    ).toBe(true);
    expect(isNonInteractiveConfirmBlock("非交互环境无法请求用户确认")).toBe(
      true,
    );
    expect(isNonInteractiveConfirmBlock("工具需要交互确认，本次未执行")).toBe(
      true,
    );

    // Non-confirmation non-interactive errors and bare runtime errors must NOT false-positive.
    expect(
      isNonInteractiveConfirmBlock(
        "TypeError: ctx.ui.confirm is not a function",
      ),
    ).toBe(false);
    expect(
      isNonInteractiveConfirmBlock("stdin is not a TTY; skipping color output"),
    ).toBe(false);
    expect(isNonInteractiveConfirmBlock("非交互模式不支持彩色输出")).toBe(
      false,
    );
    expect(
      isNonInteractiveConfirmBlock("non-interactive output format unsupported"),
    ).toBe(false);
    expect(
      isNonInteractiveConfirmBlock("non-interactive shell exited with code 1"),
    ).toBe(false);
    expect(
      isNonInteractiveConfirmBlock("Theme editor requires interactive UI"),
    ).toBe(false);
    expect(
      isNonInteractiveConfirmBlock("ENOENT: no such file or directory"),
    ).toBe(false);
    expect(
      isNonInteractiveConfirmBlock("EACCES: permission denied, open '/etc/x'"),
    ).toBe(false);
    expect(isNonInteractiveConfirmBlock("Command exited with code 1")).toBe(
      false,
    );
    expect(isNonInteractiveConfirmBlock("")).toBe(false);

    // Guidance copy must stay agent-neutral and never reference a specific agent's internal API.
    expect(NON_INTERACTIVE_CONFIRM_GUIDANCE).not.toMatch(
      /ctx\.ui\.confirm|\bomp\b/i,
    );
  });
});
