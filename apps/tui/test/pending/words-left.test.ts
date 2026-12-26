import { describe, expect, it } from "vitest";
import { until } from "../support/temp";
import { KEYS, plain, realDelay } from "../ui-support/render";
import { askedFor, PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

describe("words typed on a task, then Enter on a row that would not send them", () => {
  it("are said to be left unsent before the row is taken", async () => {
    const w = await twoRooms();
    await w.reviewTask("Ada", w.ada.group.id, "Plan it", "Plan the work");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 1"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Accept");
    await r.press(KEYS.down);
    await r.type("but rename it");
    await r.press(KEYS.up);
    await realDelay(500);
    await r.press(KEYS.enter);
    await screenShows(r, "does not send what you typed");
    expect(askedFor(w.wire, "tasks.update")).toEqual([]);
    await r.press(KEYS.enter);
    await until(() => askedFor(w.wire, "tasks.update").length === 1);
    expect(plain(r)).not.toContain("does not send what you typed");
  });
});
