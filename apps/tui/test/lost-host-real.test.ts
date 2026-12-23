import type { ConversationSummary } from "@eta/client-contracts";
import { afterEach, expect, it, vi } from "vitest";
import { say, scriptedModels } from "../../eta/test/support/models";
import { wireUrl } from "../src/connection/address";
import { createConnectionController } from "../src/connection/controller";
import { Wire } from "../src/connection/wire";
import { CONVERSATION_VIEW } from "../src/ext/conversation/kind";
import { baseUrl, closedPort, closeHost, testHost } from "./support/host";
import { tempDir, until } from "./support/temp";
import { appDoubles } from "./ui-support/app";
import { flush, KEYS, plain, realDelay, renderRoot } from "./ui-support/render";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const PAGE_UP = "\u001B[5~";

it("keeps the place and the draft while the host is away, and after it moves", async () => {
  const dataDir = await tempDir("eta-tui-lost-");
  const { models } = scriptedModels(() => say("ok"));
  const overrides = { models: models as never };
  const host = await testHost({ dataDir, overrides });
  const { port } = host;
  const url = baseUrl(host);

  const setup = new Wire({ url: wireUrl(url) });
  cleanups.push(() => setup.close());
  setup.connect();
  await until(() => setup.store.getState().status === "open", 20_000, "hello");
  const ask = <T>(target: string, action: string, args: unknown) =>
    setup.call<T>(target, action, args);
  const ids: string[] = [];
  for (const name of ["Ada", "Ben"])
    ids.push(
      (
        await ask<{ agent: { id: string } }>("agents", "create", {
          name,
          model: "fake:fake-model",
        })
      ).agent.id,
    );
  const { project } = await ask<{ project: { id: string } }>(
    "projects",
    "create",
    { path: await tempDir("eta-tui-project-") },
  );
  const { conversation } = await ask<{ conversation: ConversationSummary }>(
    "conversations",
    "create",
    { projectId: project.id, agentIds: ids, stewardId: null },
  );
  for (let n = 1; n <= 30; n += 1)
    await ask("conversations", "send", {
      conversationId: conversation.id,
      text: `message number ${n}`,
    });
  setup.close();

  const dir = await tempDir("eta-tui-lost-conf-");
  const paths = {
    config: `${dir}/tui.json`,
    state: `${dir}/tui-state.json`,
  };
  const controller = createConnectionController({
    paths,
    setting: { mode: "resident", url },
    env: {},
    findHost: () => undefined,
    tuiVersion: "dev",
    localUrl: `http://127.0.0.1:${await closedPort()}`,
  });
  cleanups.push(() => controller.stop());
  const { deps } = appDoubles({
    without: ["setup", "pending"],
    state: {
      tabs: [{ kind: CONVERSATION_VIEW, id: conversation.id }],
      activeTab: 0,
    },
  });
  const r = renderRoot(
    { ...deps, controller, paths },
    { columns: 80, rows: 24 },
  );
  cleanups.push(() => r.unmount());
  const shows = (what: (screen: string) => boolean, label: string) =>
    until(
      async () => {
        await flush();
        return what(plain(r));
      },
      20_000,
      label,
    );
  const phase = () => controller.getState().phase;

  await controller.start();
  await shows((s) => s.includes("message number 30"), "the conversation");
  await realDelay(700);
  await r.press(PAGE_UP);
  await r.type("half a thought");
  await realDelay(100);
  await flush();
  const transcript = () => plain(r).split("\n").slice(0, 12);
  expect(plain(r)).toContain("half a thought");
  const read = transcript();
  expect(read.join("\n")).not.toContain("message number 30");

  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
  });
  await closeHost(host);
  await shows((s) => s.includes("Connection lost, reconnecting"), "the loss");
  expect(transcript()).toEqual(read);
  await vi.advanceTimersByTimeAsync(15_000);
  await shows((s) => s.includes("Change the address"), "the choices");
  expect(phase()).toMatchObject({
    name: "reconnecting",
    stillRetryingEveryMs: 5_000,
  });

  const back = await testHost({ dataDir, port, overrides });
  await vi.advanceTimersByTimeAsync(5_000);
  await shows(
    (s) => !s.includes("Change the address") && !s.includes("Connection lost"),
    "the host again",
  );
  expect(transcript()).toEqual(read);
  expect(plain(r)).toContain("half a thought");

  await closeHost(back);
  const moved = await testHost({ dataDir, overrides });
  await shows((s) => s.includes("Connection lost"), "the second loss");
  await controller.connectResident({ url: baseUrl(moved) });
  await shows(
    (s) => s.includes("message number") && !s.includes("Connection lost"),
    "the host at its new address",
  );
  await realDelay(100);
  await flush();
  expect(transcript()).toEqual(read);
  expect(plain(r)).toContain("half a thought");
  await r.press(KEYS.ctrlC);
});
