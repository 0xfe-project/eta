/**
 * The slash menu of a conversation's input in the whole interface, on a real host: the menu fitting
 * the screen's height.
 */
import type { ConversationResults } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { extensions } from "../../src/extensions.gen";
import { KEYS, plain } from "../ui-support/render";
import { quietGroup, screenShows, WITHOUT_SETUP } from "./view-host-world";

/** The commands of the interface the world shows, in the order a lone `/` lists them. */
function commandNames(): string[] {
  return extensions
    .filter((extension) => !WITHOUT_SETUP.includes(extension.id))
    .flatMap((extension) => extension.commands ?? [])
    .map((command) => command.name)
    .sort();
}

/** The lines under the input's lower rule, down to the status line and the tab bar. */
function underInput(screen: string): string[] {
  const all = screen.split("\n").map((line) => line.trimEnd());
  const input = all.findIndex(
    (line, i) => line.startsWith("/") && /^─+$/.test(all[i - 1] ?? ""),
  );
  return all.slice(input + 2, -1);
}

describe("the slash menu in a conversation", () => {
  it("shrinks to the rows a short screen leaves under the input, the selection in view", async () => {
    const commands = commandNames();
    const world = await quietGroup();
    const { skills } = await world.raw.call<ConversationResults["skills"]>(
      "conversations",
      "skills",
      { conversationId: world.group.id },
    );
    const names = [...commands, ...skills.map((skill) => skill.name)];
    // Eight rows for the view: the input takes three, the menu the other five.
    const r = await world.showConversation(world.group.id, {
      columns: 80,
      rows: 9,
    });
    await screenShows(r, "@ a member to reach someone");
    await r.type("/");
    await screenShows(r, `(1/${names.length})`);
    let all = plain(r).split("\n");
    expect(all).toHaveLength(9);
    let menu = underInput(plain(r));
    expect(menu).toHaveLength(5);
    expect(menu[0]?.startsWith(`❯ /${names[0]} `)).toBe(true);
    expect(menu[4]?.trim()).toBe(`(1/${names.length})`);
    for (let i = 1; i < names.length; i++) await r.press(KEYS.down);
    all = plain(r).split("\n");
    expect(all).toHaveLength(9);
    expect(all.some((line) => line.startsWith("/"))).toBe(true);
    menu = underInput(plain(r));
    expect(menu).toHaveLength(5);
    expect(menu[3]?.startsWith(`❯ /${names.at(-1)}`)).toBe(true);
    await r.press(KEYS.tab);
    // Tab writes the name and a space, and the menu closes after the space.
    await screenShows(r, (screen) =>
      screen.split("\n").some((line) => line.trimEnd() === `/${names.at(-1)}`),
    );
    expect(plain(r)).not.toContain("❯");
  });
});
