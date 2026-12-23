import type { CaptainIdentitySection } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import captain from "../../src/ext/captain";
import conversation from "../../src/ext/conversation";
import model from "../../src/ext/model";
import { dataDirWith } from "../ext-support/host-data";
import { renderWithHost } from "../ext-support/render-with-host";
import { KEYS, realDelay } from "../ui-support/render";

const READ_MS = 650;

async function start(columns = 100, rows = 30) {
  const dataDir = await dataDirWith({
    providers: [{ id: "local", models: ["m1"] }],
  });
  const r = await renderWithHost({
    extensions: [captain, conversation, model],
    host: { dataDir },
    columns,
    rows,
  });
  const identity = () =>
    r.wire.store.getState().targets.captain?.sections.identity as
      | CaptainIdentitySection
      | undefined;
  return { r, identity };
}

describe("the conversation with Captain, on a real host", () => {
  it("opens its conversation, says it has no model, and /model sets one", async () => {
    const { r, identity } = await start();
    await r.runCommand("/captain");
    await r.waitFor("Captain has no model yet");
    await r.waitFor("/model");
    await realDelay(READ_MS);
    await r.press(KEYS.paste("/model"));
    await r.press(KEYS.enter);
    await r.waitFor("Model for Captain");
    await r.waitFor("m1");
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await r.waitFor("Thinking for Captain");
    await realDelay(READ_MS);
    await r.press(KEYS.enter);
    await r.waitUntil(
      () => identity()?.model === "local:m1",
      "the host to hold the model",
    );
    await r.waitForGone("Captain has no model yet");
    expect(identity()?.model).toBe("local:m1");
  });

  it("says so in 40 by 10 too", async () => {
    const { r } = await start(40, 10);
    await r.runCommand("/captain");
    await r.waitFor("no model yet");
  });
});
