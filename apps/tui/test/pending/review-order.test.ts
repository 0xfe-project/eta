import { describe, it } from "vitest";
import { KEYS } from "../ui-support/render";
import { PENDING_KEYS, screenShows, tabBar, twoRooms } from "./world";

describe("review mode opened inside a conversation", () => {
  it("shows that conversation's items first, oldest first among them", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Elsewhere and oldest?");
    await w.reviewTask("Ada", w.ada.group.id, "Ship it", "Make the release");
    await w.askIn("Ada", w.ada.group.id, "Here, later?");
    const r = await w.showConversations([w.ada.group.id]);
    await screenShows(r, () => tabBar(r).endsWith("Pending 3"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "#1 Ship it");
    await r.press(KEYS.tab);
    await screenShows(r, "Here, later?");
    await r.press(KEYS.tab);
    await screenShows(r, "Elsewhere and oldest?");
  }, 120_000);

  it("keeps the order by waiting time outside a conversation", async () => {
    const w = await twoRooms();
    await w.askIn("Ben", w.ben.group.id, "Elsewhere and oldest?");
    await w.askIn("Ada", w.ada.group.id, "Here, first?");
    const r = await w.show();
    await screenShows(r, () => tabBar(r).endsWith("Pending 2"));
    await r.press(PENDING_KEYS.review);
    await screenShows(r, "Elsewhere and oldest?");
  });
});
