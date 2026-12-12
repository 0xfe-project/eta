/**
 * Web search tests (`web_search` on `@searxng-js/searxng` + `@searxng-js/searchkit`) and
 * shared private-network allowlist helpers (`egress.ts`).
 */
import type { PrivateNetworkConfig } from "@eta/client-contracts";
import type { KernelTool } from "@eta/core";
import type { SearxngServer } from "@searxng-js/searxng";
import { EgressPolicy } from "@searxng-js/sex-egress";
import { describe, expect, it, vi } from "vitest";
import { FAKE_IP_NETWORKS, privateNetworkAccessOf } from "../src/web/egress";
import { Web } from "../src/web/service";
import { webSessionTools } from "../src/web/tools";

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
