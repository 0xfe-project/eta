/** A project's own skill, from the menu to the row on a real host. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { say } from "../../../eta/test/support/models";
import { until } from "../support/temp";
import { KEYS, plain } from "../ui-support/render";
import { screenShows, withAda } from "./view-host-world";

describe("a skill of the project", () => {
  it("is listed by / and is sent to the agent as written", async () => {
    const asked: string[] = [];
    const world = await withAda((request) => {
      asked.push(request.last);
      return say("shipped");
    });
    const dir = join(world.project.path, ".agents", "skills", "ship-it");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "SKILL.md"),
      "---\nname: ship-it\ndescription: Ship the thing\n---\nSteps.\n",
    );
    const r = await world.showConversation(world.group.id, {
      columns: 100,
      rows: 24,
    });
    await screenShows(r, "Write a message");
    await r.type("/ship");
    await screenShows(r, "skill · Ship the thing");
    await r.press(KEYS.escape);
    await r.type("-it today");
    await r.press(KEYS.enter);
    await screenShows(r, "shipped");
    await until(() => asked.length > 0, 10_000, "the model");
    expect(asked[0]).toContain("/ship-it today");
    const [row] = await world.rows(world.group.id);
    expect(row?.text).toBe("/ship-it today");
    expect(plain(r)).not.toContain("No command");
  });
});
