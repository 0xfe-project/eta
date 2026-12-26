import { describe, expect, it } from "vitest";
import { quietGroup, screenShows } from "../conversation/view-host-world";
import { waitingForFrames } from "../ui-support/frame";
import { KEYS, plain } from "../ui-support/render";
import { CTRL_P } from "./world";

describe("the palette against a host", () => {
  it("finds a message of another conversation and jumps to it", async () => {
    const w = await quietGroup();
    const other = await w.conversation(
      w.project.id,
      [w.ada.id, w.ben.id],
      "Archive room",
      null,
    );
    await w.send(other.id, "the quarterly launch checklist");
    for (let at = 1; at <= 70; at += 1) await w.send(other.id, `filler ${at}`);
    const r = waitingForFrames(await w.showConversation(w.group.id));
    await r.press(CTRL_P);
    await r.type("launch check");
    await screenShows(r, "Messages");
    await screenShows(r, "launch checklist");
    await r.press(KEYS.enter);
    await screenShows(
      r,
      (screen) =>
        screen.includes("quarterly launch checklist") &&
        !screen.includes("Go to"),
    );
    expect(plain(r)).not.toContain("filler 70");
  });
});
