/**
 * `/artifacts` against a wire the test fills: kinds the host here cannot publish (a `download`
 * version), a publisher that is gone, the order by update time, and the empty list.
 */
import type { AgentView, ArtifactView } from "@eta/client-contracts";
import type { WireClient } from "../../src/connection/types";
import type { RenderedApp } from "../ui-support/app";
import { afterEach, describe, expect, it } from "vitest";
import { renderApp } from "../ui-support/app";
import { testConfig } from "../ui-support/config";
import { fakeWire } from "../ui-support/fake-wire";
import { waitingForFrames } from "../ui-support/frame";
import { KEYS, plain, realDelay } from "../ui-support/render";

const open: RenderedApp[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
});

const MINUTE = 60_000;

function artifact(
  id: string,
  title: string,
  updatedAt: number,
  viewer: "iframe" | "download",
  publisherAgentId: string | null = "ada",
): ArtifactView {
  return {
    id,
    title,
    publisherAgentId,
    taskId: null,
    conversationId: null,
    versions: [
      {
        number: 3,
        kind: viewer === "iframe" ? "site" : "unknown",
        viewer,
        files: 1,
        bytes: 1,
        size: 1,
        createdAt: updatedAt,
        archiveUrl: `/artifacts/${id}/3/archive.zip`,
        shareUrl: null,
        sharedAt: null,
      },
    ],
    createdAt: updatedAt,
    updatedAt,
  };
}

async function show(artifacts: ArtifactView[] | undefined) {
  const wire = fakeWire({
    ops: ["artifacts.preview"],
    targets: {
      agents: {
        sections: { list: [{ id: "ada", name: "Ada" } as AgentView] },
        revisions: {},
        version: 1,
      },
      ...(artifacts === undefined
        ? {}
        : {
            artifacts: {
              sections: { list: artifacts },
              revisions: {},
              version: 1,
            },
          }),
    },
  });
  const subscribed: string[] = [];
  const watched: WireClient & { calls: string[] } = {
    ...wire,
    subscribe: (target) => {
      subscribed.push(target);
      return () => {
        subscribed.push(`-${target}`);
      };
    },
  };
  const r = waitingForFrames(
    await renderApp({ patch: { wire: watched }, ops: [] }),
  );
  open.push(r);
  await r.type("/artifacts");
  await r.press(KEYS.enter);
  return { r, wire: watched, subscribed };
}

const rowOf = (r: RenderedApp, title: string) =>
  plain(r)
    .split("\n")
    .find((line) => line.includes(title))
    ?.replace(/│/g, "")
    .replace(/^\s*❯?\s*/, "")
    .trim() ?? "";

describe("/artifacts on a filled wire", () => {
  it("orders by update time, newest first, and leaves out a publisher it does not know", async () => {
    const now = Date.now();
    const { r } = await show([
      artifact("a", "Older", now - 3 * MINUTE, "iframe"),
      artifact("b", "Newest", now - 10_000, "iframe", "gone"),
      artifact("c", "Middle", now - 2 * 60 * MINUTE, "iframe", null),
    ]);
    const screen = plain(r);
    expect(screen.indexOf("Newest")).toBeLessThan(screen.indexOf("Older"));
    expect(screen.indexOf("Older")).toBeLessThan(screen.indexOf("Middle"));
    expect(rowOf(r, "Newest")).toMatch(/^Newest\s+v3\s+just now$/);
    expect(rowOf(r, "Older")).toMatch(/^Older\s+v3\s+Ada\s+3m ago$/);
    expect(rowOf(r, "Middle")).toMatch(/^Middle\s+v3\s+2h ago$/);
  });

  it("says a download kind cannot be previewed and asks for no address", async () => {
    const { r, wire } = await show([
      artifact("a", "Archive", Date.now(), "download"),
    ]);
    await r.press(KEYS.enter);
    expect(plain(r)).toContain(
      "This kind cannot be previewed. Download it from the web or desktop app",
    );
    expect(plain(r)).not.toContain("Valid for an hour");
    expect(wire.calls).toEqual([]);
  });

  it("follows the artifacts target only while the layer is open", async () => {
    const { r, subscribed } = await show([]);
    expect(subscribed.filter((s) => s.endsWith("artifacts"))).toEqual([
      "artifacts",
    ]);
    await r.press(KEYS.escape);
    await realDelay(20);
    expect(subscribed.filter((s) => s.endsWith("artifacts"))).toEqual([
      "artifacts",
      "-artifacts",
    ]);
  });
});

interface Answer {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

async function showHeld(size: {
  columns: number;
  rows: number;
  locale?: "en" | "zh";
}) {
  const list = (items: ArtifactView[]) => ({
    sections: { list: items },
    revisions: {},
    version: 1,
  });
  const one = artifact("a", "Report", Date.now(), "iframe");
  const two = artifact("b", "Dashboard", Date.now() - MINUTE, "iframe");
  const base = fakeWire({
    ops: ["artifacts.preview"],
    targets: { artifacts: list([one, two]) },
  });
  const answers: Answer[] = [];
  const wire = {
    ...base,
    call: <T>() =>
      new Promise<T>((resolve, reject) => {
        answers.push({
          resolve: resolve as (result: unknown) => void,
          reject,
        });
      }),
  };
  const r = waitingForFrames(
    await renderApp({
      patch: { wire },
      ops: [],
      columns: size.columns,
      rows: size.rows,
      config: testConfig({ locale: size.locale ?? "en" }),
    }),
  );
  open.push(r);
  await r.type("/artifacts");
  await r.press(KEYS.enter);
  const remove = async (keep: ArtifactView[]) => {
    base.store.setState((s) => ({
      targets: { ...s.targets, artifacts: list(keep) },
    }));
    await realDelay(40);
  };
  return { r, answers, remove, one, two };
}

describe("/artifacts while the host has not answered", () => {
  it("says it is loading, and Esc goes back before the answer comes", async () => {
    const { r, answers } = await showHeld({ columns: 80, rows: 24 });
    await r.press(KEYS.enter);
    await realDelay(200);
    expect(plain(r)).toContain("Loading…");
    await r.press(KEYS.escape);
    expect(plain(r)).toContain("Dashboard");
    answers[0]!.resolve({ url: "/late" });
    await realDelay(40);
    expect(plain(r)).not.toContain("/late");
    expect(plain(r)).toContain("Dashboard");
  });

  it("keeps a failure on screen, and the next try asks again", async () => {
    const { r, answers } = await showHeld({ columns: 80, rows: 24 });
    await r.press(KEYS.enter);
    answers[0]!.reject(new Error("the host broke"));
    await realDelay(40);
    expect(plain(r)).toContain("the host broke");
    await r.press(KEYS.escape);
    await r.press(KEYS.enter);
    expect(answers).toHaveLength(2);
  });

  it("draws nothing over the home screen for an answer that comes after it closed", async () => {
    const { r, answers } = await showHeld({ columns: 80, rows: 24 });
    await r.press(KEYS.enter);
    await r.press(KEYS.escape);
    await r.press(KEYS.escape);
    answers[0]!.resolve({ url: "/late" });
    await realDelay(40);
    expect(plain(r)).not.toContain("/late");
    expect(plain(r)).not.toContain("Artifacts");
  });

  it("keeps the mark on screen when the marked artifact is deleted", async () => {
    const { r, remove, one } = await showHeld({ columns: 80, rows: 24 });
    await r.press(KEYS.down);
    await remove([one]);
    expect(rowOf(r, "Report")).toMatch(/^Report/);
    expect(plain(r)).toContain("❯ Report");
    await remove([]);
    expect(plain(r)).toContain("No artifacts yet");
  });

  it.each(["en", "zh"] as const)(
    "shows the address and how to go back at 40×10, in %s",
    async (locale) => {
      const { r, answers } = await showHeld({ columns: 40, rows: 10, locale });
      await r.press(KEYS.enter);
      answers[0]!.resolve({ url: "/preview/abc" });
      await realDelay(40);
      expect(plain(r)).toContain("/preview/abc");
      expect(plain(r)).toContain(locale === "en" ? "Esc back" : "Esc 返回");
    },
  );
});

describe("moving in the artifacts layer", () => {
  it.each([
    ["the arrows", KEYS.down, KEYS.up],
    ["j and k", "j", "k"],
  ])("moves the mark with %s", async (_name, down, up) => {
    const now = Date.now();
    const { r } = await show([
      artifact("a", "Newer", now - MINUTE, "iframe"),
      artifact("b", "Older", now - 2 * MINUTE, "iframe"),
    ]);
    const marked = () =>
      plain(r)
        .split("\n")
        .find((line) => line.includes("❯ "));
    expect(marked()).toContain("Newer");
    await r.press(down);
    expect(marked()).toContain("Older");
    await r.press(up);
    expect(marked()).toContain("Newer");
  });
});
