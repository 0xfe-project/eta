import { describe, expect, it } from "vitest";
import { call, say } from "../../../eta/test/support/models";
import { until } from "../support/temp";
import { plain, realDelay } from "../ui-support/render";
import { askedFor, PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

describe("a long background text", () => {
  it("can be read to its end while the choices stay on screen", async () => {
    const w = await twoRooms();
    const context = Array.from(
      { length: 40 },
      (_, index) => `background line ${index + 1}.`,
    ).join("\n");
    w.behaviours.set("Ben", (request) =>
      request.lastRole === "toolResult"
        ? say("done")
        : call("ask_user", {
            question: "Keep how long?",
            context,
            options: [{ title: "30 days" }, { title: "forever" }],
          }),
    );
    await w.send(w.ben.group.id, "go");
    await until(() => w.interactions().some((one) => one.status === "pending"));
    const r = await w.show(undefined, { columns: 80, rows: 24 });
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "background line 1.");
    await realDelay(700);
    for (let page = 0; page < 8; page += 1)
      await r.press(PENDING_KEYS.pageDown);
    await screenShows(r, "background line 40.", 5_000);
    expect(plain(r)).toContain("30 days");
    expect(plain(r)).toContain("forever");
    expect(askedFor(w.wire, "inbox.answer")).toEqual([]);
  });
});
