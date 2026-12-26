import type { RoutineSummary } from "@eta/client-contracts";
import { fakeModels } from "@eta/core/testing";
import { describe, expect, it } from "vitest";
import conversation from "../../src/ext/conversation";
import routines from "../../src/ext/routines";
import { dataDirWith } from "../ext-support/host-data";
import { renderWithHost } from "../ext-support/render-with-host";
import { realDelay } from "../ui-support/render";

const READ_MS = 1_100;

const FRAME_MS = 60;

describe("automations on a real host", () => {
  it("runs one, shows why it failed, switches it off and opens its conversation", async () => {
    const dataDir = await dataDirWith({
      providers: [{ id: "local", models: ["m1"] }],
    });
    const r = await renderWithHost({
      extensions: [routines, conversation],
      host: {
        dataDir,
        overrides: { models: fakeModels([]) as never },
      },
    });
    await r.wire.call("captain", "setModel", { model: "local:m1" });
    await r.wire.call("routines", "create", {
      name: "Morning digest",
      brief: "Say what happened",
      schedule: { kind: "daily", time: "09:00" },
      timezone: "UTC",
    });
    const only = () =>
      (
        r.wire.store.getState().targets.routines?.sections.list as
          | RoutineSummary[]
          | undefined
      )?.[0];

    await r.runCommand("/routines");
    await r.waitFor("Daily 09:00 (UTC)");
    await realDelay(READ_MS);
    await r.press("r");
    await r.waitFor("script exhausted");
    expect(only()?.runs[0]?.status).toBe("failed");
    await r.waitUntil(
      () => only()?.unseenFailures === 0,
      "the failure to be seen",
    );

    await r.settle(FRAME_MS);
    await r.press("e");
    await r.waitUntil(() => only()?.enabled === false, "it to be off");

    await r.settle(FRAME_MS);
    await r.press("o");
    await r.waitForGone("Daily 09:00 (UTC)");
    await r.waitFor("Captain");
  });
});
