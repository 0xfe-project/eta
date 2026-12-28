/**
 * Web search tests (`web_search` on `@searxng-js/searxng` + `@searxng-js/searchkit`) and
 * shared private-network allowlist helpers (`egress.ts`).
 */
import type {
  PrivateNetworkConfig,
  ProvidersView,
  ServerFrame,
} from "@eta/client-contracts";
import type { KernelTool } from "@eta/core";
import type { SearxngServer } from "@searxng-js/searxng";
import { join } from "node:path";
import { setValue } from "@eta/core/storage";
import { DaemonLink, DaemonNode } from "@eta/daemon";
import { SESSION_CONFIG } from "@eta/harness";
import { FileSessionStore } from "@eta/server";
import { EgressPolicy } from "@searxng-js/sex-egress";
import { describe, expect, it, vi } from "vitest";
import { FAKE_IP_NETWORKS, privateNetworkAccessOf } from "../src/web/egress";
import { Web } from "../src/web/service";
import { webSessionTools } from "../src/web/tools";
import { until } from "./support/client";
import { machineView } from "./support/daemon";
import { testHost } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { remoteWorld, sessionOf } from "./support/remote";

const toolsOf = (web: Web): Map<string, KernelTool> =>
  new Map(
    webSessionTools(web)({ meta: {} } as never).map((tool) => [
      tool.name,
      tool,
    ]),
  );

async function runTool(
  tool: KernelTool | undefined,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ text: string; isError: boolean }> {
  if (tool === undefined) throw new Error("missing tool");
  const result = (await tool.execute(args, {
    toolCallId: "call-1",
    turn: 1,
    signal,
  })) as {
    content: Array<{ type: string; text?: string }>;
    isError?: boolean;
  };
  const text = result.content
    .filter(
      (part): part is { type: "text"; text: string } => part.type === "text",
    )
    .map((part) => part.text)
    .join("\n");
  return { text, isError: Boolean(result.isError) };
}

function fakeSearxngServer(
  searchImpl: (params: { q: string }) => Promise<{
    query: string;
    results: Array<{
      url: string | null;
      title: string;
      content: string;
      engine: string;
      engines: string[];
      positions: number[];
      score: number;
      category: string;
      template: string;
      parsed_url: null;
    }>;
    answers: [];
    corrections: [];
    infoboxes: [];
    suggestions: [];
    unresponsive_engines: [];
  }>,
) {
  let resolveExited!: (code: number | null) => void;
  const exited = new Promise<number | null>((resolve) => {
    resolveExited = resolve;
  });
  const stop = vi.fn(async () => {
    resolveExited(0);
  });
  const server: SearxngServer = {
    url: "http://127.0.0.1:19999",
    port: 19999,
    pid: 12345,
    executable: "/fake/searxng",
    exited,
    stop,
    client: {
      baseUrl: "http://127.0.0.1:19999",
      search: searchImpl as SearxngServer["client"]["search"],
      config: vi.fn(),
      health: vi.fn(async () => true),
    },
    [Symbol.asyncDispose]: stop,
  };
  return { server, stop };
}

describe("web_search modes and web_fetch removal", () => {
  it("defaults to off: registers no tools (no web_fetch, no web_search) and starts no process", async () => {
    const startSearxng = vi.fn();
    const web = new Web({
      startSearxng,
      warn: () => {},
    });
    expect(web.searchable).toBe(false);
    expect(web.hasManagedServer).toBe(false);
    expect([...toolsOf(web).keys()]).toEqual([]);
    expect(toolsOf(web).has("web_fetch")).toBe(false);
    expect(startSearxng).not.toHaveBeenCalled();

    await expect(web.search({ query: "bun" })).rejects.toMatchObject({
      code: "SEARCH_DISABLED",
    });
    await web.close();
  });

  it("lazily starts built-in SearXNG on first search and stops it on mode switch or close", async () => {
    const { server, stop } = fakeSearxngServer(async ({ q }) => ({
      query: q,
      results: [
        {
          url: "https://bun.sh/docs",
          title: "Bun Docs",
          content: "Fast JavaScript runtime",
          engine: "duckduckgo",
          engines: ["duckduckgo"],
          positions: [1],
          score: 1,
          category: "general",
          template: "default.html",
          parsed_url: null,
        },
        {
          url: "http:///go/v1/redirect",
          title: "Unopenable",
          content: "Skipped",
          engine: "brave",
          engines: ["brave"],
          positions: [2],
          score: 0.5,
          category: "general",
          template: "default.html",
          parsed_url: null,
        },
      ],
      answers: [],
      corrections: [],
      infoboxes: [],
      suggestions: [],
      unresponsive_engines: [],
    }));
    const startSearxng = vi.fn(async () => server);

    const web = new Web({
      startSearxng,
      warn: () => {},
    });
    const getTools = webSessionTools(web);
    expect(getTools({ meta: {} } as never)).toEqual([]);

    // Enable searxng mode: tool is registered, but child process is NOT started yet.
    web.setSearchConfig({ mode: "searxng" });
    expect(web.searchable).toBe(true);
    expect(startSearxng).not.toHaveBeenCalled();
    expect(web.hasManagedServer).toBe(false);
    expect(getTools({ meta: {} } as never).map((t) => t.name)).toEqual([
      "web_search",
    ]);

    // First search lazily starts SearXNG and returns formatted results.
    const { text, isError } = await runTool(toolsOf(web).get("web_search"), {
      query: "bun runtime",
      limit: 5,
    });
    expect(isError).toBe(false);
    expect(startSearxng).toHaveBeenCalledTimes(1);
    expect(web.hasManagedServer).toBe(true);
    expect(text).toContain("1. Bun Docs");
    expect(text).toContain("https://bun.sh/docs");
    expect(text).not.toContain("Unopenable");

    // Switching back to off stops the managed SearXNG server and unregisters web_search.
    web.setSearchConfig({ mode: "off" });
    expect(web.searchable).toBe(false);
    expect(getTools({ meta: {} } as never)).toEqual([]);
    await new Promise((r) => setTimeout(r, 10));
    expect(stop).toHaveBeenCalledTimes(1);

    await web.close();
  });

  it("stops managed SearXNG on web.close()", async () => {
    const { server, stop } = fakeSearxngServer(async ({ q }) => ({
      query: q,
      results: [],
      answers: [],
      corrections: [],
      infoboxes: [],
      suggestions: [],
      unresponsive_engines: [],
    }));
    const web = new Web({
      startSearxng: async () => server,
      warn: () => {},
    });
    web.setSearchConfig({ mode: "searxng" });
    await web.search({ query: "hello" });
    expect(stop).not.toHaveBeenCalled();

    await web.close();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(web.hasManagedServer).toBe(false);
  });

  it("uses @searxng-js/searchkit for third-party providers and hides tool without API key", async () => {
    const fetchMock = vi.fn(async (request: Request) => {
      expect(request.headers.get("X-Subscription-Token")).toBe("BSA-test-key");
      return new Response(
        JSON.stringify({
          web: {
            results: [
              {
                title: "Eta Project",
                url: "https://github.com/0xfe-project/eta",
                description: "Agent workspace",
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const startSearxng = vi.fn();
    const web = new Web({
      startSearxng,
      fetch: fetchMock,
      warn: () => {},
    });

    // Missing API key -> not searchable
    web.setSearchConfig({ mode: "provider", provider: "brave" });
    expect(web.searchable).toBe(false);
    expect([...toolsOf(web).keys()]).toEqual([]);

    // With API key -> searchable via searchkit HTTP, no SearXNG process started
    web.setSearchConfig({
      mode: "provider",
      provider: "brave",
      apiKey: "BSA-test-key",
    });
    expect(web.searchable).toBe(true);
    expect([...toolsOf(web).keys()]).toEqual(["web_search"]);

    const { text, isError } = await runTool(toolsOf(web).get("web_search"), {
      query: "eta project",
      limit: 3,
    });
    expect(isError).toBe(false);
    expect(startSearxng).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(text).toContain("1. Eta Project");
    expect(text).toContain("https://github.com/0xfe-project/eta");

    // Auth failure does not leak the API key
    const authFailWeb = new Web({
      fetch: async () =>
        new Response("invalid token BSA-secret", { status: 401 }),
      warn: () => {},
    });
    authFailWeb.setSearchConfig({
      mode: "provider",
      provider: "brave",
      apiKey: "BSA-secret",
    });
    const failed = await runTool(toolsOf(authFailWeb).get("web_search"), {
      query: "eta",
    });
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain("AUTH:");
    expect(failed.text).not.toContain("BSA-secret");
  });

  it("supports DeepSeek Search and Keenable via @searxng-js/searchkit 0.2.0", async () => {
    const seen: { url: string; auth: string | null; key: string | null }[] = [];
    const web = new Web({
      fetch: async (request) => {
        seen.push({
          url: request.url,
          auth: request.headers.get("authorization"),
          key: request.headers.get("x-api-key"),
        });
        if (request.url.includes("api.deepseek.com")) {
          return Response.json({
            type: "text",
            results: [
              {
                title: "DeepSeek Result",
                url: "https://deepseek.example/hit",
                snippet: "DeepSeek snippet",
                rerank_score: 2.1,
              },
            ],
          });
        }
        return Response.json({
          id: "req-1",
          results: [
            {
              title: "Keenable Result",
              url: "https://keenable.example/hit",
              snippet: "Keenable snippet",
            },
          ],
        });
      },
      warn: () => {},
    });

    web.setSearchConfig({
      mode: "provider",
      provider: "deepseek",
      apiKey: "ds-test-key",
    });
    const ds = await runTool(toolsOf(web).get("web_search"), {
      query: "eta deepseek",
      limit: 3,
    });
    expect(ds.isError).toBe(false);
    expect(ds.text).toContain("DeepSeek Result");
    expect(seen[0]).toEqual({
      url: "https://api.deepseek.com/v1/tools/search",
      auth: "Bearer ds-test-key",
      key: null,
    });

    web.setSearchConfig({
      mode: "provider",
      provider: "keenable",
      apiKey: "kn-test-key",
    });
    const kn = await runTool(toolsOf(web).get("web_search"), {
      query: "eta keenable",
      limit: 3,
    });
    expect(kn.isError).toBe(false);
    expect(kn.text).toContain("Keenable Result");
    expect(seen[1]).toEqual({
      url: "https://api.keenable.ai/v1/search",
      auth: null,
      key: "kn-test-key",
    });
  });
});

describe("privateNetworkAccessOf and FAKE_IP_NETWORKS", () => {
  it("always allows fake-IP ranges and honors configured allow/loopback", async () => {
    expect(FAKE_IP_NETWORKS).toEqual(["198.18.0.0/15", "2001:2::/48"]);

    const closed = privateNetworkAccessOf(undefined);
    expect(closed.open).toBe(false);
    const closedPolicy = new EgressPolicy({
      allowPrivateNetwork: closed.access,
    });
    expect(await closedPolicy.allows(new URL("http://198.18.0.1/"))).toBe(true);
    expect(await closedPolicy.allows(new URL("http://[2001:2::1]/"))).toBe(
      true,
    );
    expect(await closedPolicy.allows(new URL("http://192.168.1.1/"))).toBe(
      false,
    );

    const config: PrivateNetworkConfig = {
      allow: ["192.168.1.0/24"],
      loopback: true,
      invalid: [],
    };
    const opened = privateNetworkAccessOf(config);
    expect(opened.open).toBe(true);
    expect(opened.access).toMatchObject({ loopback: true });
    const openedPolicy = new EgressPolicy({
      allowPrivateNetwork: opened.access,
    });
    expect(await openedPolicy.allows(new URL("http://192.168.1.50/"))).toBe(
      true,
    );
    expect(await openedPolicy.allows(new URL("http://127.0.0.1/"))).toBe(true);
  });
});

function providersConfigOf(frames: ServerFrame[]): ProvidersView | undefined {
  let config: ProvidersView | undefined;
  for (const frame of frames) {
    if (frame.type !== "state" || frame.target !== "providers") continue;
    const sections = frame.snapshot?.sections ?? frame.patch?.sections;
    if (sections?.config !== undefined)
      config = sections.config as ProvidersView;
  }
  return config;
}

describe("web_search journal upgrade and live toggle sync", () => {
  it("reopens legacy sessions pinning web_fetch and web_search under default off across Captain, group chat, task, and remote daemon sessions", async () => {
    const { models } = scriptedModels((request) => {
      if (request.last.includes("[eta.ask depth")) return say("nested ok");
      if (request.lastRole === "toolResult") {
        if (
          request.system.includes("In this task you are") &&
          request.last.includes("hasSearch")
        ) {
          return call("finish_task", { summary: "task reopened ok" });
        }
        return say(`ok:${request.last}`);
      }
      if (request.last.includes("verify-upgrade")) {
        return call("esmrun", {
          script: [
            'import eta from "eta";',
            'const nested = await eta.ask("check nested");',
            '({ status: nested.status, hasSearch: "web_search" in eta.platform });',
          ].join("\n"),
        });
      }
      if (request.last.includes("verify-task-upgrade")) {
        return call("esmrun", {
          script: [
            'import eta from "eta";',
            'const nested = await eta.ask("check nested task");',
            '({ status: nested.status, hasSearch: "web_search" in eta.platform });',
          ].join("\n"),
        });
      }
      if (
        request.system.includes("In this task you are") &&
        request.last.includes("init-task")
      ) {
        return call("finish_task", { summary: "first task pass" });
      }
      return say("init ok");
    });

    const warnings: string[] = [];
    const r = await remoteWorld({
      web: true,
      captain: true,
      models,
      warn: (msg) => warnings.push(msg),
    });

    // 1. Captain direct conversation
    const direct = (await r.client.call("captain", "direct", {})) as {
      conversationId: string;
    };
    await r.watch(direct.conversationId);
    const capInit = await r.send(direct.conversationId, "init-captain");
    expect(
      (await r.settled(direct.conversationId, capInit.replies[0]!.id)).status,
    ).toBe("done");
    const captainSessionId = sessionOf(r, direct.conversationId)!;

    // 2. Local group chat + built-in task session
    const localAda = await r.agent("LocalAda");
    const localProject = await r.project();
    const localGroup = await r.group(
      localProject.id,
      [localAda.id],
      "Local Group",
    );
    await r.watch(localGroup.id);
    const localInit = await r.send(localGroup.id, "init-local");
    expect(
      (await r.settled(localGroup.id, localInit.replies[0]!.id)).status,
    ).toBe("done");
    const localSessionId = sessionOf(r, localGroup.id)!;

    const task = r.host.product.board.create(
      {
        title: "Legacy task",
        description: "init-task",
        status: "todo",
        conversationId: localGroup.id,
        workspace: "local",
      },
      { kind: "agent", agentId: localAda.id },
    );
    await until(
      () =>
        r.host.db
          .query<{ status: string }, [string]>(
            "SELECT status FROM task_run WHERE task_id = ? ORDER BY created_at, rowid",
          )
          .get(task.id)?.status === "completed",
    );
    const taskSessionId = r.host.db
      .query<{ session_id: string | null }, [string]>(
        "SELECT session_id FROM task_run WHERE task_id = ? ORDER BY created_at, rowid",
      )
      .get(task.id)!.session_id!;

    // 3. Remote eta-daemon group chat
    const { group: remoteGroup } = await r.agents("RemoteAda");
    const remoteInit = await r.send(remoteGroup.id, "init-remote");
    expect(
      (await r.settled(remoteGroup.id, remoteInit.replies[0]!.id)).status,
    ).toBe("done");
    const remoteSessionId = sessionOf(r, remoteGroup.id)!;

    // Pin stale `["web_search", "web_fetch"]` into all 4 journals on disk and close them.
    for (const id of [captainSessionId, localSessionId, taskSessionId]) {
      const managed = (await r.host.server.sessions.session(id))!;
      const pinned = managed.session.config.activeToolNames;
      managed.session.kernel.config.update({
        activeToolNames: [...pinned, "web_search", "web_fetch"],
      });
      await managed.session.journaling.flush();
      await r.host.server.sessions.close(id);
    }

    await r.daemon.stop();
    await until(
      () => machineView(r.client, r.daemon.machineId)?.status === "offline",
    );
    const daemonStore = new FileSessionStore({
      root: join(r.daemon.dataDir, "sessions"),
    });
    const storedRemote = (await daemonStore.open(remoteSessionId))!;
    const storedConfig = (await storedRemote.storage.getValue(SESSION_CONFIG))!
      .value;
    await storedRemote.storage.commit([
      setValue(SESSION_CONFIG, {
        ...storedConfig,
        activeToolNames: [
          ...storedConfig.activeToolNames,
          "web_search",
          "web_fetch",
        ],
      }),
    ]);
    await daemonStore.close();

    const daemonWarnings: string[] = [];
    const node2 = new DaemonNode({
      dataDir: r.daemon.dataDir,
      home: r.daemon.dataDir,
      version: "test",
      warn: (msg) => daemonWarnings.push(msg),
    });
    await node2.start();
    const link2 = new DaemonLink({
      identity: r.daemon.identity,
      server: node2,
      backoff: { minMs: 20, maxMs: 100 },
    });
    link2.start();
    try {
      await until(
        () => machineView(r.client, r.daemon.machineId)?.status === "online",
      );

      // Reopen and run esmrun + eta.ask across Captain, local group, task, and remote daemon.
      const capTurn = await r.send(direct.conversationId, "verify-upgrade");
      const capDone = await r.settled(
        direct.conversationId,
        capTurn.replies[0]!.id,
      );
      expect(capDone.status).toBe("done");
      expect(capDone.text).toContain('"hasSearch": false');

      const localTurn = await r.send(localGroup.id, "verify-upgrade");
      const localDone = await r.settled(
        localGroup.id,
        localTurn.replies[0]!.id,
      );
      expect(localDone.status).toBe("done");
      expect(localDone.text).toContain('"hasSearch": false');

      await r.client.call("tasks", "comment", {
        taskId: task.id,
        body: "verify-task-upgrade",
      });
      await until(
        () =>
          r.host.db
            .query<{ status: string }, [string]>(
              "SELECT status FROM task_run WHERE task_id = ? ORDER BY created_at, rowid",
            )
            .all(task.id)
            .map((row) => row.status)
            .join(",") === "completed,completed",
      );

      const remoteTurn = await r.send(remoteGroup.id, "verify-upgrade");
      const remoteDone = await r.settled(
        remoteGroup.id,
        remoteTurn.replies[0]!.id,
      );
      expect(remoteDone.status).toBe("done");
      expect(remoteDone.text).toContain('"hasSearch": false');

      for (const id of [captainSessionId, localSessionId, taskSessionId]) {
        const reopened = (await r.host.server.sessions.session(id))!;
        expect(reopened.session.config.activeToolNames).not.toContain(
          "web_fetch",
        );
        expect(reopened.session.config.activeToolNames).not.toContain(
          "web_search",
        );
      }
      expect(warnings.join("\n")).toContain(
        "took disabled web_search off its pin",
      );
      expect(daemonWarnings.join("\n")).toContain(
        "took disabled web_search off its pin",
      );
    } finally {
      await link2.stop();
      await node2.close();
    }
  }, 30_000);

  it("syncs open sessions, esmrun d.ts, sessionStamp, and remote daemon on live setWebSearch toggles and restart", async () => {
    const { server } = fakeSearxngServer(async ({ q }) => ({
      query: q,
      results: [
        {
          url: "https://bun.sh/docs",
          title: "Bun Docs",
          content: "Fast JS",
          engine: "duckduckgo",
          engines: ["duckduckgo"],
          positions: [1],
          score: 1,
          category: "general",
          template: "default.html",
          parsed_url: null,
        },
      ],
      answers: [],
      corrections: [],
      infoboxes: [],
      suggestions: [],
      unresponsive_engines: [],
    }));
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          web: {
            results: [
              {
                title: "Brave Result",
                url: "https://example.com",
                description: "Provider snippet",
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { models, requests } = scriptedModels((request) => {
      if (request.last.includes("[eta.ask depth")) return say("nested-ok");
      if (request.lastRole === "toolResult") {
        return say(`result:${request.last}`);
      }
      if (request.last.includes("check-platform")) {
        return call("esmrun", {
          script: [
            'import eta from "eta";',
            '({ hasSearch: "web_search" in eta.platform });',
          ].join("\n"),
        });
      }
      if (request.last.includes("run-search")) {
        return call("esmrun", {
          script: [
            'import eta from "eta";',
            'await eta.platform.web_search({ query: "bun" });',
          ].join("\n"),
        });
      }
      if (request.last.includes("check-reopen")) {
        return call("esmrun", {
          script: [
            'import eta from "eta";',
            'const nested = await eta.ask("nested check");',
            '({ status: nested.status, hasSearch: "web_search" in eta.platform });',
          ].join("\n"),
        });
      }
      return say("ok");
    });

    const r = await remoteWorld({
      web: { startSearxng: async () => server, fetch: fetchMock },
      models,
    });
    const localAda = await r.agent("LocalAda");
    const localProject = await r.project();
    const localGroup = await r.group(
      localProject.id,
      [localAda.id],
      "Local Live",
    );
    await r.watch(localGroup.id);
    const { group: remoteGroup } = await r.agents("RemoteAda");

    r.client.subscribe("providers");
    await until(() => providersConfigOf(r.client.frames) !== undefined);
    let revision = providersConfigOf(r.client.frames)!.revision;

    // 1. Default `off`: web_search is absent on open local + remote sessions.
    const offLocal = await r.send(localGroup.id, "check-platform");
    const offLocalDone = await r.settled(
      localGroup.id,
      offLocal.replies[0]!.id,
    );
    expect(offLocalDone.status).toBe("done");
    expect(offLocalDone.text).toContain('"hasSearch": false');
    const localSessionId = sessionOf(r, localGroup.id)!;
    const localManaged = (await r.host.server.sessions.session(
      localSessionId,
    ))!;
    expect(localManaged.session.kernel.tools.get("web_search")).toBeUndefined();
    expect(localManaged.session.config.activeToolNames).not.toContain(
      "web_search",
    );
    expect(
      localManaged.session.kernel.tools.get("esmrun")!.description,
    ).not.toContain("web_search(");

    const offRemote = await r.send(remoteGroup.id, "check-platform");
    const offRemoteDone = await r.settled(
      remoteGroup.id,
      offRemote.replies[0]!.id,
    );
    expect(offRemoteDone.status).toBe("done");
    expect(offRemoteDone.text).toContain('"hasSearch": false');

    // 2. Toggle `off -> searxng`: already-open local session updates immediately in place,
    // and sessionStamp change syncs remote daemon on next turn.
    const r1 = (await r.client.call("providers", "setWebSearch", {
      mode: "searxng",
      revision,
    })) as { revision: string };
    revision = r1.revision;
    expect(localManaged.session.kernel.tools.get("web_search")).toBeDefined();
    expect(localManaged.session.config.activeToolNames).toContain("web_search");
    expect(
      localManaged.session.kernel.tools.get("esmrun")!.description,
    ).toContain("web_search(");

    const onLocal = await r.send(localGroup.id, "run-search");
    const onLocalDone = await r.settled(localGroup.id, onLocal.replies[0]!.id);
    expect(onLocalDone.status).toBe("done");
    expect(onLocalDone.text).toContain("1. Bun Docs");

    const onRemote = await r.send(remoteGroup.id, "run-search");
    const onRemoteDone = await r.settled(
      remoteGroup.id,
      onRemote.replies[0]!.id,
    );
    expect(onRemoteDone.status).toBe("done");
    expect(onRemoteDone.text).toContain("1. Bun Docs");
    expect(requests.some((req) => req.tools.includes("web_search"))).toBe(true);

    // 3. Toggle `searxng -> provider`: remains active and uses third-party provider.
    const r2 = (await r.client.call("providers", "setWebSearch", {
      mode: "provider",
      provider: "brave",
      apiKey: "BSA-live",
      revision,
    })) as { revision: string };
    revision = r2.revision;
    const providerLocal = await r.send(localGroup.id, "run-search");
    const providerLocalDone = await r.settled(
      localGroup.id,
      providerLocal.replies[0]!.id,
    );
    expect(providerLocalDone.status).toBe("done");
    expect(providerLocalDone.text).toContain("1. Brave Result");

    // 4. Toggle `provider -> off`: current open local session drops web_search & pin immediately,
    // and remote daemon drops web_search via sessionStamp.
    const liveLocalBeforeOff = (await r.host.server.sessions.session(
      localSessionId,
    ))!;
    await r.client.call("providers", "setWebSearch", {
      mode: "off",
      revision,
    });
    expect(
      liveLocalBeforeOff.session.kernel.tools.get("web_search"),
    ).toBeUndefined();
    expect(liveLocalBeforeOff.session.config.activeToolNames).not.toContain(
      "web_search",
    );
    expect(
      liveLocalBeforeOff.session.kernel.tools.get("esmrun")!.description,
    ).not.toContain("web_search(");

    const offLocal2 = await r.send(localGroup.id, "check-platform");
    const offLocal2Done = await r.settled(
      localGroup.id,
      offLocal2.replies[0]!.id,
    );
    expect(offLocal2Done.status).toBe("done");
    expect(offLocal2Done.text).toContain('"hasSearch": false');

    const offRemote2 = await r.send(remoteGroup.id, "check-platform");
    const offRemote2Done = await r.settled(
      remoteGroup.id,
      offRemote2.replies[0]!.id,
    );
    expect(offRemote2Done.status).toBe("done");
    expect(offRemote2Done.text).toContain('"hasSearch": false');

    // 5. Host restart on the same dataDir under `off`: reopens cleanly without configured_tools_unavailable.
    const dataDir = r.host.dataDir;
    r.client.close();
    await r.daemon.stop();
    await r.host.close();

    const host2 = await testHost({ dataDir, web: true, models });
    const reopened = (await host2.server.sessions.session(localSessionId))!;
    expect(reopened.session.config.activeToolNames).not.toContain("web_search");
    reopened.session.kernel.inject({
      role: "user",
      content: [{ type: "text", text: "check-reopen" }],
      timestamp: 0,
    });
    const afterRestart = await reopened.session.runner.run();
    expect(afterRestart).toMatchObject({ status: "completed" });
    const finalMessage = reopened.session.runner.getTranscript().at(-1) as {
      content: { text?: string }[];
    };
    const finalText = finalMessage.content.map((p) => p.text ?? "").join("");
    expect(finalText).toContain("nested check");
    expect(finalText).toContain('"hasSearch": false');
  }, 30_000);
});
