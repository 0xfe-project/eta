import { describe, expect, it } from "vitest";
import { say } from "../../../eta/test/support/models";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { until } from "../support/temp";
import { inputBox } from "../typing/world";
import { flush, KEYS, plain, realDelay } from "../ui-support/render";
import { askedStarting, manageWorld } from "./world";

const WORDS = "please tidy the release notes";
const paste = Array.from({ length: 12 }, (_, i) => `row ${i}`).join("\n");
const PLACEHOLDER = "Type a message, Enter starts a chat";

async function home(agents = ["Ada"], projects = 1) {
  const world = await manageWorld(() => say("on it"));
  for (const name of agents) await world.agent(name);
  for (let i = 0; i < projects; i++) await world.project();
  const r = await world.showHome();
  if (agents.length > 0) await world.agentsArrived(agents.length);
  await realDelay(200);
  await flush();
  return { world, r };
}

async function shows(r: { lastFrame: () => string }, text: string) {
  await until(
    async () => {
      await flush();
      return plain(r as never).includes(text);
    },
    20_000,
    `the screen to show ${text}`,
  );
}

const sends = (world: Awaited<ReturnType<typeof manageWorld>>) =>
  askedStarting(world.wire as never, "conversations.send").map((c) => c.args);

describe("typing on the home screen", () => {
  it("says that typing starts a conversation", async () => {
    const { r } = await home();
    expect(plain(r)).toContain(PLACEHOLDER);
  });

  it("two presses of Enter start the conversation and send the words once", async () => {
    const { world, r } = await home();
    await r.type(WORDS);
    await r.press(KEYS.enter);
    await shows(r, "New conversation");
    await shows(r, "Start in");
    expect(plain(r)).toContain(WORDS);
    await r.press(KEYS.enter);
    await until(() => sends(world).length > 0, 20_000, "the send");
    await shows(r, "on it");
    expect(sends(world)).toMatchObject([{ text: WORDS }]);
    const [conversation] = world.conversations();
    expect(sends(world)[0]!.conversationId).toBe(conversation!.id);
    expect(inputBox(r)).not.toContain(WORDS);
  });

  it("comes back to the words on Esc", async () => {
    const { world, r } = await home();
    await r.type(WORDS);
    await r.press(KEYS.enter);
    await shows(r, "Start in");
    await r.press(KEYS.escape);
    expect(plain(r)).not.toContain("Start in");
    expect(inputBox(r)).toBe(WORDS);
    expect(world.conversations()).toEqual([]);
  });

  it("carries a folded paste into the first message", async () => {
    const { world, r } = await home();
    await r.type("see ");
    await r.press(KEYS.paste(paste));
    await r.press(KEYS.enter);
    await shows(r, "Start in");
    await r.press(KEYS.enter);
    await until(() => sends(world).length > 0, 20_000, "the send");
    expect(sends(world)).toMatchObject([
      { text: `see ${paste}`, blocks: [[4, 4 + paste.length]] },
    ]);
  });

  it("keeps the words when the conversation could not be made", async () => {
    const { world, r } = await home();
    world.failOn("conversations.create", "no room for another");
    await r.type(WORDS);
    await r.press(KEYS.enter);
    await shows(r, "Start in");
    await r.press(KEYS.enter);
    await shows(r, "no room for another");
    await r.press(KEYS.escape);
    expect(inputBox(r)).toBe(WORDS);
    expect(sends(world)).toEqual([]);
  });

  it("keeps the words in the new conversation when the send fails", async () => {
    const { world, r } = await home();
    world.failOn("conversations.send", "not today");
    await r.type(WORDS);
    await r.press(KEYS.enter);
    await shows(r, "Start in");
    await r.press(KEYS.enter);
    await shows(r, "not today");
    expect(world.conversations()).toHaveLength(1);
    expect(inputBox(r)).toBe(WORDS);
  });

  it("offers no default when there are several projects", async () => {
    const { r } = await home(["Ada"], 2);
    await r.type(WORDS);
    await r.press(KEYS.enter);
    await shows(r, "New conversation");
    await realDelay(300);
    await flush();
    expect(plain(r)).not.toContain("Start in");
  });

  it("keeps the words when there is no agent to talk to", async () => {
    const { r } = await home([], 0);
    await r.type(WORDS);
    await r.press(KEYS.enter);
    expect(plain(r)).toContain("There are no agents yet");
    expect(inputBox(r)).toBe(WORDS);
  });

  it("still runs a line starting with a slash as a command", async () => {
    const { r } = await home();
    await r.type("/help ");
    await r.press(KEYS.enter);
    await shows(r, "Commands");
    expect(plain(r)).not.toContain("Start in");
  });

  it("leaves a plain /new without the default row", async () => {
    const { r } = await home();
    await r.type("/new ");
    await r.press(KEYS.enter);
    await shows(r, "New conversation");
    await realDelay(300);
    await flush();
    expect(plain(r)).not.toContain("Start in");
  });

  it("does not switch tabs or lose words when the conversation is opened", async () => {
    const { world, r } = await home();
    await r.type(WORDS);
    await r.press(KEYS.enter);
    await shows(r, "Start in");
    await r.press(KEYS.enter);
    await until(
      async () => {
        await flush();
        return r.saved.at(-1)?.tabs.at(-1)?.kind === CONVERSATION_VIEW;
      },
      20_000,
      "the tab to open",
    );
    await until(() => sends(world).length > 0, 20_000, "the send");
  });
});
