/**
 * `/invite`, `/remove` and `/steward` without an argument: the choice layer, what it lists, the
 * current steward marked, and the host's state after Enter.
 */
import type { RenderedApp } from "../ui-support/app";
import { describe, expect, it } from "vitest";
import { screenShows } from "../conversation/view-host-world";
import { until } from "../support/temp";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { askedStarting, enter, manageWorld } from "./world";

const READ_MS = 650;

async function group() {
  const world = await manageWorld();
  const ada = await world.agent("Ada");
  const ben = await world.agent("Ben");
  const cleo = await world.agent("Cleo");
  const dora = await world.agent("Dora");
  const project = await world.project();
  const chat = await world.conversation(
    project.id,
    [ada.id, ben.id],
    "Release notes",
  );
  return { ...world, ada, ben, cleo, dora, project, chat };
}

/** The layer's lines: between its title and its footer. */
function layerLines(r: RenderedApp, title: string): string[] {
  const lines = plain(r).split("\n");
  const start = lines.findIndex((line) => line.includes(title));
  return start === -1 ? [] : lines.slice(start + 1);
}

/** The line holding `text`, trimmed of the layer's border. */
function lineWith(r: RenderedApp, text: string): string {
  return (
    plain(r)
      .split("\n")
      .find((line) => line.includes(text))
      ?.replace(/[│╭╮╰╯─]/g, "")
      .trim() ?? ""
  );
}

describe("/invite without a name", () => {
  it("lists the agents who are not members and invites the one chosen", async () => {
    const w = await group();
    const r = await w.showFront(w.chat.id);
    await w.agentsArrived(4);
    await enter(r, "/invite");
    await screenShows(r, "Invite to Release notes");
    const lines = layerLines(r, "Invite to Release notes").join("\n");
    expect(lines).toContain("Cleo");
    expect(lines).toContain("Dora");
    expect(lines).not.toMatch(/\bAda\b/);
    expect(lines).not.toMatch(/\bBen\b/);
    await r.press(KEYS.down);
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await until(
      () =>
        w
          .listed(w.chat.id)
          ?.participants.some((p) => p.agentId === w.dora.id) === true,
      10_000,
      "Dora in the conversation",
    );
    await screenShows(r, "Invited Dora to Release notes");
    expect(plain(r)).not.toContain("Invite to Release notes");
    expect(askedStarting(w.wire, "conversations.invite")).toEqual([
      {
        op: "conversations.invite",
        args: { conversationId: w.chat.id, agentId: w.dora.id },
      },
    ]);
  });

  it("keeps the host's refusal on the layer", async () => {
    const w = await group();
    const r = await w.showFront(w.chat.id);
    await w.agentsArrived(4);
    w.failOn("conversations.invite", "the host is busy");
    await enter(r, "/invite");
    await screenShows(r, "Invite to Release notes");
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await screenShows(r, "the host is busy");
  });
});

describe("/remove without a name", () => {
  it("lists the members and takes out the one chosen", async () => {
    const w = await group();
    const r = await w.showFront(w.chat.id);
    await w.agentsArrived(4);
    await enter(r, "/remove");
    await screenShows(r, "Remove from Release notes");
    const lines = layerLines(r, "Remove from Release notes").join("\n");
    expect(lines).toContain("Ada");
    expect(lines).toContain("Ben");
    expect(lines).not.toContain("Cleo");
    await r.press(KEYS.down);
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await until(
      () =>
        w
          .listed(w.chat.id)
          ?.participants.every((p) => p.agentId !== w.ben.id) === true,
      10_000,
      "Ben gone",
    );
    await screenShows(r, "Removed Ben from Release notes");
  });
});

describe("/steward without an argument", () => {
  it("lists the group's members, then no steward, marking the first member as current", async () => {
    const w = await group();
    const r = await w.showFront(w.chat.id);
    await w.agentsArrived(4);
    await enter(r, "/steward");
    await screenShows(r, "(current)");
    expect(lineWith(r, "Ada")).toContain("(current)");
    expect(lineWith(r, "Ben")).not.toContain("(current)");
    expect(lineWith(r, "No steward")).not.toContain("(current)");
    const lines = layerLines(r, "Steward of Release notes");
    const text = lines.join("\n");
    expect(text).not.toContain("Cleo");
    expect(text).not.toContain("Dora");
    expect(text).not.toContain("project");
    // Ada, Ben and No steward, then the footer: nothing else to choose.
    const choices = lines
      .map((line) => line.replace(/[│╭╮╰╯─❯]/g, "").trim())
      .filter((line) => line !== "")
      .slice(0, 4);
    expect(choices).toEqual([
      "Ada (current)",
      "Ben",
      "No steward",
      "↑↓ move · Enter choose · Esc close",
    ]);
  });

  it("marks the group's steward as current, and makes the one chosen steward", async () => {
    const w = await group();
    await w.raw.call("conversations", "setSteward", {
      conversationId: w.chat.id,
      agentId: w.ben.id,
    });
    const r = await w.showFront(w.chat.id);
    await w.agentsArrived(4);
    await enter(r, "/steward");
    await screenShows(r, "(current)");
    expect(lineWith(r, "Ben")).toContain("(current)");
    expect(lineWith(r, "Ada")).not.toContain("(current)");
    // Ada is the first line.
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await until(
      async () => (await w.infoOf(w.chat.id)).stewardId === w.ada.id,
      10_000,
      "Ada as steward",
    );
    await screenShows(r, "Ada is the steward of Release notes now");
    expect(askedStarting(w.wire, "conversations.setSteward")).toEqual([
      {
        op: "conversations.setSteward",
        args: { conversationId: w.chat.id, agentId: w.ada.id },
      },
    ]);
  });

  it("marks no steward as current, and makes a member steward again", async () => {
    const w = await group();
    await w.raw.call("conversations", "setSteward", {
      conversationId: w.chat.id,
      agentId: null,
    });
    const r = await w.showFront(w.chat.id);
    await w.agentsArrived(4);
    await enter(r, "/steward");
    await screenShows(r, "(current)");
    expect(lineWith(r, "No steward")).toContain("(current)");
    expect(lineWith(r, "Ada")).not.toContain("(current)");
    await r.press(KEYS.down);
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await screenShows(r, "Ben is the steward of Release notes now");
    await until(
      async () => (await w.infoOf(w.chat.id)).stewardId === w.ben.id,
      10_000,
      "Ben as steward",
    );
    expect(askedStarting(w.wire, "conversations.setSteward")).toEqual([
      {
        op: "conversations.setSteward",
        args: { conversationId: w.chat.id, agentId: w.ben.id },
      },
    ]);
  });

  it("sets no steward from the last line", async () => {
    const w = await group();
    const r = await w.showFront(w.chat.id);
    await w.agentsArrived(4);
    await enter(r, "/steward");
    await screenShows(r, "Steward of Release notes");
    for (let i = 0; i < 2; i += 1) await r.press(KEYS.down);
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await screenShows(r, "Release notes has no steward now");
    await until(
      async () => (await w.infoOf(w.chat.id)).stewardId === null,
      10_000,
      "no steward",
    );
    expect(askedStarting(w.wire, "conversations.setSteward")).toEqual([
      {
        op: "conversations.setSteward",
        args: { conversationId: w.chat.id, agentId: null },
      },
    ]);
  });
});
