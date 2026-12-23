import type { PageProbe } from "../../src/ext/web/probe";
import type { FakeController } from "../ui-support/fake-controller";
import { describe, expect, it } from "vitest";
import { webCommand } from "../../src/ext/web/command";
import { Lines } from "../../src/ui/components/lines";
import { layerHarness } from "../ext-support/layer-ctx";

const ESC = "\u001B";

function world(
  options: {
    page?: PageProbe;
    token?: boolean;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    opens?: boolean;
    locale?: "en" | "zh";
    columns?: number;
    rows?: number;
    url?: string;
  } = {},
) {
  const launched: string[][] = [];
  const copied: string[] = [];
  const probed: string[] = [];
  const h = layerHarness(options);
  const controller = h.ctx.connection as FakeController;
  if (options.token)
    controller.checkAddressResult = (url) => ({ result: "needs-token", url });
  const command = webCommand({
    env: options.env ?? {},
    platform: options.platform ?? "darwin",
    probe: async (origin) => {
      probed.push(origin);
      return options.page ?? "page";
    },
    launch: async (argv) => {
      launched.push(argv);
      return options.opens ?? true;
    },
    copy: (text) => copied.push(text),
  });
  return { ...h, command, controller, launched, copied, probed };
}

const front = (h: ReturnType<typeof world>, id: string) =>
  Object.assign(h.ctx, { activeTab: { kind: "conversation", id } });

describe("/web", () => {
  it("opens the named page and says where", async () => {
    const h = world();
    await h.open(h.command, "tasks");
    expect(h.launched).toEqual([["open", "http://127.0.0.1:8787/tasks"]]);
    expect(h.notes.join()).toContain("http://127.0.0.1:8787/tasks");
    expect(h.copied).toEqual([]);
  });

  it("opens the conversation in front when no page is named", async () => {
    const h = world();
    front(h, "c1");
    await h.open(h.command);
    expect(h.launched[0]?.[1]).toBe("http://127.0.0.1:8787/?conversation=c1");
  });

  it("opens Captain's page for Captain's conversation", async () => {
    const h = world();
    await h.push({ captain: { identity: { conversationId: "cap" } } });
    front(h, "cap");
    await h.open(h.command);
    expect(h.launched[0]?.[1]).toBe("http://127.0.0.1:8787/captain");
  });

  it("opens the start page from the home screen", async () => {
    const h = world();
    await h.open(h.command);
    expect(h.launched[0]?.[1]).toBe("http://127.0.0.1:8787/");
  });

  it("names the pages it knows when given another, and opens nothing", async () => {
    const h = world();
    await h.open(h.command, "billing");
    expect(h.errors.join()).toContain("tasks, automations, usage, settings");
    expect(h.launched).toEqual([]);
    expect(h.probed).toEqual([]);
  });

  it.each([
    [{ env: { SSH_TTY: "/dev/pts/0" } }, "over SSH"],
    [{ platform: "linux" as const }, "no graphical session"],
    [{ opens: false }, "could not be opened"],
  ])("prints and copies the address when %o", async (options, why) => {
    const h = world(options);
    await h.open(h.command, "usage");
    expect(h.text()).toContain("http://127.0.0.1:8787/usage");
    expect(h.text()).toContain(why);
    expect(h.copied).toEqual(["http://127.0.0.1:8787/usage"]);
  });

  it("does not run an opener in a terminal reached over SSH", async () => {
    const h = world({ env: { SSH_CONNECTION: "1 2 3 4" } });
    await h.open(h.command, "usage");
    expect(h.launched).toEqual([]);
    expect(h.text()).toContain("forward");
  });

  it("says why instead of opening a blank page when the host serves none", async () => {
    const h = world({ page: "missing" });
    await h.open(h.command, "tasks");
    expect(h.text()).toContain("serves no web page");
    expect(h.text()).toContain("--web-dir");
    expect(h.launched).toEqual([]);
    expect(h.copied).toEqual([]);
  });

  it("does not open an address of a host that does not answer", async () => {
    const h = world({ page: "unreachable" });
    await h.open(h.command, "tasks");
    expect(h.text()).toContain("does not answer");
    expect(h.text()).toContain("http://127.0.0.1:8787/tasks");
    expect(h.launched).toEqual([]);
  });

  it("says where the token is, and puts none in the address", async () => {
    const h = world({
      token: true,
      url: "http://127.0.0.1:8787/?token=s3cret",
    });
    await h.open(h.command, "tasks");
    expect(h.launched).toEqual([["open", "http://127.0.0.1:8787/tasks"]]);
    expect(h.text()).toContain("access-token");
    expect(h.text()).not.toContain("s3cret");
    expect(h.controller.calls.join()).not.toContain("s3cret");
  });

  it("says it is not connected", async () => {
    const h = world();
    Object.assign(h.ctx, {
      connection: { getState: () => ({ phase: { name: "stopped" } }) },
    });
    await h.open(h.command, "tasks");
    expect(h.errors.join()).toContain("Not connected");
    expect(h.launched).toEqual([]);
  });

  it("closes on Esc", async () => {
    const h = world({ opens: false });
    await h.open(h.command, "tasks");
    await h.press(ESC);
    expect(h.closed()).toBe(1);
  });

  it("fits a long address in 40 by 10, in Chinese", async () => {
    const h = world({ opens: false, columns: 40, rows: 10, locale: "zh" });
    front(h, "0123456789abcdef0123456789abcdef");
    await h.open(h.command);
    expect(h.text()).toContain("打不开");
    expect(h.text()).toContain("http://127.0.0.1:8787/?");
    expect(h.screen.lines().every((line) => line.length <= 40)).toBe(true);
  });

  it.each([
    ["the arrows", "\u001B[B", "\u001B[A"],
    ["j and k", "j", "k"],
  ])("reads on in a short terminal with %s", async (_name, down, up) => {
    const h = world({ opens: false, columns: 40, rows: 8 });
    await h.open(h.command, "usage");
    const top = h.text();
    await h.press(down);
    expect(h.text()).not.toBe(top);
    await h.press(up);
    expect(h.text()).toBe(top);
  });

  it.each([
    ["typed", (h: ReturnType<typeof world>) => h.press("x")],
    [
      "switched away",
      async (h: ReturnType<typeof world>) =>
        h.screen.show(new Lines(() => "elsewhere")),
    ],
  ])(
    "does not take the focus of a user who has %s meanwhile",
    async (_name, act) => {
      const h = world({ opens: false });
      h.screen.show(new Lines(() => "before"));
      const run = h.command.run(h.ctx, "usage");
      await act(h);
      await run;
      await h.settle();
      expect(h.text()).not.toContain("could not be opened");
      expect(h.notes.join()).toContain("could not be opened");
      expect(h.notes.join()).toContain("http://127.0.0.1:8787/usage");
    },
  );
});
