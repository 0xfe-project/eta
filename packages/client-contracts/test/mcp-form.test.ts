import { describe, expect, it } from "xmas:test";
import {
  checkMcpDraft,
  emptyMcpDraft,
  mcpDraftOf,
  mcpNameTaken,
  mcpServerOf,
} from "../src/mcp-form";

describe("mcpDraftOf", () => {
  it("round-trips a stored command server", () => {
    const draft = mcpDraftOf({
      name: "demo",
      command: "npx",
      args: ["-y", "server"],
      env: { KEY: "value" },
      lifecycle: "keep-alive",
    });
    expect(draft).toEqual({
      name: "demo",
      transport: "command",
      url: "",
      command: "npx",
      args: "-y\nserver",
      env: "KEY=value",
      disabled: false,
    });
    // The fields the form does not edit stay out of what it sends.
    expect(mcpServerOf(draft)).toEqual({
      name: "demo",
      command: "npx",
      args: ["-y", "server"],
      env: { KEY: "value" },
    });
  });

  it("round-trips a stored url server", () => {
    const draft = mcpDraftOf({
      name: "remote",
      url: "https://example.com/mcp",
    });
    expect(draft.transport).toBe("url");
    expect(mcpServerOf(draft)).toEqual({
      name: "remote",
      url: "https://example.com/mcp",
    });
  });

  it("carries disabled, and nothing when it is off", () => {
    expect(
      mcpServerOf({
        ...emptyMcpDraft,
        name: "x",
        command: "x",
        disabled: true,
      }),
    ).toMatchObject({
      disabled: true,
    });
    expect(
      mcpServerOf({ ...emptyMcpDraft, name: "x", command: "x" }),
    ).not.toHaveProperty("disabled");
  });
});

describe("checkMcpDraft", () => {
  it("says what is missing and mistyped", () => {
    const result = checkMcpDraft(emptyMcpDraft);
    expect(result).toEqual({
      ok: false,
      problems: {
        name: { key: "errors.nameRequired" },
        command: { key: "errors.commandRequired" },
      },
    });
    expect(
      checkMcpDraft({ ...emptyMcpDraft, name: "a", transport: "url" }),
    ).toEqual({
      ok: false,
      problems: { url: { key: "errors.urlRequired" } },
    });
    expect(
      checkMcpDraft({
        ...emptyMcpDraft,
        name: "a",
        url: "ftp://example.com",
        transport: "url",
      }),
    ).toEqual({
      ok: false,
      problems: { url: { key: "errors.urlInvalid" } },
    });
    expect(
      checkMcpDraft({ ...emptyMcpDraft, name: "a", command: "x", env: "KEY" }),
    ).toEqual({
      ok: false,
      problems: { env: { key: "errors.env.noEquals", line: 1 } },
    });
  });

  it("accepts a sound draft", () => {
    expect(
      checkMcpDraft({
        ...emptyMcpDraft,
        name: " demo ",
        command: " npx ",
        args: "-y\nx",
        env: "A=1",
      }),
    ).toEqual({
      ok: true,
      server: {
        name: "demo",
        command: "npx",
        args: ["-y", "x"],
        env: { A: "1" },
      },
    });
  });
});

describe("mcpNameTaken", () => {
  it("flags a name the same file has", () => {
    expect(mcpNameTaken("demo", ["demo", "other"])).toBe(true);
    expect(mcpNameTaken(" demo ", ["demo"])).toBe(true);
    expect(mcpNameTaken("new", ["demo"])).toBe(false);
    expect(mcpNameTaken("  ", ["demo"])).toBe(false);
  });
});
