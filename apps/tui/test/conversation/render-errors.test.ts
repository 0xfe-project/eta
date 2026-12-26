import type { TranscriptItem } from "../../src/ext/conversation/contract";
import { describe, expect, it } from "vitest";
import { renderItem } from "../../src/ext/conversation/render";
import { testConfig } from "../ui-support/config";

type Kind = "failed" | "run-error" | "stopped";

function draw(
  text: string,
  options: {
    kind?: Kind;
    expanded?: boolean;
    width?: number;
    retry?: boolean;
  } = {},
) {
  const kind = options.kind ?? "failed";
  const item: TranscriptItem = {
    kind: "outcome",
    key: "o",
    outcome: kind,
    code: kind === "failed" ? "run_failed" : undefined,
    text,
    ...(options.retry === true ? { retry: true } : {}),
  };
  return renderItem(item, {
    width: options.width ?? 80,
    previewLines: 5,
    expanded: options.expanded === true,
    theme: testConfig().theme,
    locale: "en",
  });
}

const RAW = `429 {"error":{"message":"Rate limit reached for requests","type":"rate_limit_error","param":null}}`;

describe("a provider's error", () => {
  it.each([
    [RAW, "✗ The run failed: 429: Rate limit reached for requests"],
    [
      `529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}`,
      "✗ The run failed: 529: Overloaded",
    ],
    [
      `{"error":{"code":503,"message":"The model is loading"}}`,
      "✗ The run failed: 503: The model is loading",
    ],
    [
      `Error: {"message":"Bad key","status":401}`,
      "✗ The run failed: 401: Bad key",
    ],
    [
      `400 status code: {"error":"context too long"}`,
      "✗ The run failed: 400: context too long",
    ],
    [`{"detail":"Not found"}`, "✗ The run failed: Not found"],
  ])("is read as its sentence: %s", (raw, shown) => {
    expect(draw(raw).plain).toEqual([shown]);
  });

  it("is read the same way for a turn inside a running reply", () => {
    expect(draw(RAW, { kind: "run-error" }).plain).toEqual([
      "✗ 429: Rate limit reached for requests",
    ]);
  });

  it("gives the whole original when unfolded and when copied", () => {
    const folded = draw(RAW);
    expect(folded.foldable).toBe(true);
    expect(folded.source).toContain(RAW);
    const open = draw(RAW, { expanded: true }).plain;
    expect(open[0]).toBe(
      "✗ The run failed: 429: Rate limit reached for requests",
    );
    expect(open.join("")).toContain(`"param":null`);
  });

  const unreadable = `502 <html>\n${"<p>bad gateway</p>\n".repeat(20)}</html>`;

  it("is cut to a few lines when no sentence can be read from it", () => {
    const folded = draw(unreadable);
    expect(folded.plain).toHaveLength(4);
    expect(folded.plain[0]).toBe("✗ The run failed: 502 <html>");
    expect(folded.plain[3]).toBe("… 19 more lines");
    expect(folded.foldable).toBe(true);
    expect(folded.source).toContain(unreadable);
    expect(draw(unreadable, { expanded: true }).plain).toHaveLength(22);
  });

  it("cuts a JSON body that names no message", () => {
    const body = JSON.stringify({ a: "x".repeat(600) });
    const folded = draw(body, { width: 40 });
    expect(folded.plain).toHaveLength(4);
    expect(folded.source).toContain(body);
  });

  it("keeps the retry hint in sight under a cut error", () => {
    const folded = draw(unreadable, { retry: true });
    expect(folded.plain.at(-1)).toBe("/retry to try again");
  });

  it("leaves short plain words as they are", () => {
    const drawn = draw("boom", { retry: true });
    expect(drawn.plain).toEqual([
      "✗ The run failed: boom · /retry to try again",
    ]);
    expect(drawn.foldable).toBe(false);
  });

  it("reads why a reply could not be told to stop", () => {
    const item: TranscriptItem = {
      kind: "outcome",
      key: "o",
      outcome: "stopped",
      code: "stop_unreachable",
      text: RAW,
    };
    const drawn = renderItem(item, {
      width: 200,
      previewLines: 5,
      expanded: false,
      theme: testConfig().theme,
      locale: "en",
    });
    expect(drawn.plain[0]).toContain("429: Rate limit reached for requests");
    expect(drawn.plain[0]).not.toContain("{");
  });
});
