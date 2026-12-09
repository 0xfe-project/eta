import type { KernelTool } from "@eta/core";
/**
 * Reading the web: `web_fetch` against a fixture site on loopback, `web_search` against a fake
 * SearXNG, and the two on an agent's session. Nothing here goes to the internet; the tests that
 * do (`ETA_WEB_LIVE=1`) are skipped otherwise.
 */
import type { Server } from "bun";
import { Buffer } from "node:buffer";
import { channel } from "node:diagnostics_channel";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { ProviderConfigStore } from "@eta/server";
import { AppError } from "@searxng-js/sex-scrape";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DiagnosticsStore } from "../src/diagnostics/store";
import { braveSearchProvider } from "../src/web/providers";
import { sliceText, Web } from "../src/web/service";
import {
  pageText,
  repairWebSearchPin,
  webSessionTools,
} from "../src/web/tools";
import { testHost } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const LONG = Array.from(
  { length: 200 },
  (_, i) =>
    `<p>Paragraph ${i} of the long page, with a few words to make it longer.</p>`,
).join("\n");

const PAGES: Record<string, string> = {
  "/article": `<!doctype html><html><head><title>The fixture article</title></head><body>
    <nav><a href="/">Home</a> <a href="/about">About</a></nav>
    <main><article><h1>The fixture article</h1>
    <p>This is the <strong>main content</strong> of a page served by the test itself.</p>
    <p>It has a second paragraph, so the extractor has something to keep.</p>
    </article></main>
    <footer>Footer text that only the whole page has</footer></body></html>`,
  "/long": `<!doctype html><html><head><title>Long</title></head><body><article><h1>Long</h1>${LONG}</article></body></html>`,
  "/empty": `<!doctype html><html><head></head><body></body></html>`,
};

let site: Server<undefined>;
let siteUrl: string;
const hits: string[] = [];

/** What the fake SearXNG was asked, and what it answers. */
const asked: URLSearchParams[] = [];
let searxStatus = 200;
let searx: Server<undefined>;
let searxUrl: string;

beforeAll(() => {
  site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      hits.push(pathname);
      if (pathname === "/moved")
        return Response.redirect(`${siteUrl}/article`, 302);
      // Where a page may send a fetch that the private-network list does not open.
      if (pathname === "/to-private")
        return Response.redirect("http://192.168.77.1/admin", 302);
      if (pathname === "/to-metadata")
        return Response.redirect(
          "http://169.254.169.254/latest/meta-data/",
          302,
        );
      const page = PAGES[pathname];
      return page === undefined
        ? new Response("not here", { status: 404 })
        : new Response(page, {
            headers: { "content-type": "text/html; charset=utf-8" },
          });
    },
  });
  siteUrl = `http://127.0.0.1:${site.port}`;
  searx = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== "/search")
        return new Response("no", { status: 404 });
      asked.push(url.searchParams);
      // A SearXNG that never answers this one: what a cancel has to cut short.
      if (url.searchParams.get("q") === "hang")
        return new Promise<Response>(() => {});
      if (searxStatus !== 200)
        return new Response("down", { status: searxStatus });
      const news = url.searchParams.get("categories") === "news";
      // What SearXNG's brave engine passes on since Brave cloaks its links: no host.
      const cloaked = (n: number) => ({
        url: `http:///go/v1/AaD_${n}`,
        title: `Cloaked ${n}`,
        content: "A result whose address only Brave knows",
      });
      const results =
        url.searchParams.get("q") === "cloaked"
          ? [
              cloaked(1),
              { url: "https://bun.sh/", title: "Bun", content: "Runtime" },
              cloaked(2),
              { url: "/relative", title: "Relative", content: "No scheme" },
              {
                url: "https://example.com/docs",
                title: "Docs",
                content: "Ref",
              },
              {
                url: "https://example.org/blog",
                title: "Blog",
                content: "Posts",
              },
            ]
          : news
            ? [
                {
                  url: "https://news.example.org/today",
                  title: "Today's story",
                  content: "What happened",
                  publishedDate: "2026-10-28T10:00:00Z",
                },
              ]
            : [
                {
                  url: "https://bun.sh/",
                  title: "Bun",
                  content: "A fast JavaScript runtime",
                },
                {
                  url: "https://example.com/docs",
                  title: "Docs",
                  content: "Reference",
                },
                {
                  url: "https://example.org/blog",
                  title: "Blog",
                  content: "Posts",
                },
              ];
      return Response.json({ results, unresponsive_engines: [] });
    },
  });
  searxUrl = `http://127.0.0.1:${searx.port}`;
});

const webs: Web[] = [];
afterEach(async () => {
  await Promise.all(webs.splice(0).map(async (web) => await web.close()));
  hits.length = 0;
  asked.length = 0;
  searxStatus = 200;
});

afterAll(async () => {
  await site.stop(true);
  await searx.stop(true);
});

function makeWeb(options: Partial<ConstructorParameters<typeof Web>[0]> = {}) {
  const warnings: string[] = [];
  const web = new Web({
    searchEnabled: true,
    warn: (message) => warnings.push(message),
    ...options,
  });
  webs.push(web);
  return { web, warnings };
}

/** The tools as a session gets them, by name. */
function toolsOf(web: Web): Map<string, KernelTool> {
  const tools = webSessionTools(web)({ meta: {} } as never);
  return new Map(tools.map((tool) => [tool.name, tool]));
}

async function run(
  tool: KernelTool | undefined,
  args: unknown,
  signal?: AbortSignal,
) {
  if (tool === undefined) throw new Error("no such tool");
  const result = (await tool.execute(args, {
    turn: 1,
    toolCallId: "t1",
    ...(signal === undefined ? {} : { signal }),
  })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  return {
    text: result.content.map((block) => block.text).join(""),
    isError: result.isError === true,
  };
}

describe("web_fetch", () => {
  it("returns a page's main content as Markdown, with its title and address", async () => {
    const { web } = makeWeb({ allowPrivateNetwork: true });
    const { text, isError } = await run(toolsOf(web).get("web_fetch"), {
      url: `${siteUrl}/moved`,
    });
    expect(isError).toBe(false);
    expect(text).toContain("Title: The fixture article");
    // The address the page ended up at, after the redirect.
    expect(text).toContain(`URL: ${siteUrl}/article`);
    expect(text).toContain("**main content**");
    expect(text).not.toContain("Footer text");
    // Short enough to come whole: nothing about parts.
    expect(text).not.toContain("Showing characters");
  });

  it("returns the whole page when asked", async () => {
    const { web } = makeWeb({ allowPrivateNetwork: true });
    const { text } = await run(toolsOf(web).get("web_fetch"), {
      url: `${siteUrl}/article`,
      onlyMainContent: false,
    });
    expect(text).toContain("Footer text");
  });

  it("refuses loopback, private and metadata addresses by default", async () => {
    const { web } = makeWeb();
    const fetch = toolsOf(web).get("web_fetch");
    for (const url of [
      `${siteUrl}/article`,
      "http://10.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
    ]) {
      const { text, isError } = await run(fetch, { url });
      expect(isError, url).toBe(true);
      expect(text, url).toMatch(/^PRIVATE_NETWORK_BLOCKED: /);
    }
    // Refused before a connection was made.
    expect(hits).toEqual([]);
  });

  it("refuses in words that say where to open it, not with a flag the host does not have", async () => {
    const { web } = makeWeb();
    const fetch = toolsOf(web).get("web_fetch");
    const privateRefusal = await run(fetch, { url: "http://10.0.0.1/" });
    expect(privateRefusal.text).toContain(
      "Settings › Network › Private network",
    );
    const loopback = await run(fetch, { url: `${siteUrl}/article` });
    expect(loopback.text).toContain("Allow local services (localhost)");
    const metadata = await run(fetch, { url: "http://169.254.169.254/" });
    expect(metadata.text).toContain("never fetched");
    for (const { text } of [privateRefusal, loopback, metadata])
      expect(text).not.toContain("allow-private-network");
  });

  it("cuts a long page into parts, says where the next starts, and reads on from its copy", async () => {
    const { web } = makeWeb({ allowPrivateNetwork: true, pageBytes: 2000 });
    const fetch = toolsOf(web).get("web_fetch");
    const first = await run(fetch, { url: `${siteUrl}/long` });
    const next = /offset=(\d+) for the next part/.exec(first.text);
    expect(next).not.toBeNull();
    expect(first.text).toMatch(/\[Showing characters 0-\d+ of \d+\./);
    expect(first.text).toContain("Paragraph 0 ");
    expect(first.text).not.toContain("Paragraph 199 ");

    // Every part, to the end, from one fetch of the page.
    let offset = Number(next![1]);
    let parts = 1;
    let last = first.text;
    while (true) {
      const part = await run(fetch, { url: `${siteUrl}/long`, offset });
      expect(part.isError).toBe(false);
      parts += 1;
      last = part.text;
      const more = /offset=(\d+) for the next part/.exec(part.text);
      if (more === null) break;
      expect(Number(more[1])).toBeGreaterThan(offset);
      offset = Number(more[1]);
    }
    expect(parts).toBeGreaterThan(2);
    expect(last).toContain("This is the end of the page.");
    expect(last).toContain("Paragraph 199 ");
    expect(hits.filter((path) => path === "/long")).toHaveLength(1);

    const past = await run(fetch, {
      url: `${siteUrl}/long`,
      offset: 10_000_000,
    });
    expect(past.isError).toBe(true);
    expect(past.text).toMatch(/^BAD_REQUEST: offset 10000000 is past the end/);
  });

  it("says so when a page has no text, and names a failed fetch", async () => {
    const { web } = makeWeb({ allowPrivateNetwork: true });
    const fetch = toolsOf(web).get("web_fetch");
    const empty = await run(fetch, { url: `${siteUrl}/empty` });
    expect(empty.text).toContain("(The page has no text content.)");
    const bad = await run(fetch, { url: "not a url" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/^[A-Z_]+: /);
  });

  it("stops when the call is cancelled", async () => {
    const { web } = makeWeb({ allowPrivateNetwork: true });
    const controller = new AbortController();
    controller.abort();
    const error: unknown = await web
      .fetchPage(`${siteUrl}/article`, {}, controller.signal)
      .catch((reason: unknown) => reason);
    expect(AppError.isInstance(error)).toBe(true);
    expect(error).toMatchObject({ code: "TIMEOUT" });
  });
});

describe("sliceText", () => {
  it("stays within the bytes, ends at a line break when one is near, and never splits a pair", () => {
    const text = "line one\nline two\nline three\n";
    expect(sliceText(text, 0, 20)).toEqual({
      text: "line one\nline two\n",
      end: 18,
    });
    expect(sliceText(text, 18, 100)).toEqual({
      text: "line three\n",
      end: text.length,
    });
    // Three bytes each: two fit in seven.
    expect(sliceText("中文字", 0, 7)).toEqual({ text: "中文", end: 2 });
    const emoji = "😀😀";
    expect(sliceText(emoji, 0, 5)).toEqual({ text: "😀", end: 2 });
    // A budget smaller than one character still moves on.
    expect(sliceText(emoji, 0, 1).end).toBe(2);
  });

  it("is what the tool's footer counts in", () => {
    const text = pageText({
      title: undefined,
      url: "https://example.com/",
      warning: "a warning",
      markdown: "abc",
      start: 3,
      end: 6,
      total: 9,
    });
    expect(text).toContain("Warning: a warning");
    expect(text).toContain(
      "[Showing characters 3-6 of 9. Call web_fetch with the same url and offset=6",
    );
  });
});

describe("web_search", () => {
  it("asks SearXNG and lists the results", async () => {
    const { web } = makeWeb({ searxngUrl: `${searxUrl}/` });
    const { text, isError } = await run(toolsOf(web).get("web_search"), {
      query: "bun runtime",
      limit: 2,
      timeRange: "week",
      lang: "en",
    });
    expect(isError).toBe(false);
    expect(text).toBe(
      "1. Bun\n   https://bun.sh/\n   A fast JavaScript runtime\n\n" +
        "2. Docs\n   https://example.com/docs\n   Reference",
    );
    const params = asked[0]!;
    expect(params.get("q")).toBe("bun runtime");
    expect(params.get("format")).toBe("json");
    expect(params.get("time_range")).toBe("week");
    expect(params.get("language")).toBe("en");
  });

  it("leaves out results with no address to open, and still lists as many as asked", async () => {
    const { web, warnings } = makeWeb({ searxngUrl: searxUrl });
    const search = toolsOf(web).get("web_search");
    const { text, isError } = await run(search, {
      query: "cloaked",
      limit: 2,
    });
    expect(isError).toBe(false);
    expect(text).toBe(
      "1. Bun\n   https://bun.sh/\n   Runtime\n\n" +
        "2. Docs\n   https://example.com/docs\n   Ref",
    );
    expect(warnings).toEqual([expect.stringContaining("/go/v1/")]);
    // Said once, however many searches meet them.
    await run(search, { query: "cloaked" });
    expect(warnings).toHaveLength(1);
  });

  it("lists news on their own, and keeps to the domains asked for", async () => {
    const { web } = makeWeb({ searxngUrl: searxUrl });
    const search = toolsOf(web).get("web_search");
    const news = await run(search, { query: "today", sources: ["news"] });
    expect(news.text).toContain("News:\n\n1. Today's story");
    expect(news.text).toContain("https://news.example.org/today");

    const only = await run(search, {
      query: "docs",
      includeDomains: ["example.com"],
    });
    expect(only.text).toContain("https://example.com/docs");
    expect(only.text).not.toContain("bun.sh");

    const both = await run(search, {
      query: "docs",
      includeDomains: ["example.com"],
      excludeDomains: ["bun.sh"],
    });
    expect(both.isError).toBe(true);
  });

  it("stops when the call is cancelled, whatever SearXNG is doing", async () => {
    const { web } = makeWeb({ searxngUrl: searxUrl });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    const { text, isError } = await run(
      toolsOf(web).get("web_search"),
      { query: "hang" },
      controller.signal,
    );
    expect(isError).toBe(true);
    expect(text).toMatch(/^TIMEOUT: Request cancelled/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("names a SearXNG that fails", async () => {
    searxStatus = 403;
    const { web } = makeWeb({ searxngUrl: searxUrl });
    const { text, isError } = await run(toolsOf(web).get("web_search"), {
      query: "x",
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/^SEARCH_BACKEND_ERROR: SearXNG returned HTTP 403/);
  });

  it("is off by default even when a SearXNG address is configured", () => {
    const { web } = makeWeb({ searxngUrl: searxUrl, searchEnabled: undefined });
    expect(web.searchable).toBe(false);
    expect([...toolsOf(web).keys()]).not.toContain("web_search");
    expect([...toolsOf(web).keys()]).toContain("web_fetch");
  });

  it("removes a stale search tool pin when search is not offered", () => {
    let active = ["web_fetch", "web_search", "other"];
    const session = {
      kernel: {
        config: {
          read: () => active,
          update: (next: { activeToolNames: string[] }) => {
            active = next.activeToolNames;
          },
        },
      },
    } as never;
    repairWebSearchPin(session, false);
    expect(active).toEqual(["web_fetch", "other"]);
    active = ["web_fetch", "web_search", "other"];
    repairWebSearchPin(session, true);
    expect(active).toEqual(["web_fetch", "web_search", "other"]);
  });

  it("chooses tools when each session opens, not when the host starts", () => {
    const { web } = makeWeb({ searxngUrl: searxUrl, searchEnabled: undefined });
    const sessionTools = webSessionTools(web);
    const names = () =>
      sessionTools({ meta: {} } as never).map((tool) => tool.name);
    expect(names()).toEqual(["web_fetch"]);
    web.setWebSearch({ enabled: true, backend: "searxng", provider: "brave" });
    expect(names()).toEqual(["web_fetch", "web_search"]);
    web.setWebSearch({ enabled: false, backend: "searxng", provider: "brave" });
    expect(names()).toEqual(["web_fetch"]);
  });

  it("uses Brave through the fixed endpoint and keeps the key out of the result", async () => {
    const seen: {
      url: string;
      token: string | null;
      redirect: RequestInit["redirect"];
    }[] = [];
    const { web, warnings } = makeWeb({
      searchEnabled: false,
      searchKey: () => "BSA-secret-value-123456",
      searchProvider: braveSearchProvider(async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const headers = new Headers(
          input instanceof Request ? input.headers : init?.headers,
        );
        seen.push({
          url,
          token: headers.get("x-subscription-token"),
          redirect: init?.redirect,
        });
        return Response.json({
          web: {
            results: [
              {
                title: "Brave result",
                url: "https://example.com/brave",
                description: "Found without echoing BSA-secret-value-123456",
              },
            ],
          },
        });
      }),
    });
    web.setWebSearch({
      enabled: true,
      backend: "provider",
      provider: "brave",
    });
    const { text, isError } = await run(toolsOf(web).get("web_search"), {
      query: "eta search",
      limit: 1,
    });
    expect(isError).toBe(false);
    expect(text).toContain("https://example.com/brave");
    expect(text).not.toContain("BSA-secret-value-123456");
    expect(JSON.stringify(warnings)).not.toContain("BSA-secret-value-123456");
    expect(seen).toEqual([
      {
        url: "https://api.search.brave.com/res/v1/web/search?q=eta+search&count=1",
        token: "BSA-secret-value-123456",
        redirect: "error",
      },
    ]);
  });

  it("does not expose a URL-encoded key returned by Brave", async () => {
    const secret = ["fixture", "?", "key-2468"].join("");
    const encoded = encodeURIComponent(secret);
    const provider = braveSearchProvider(async () =>
      Response.json({
        web: {
          results: [
            {
              title: `secret ${encoded}`,
              description: `secret ${encoded}`,
              url: "https://example.com/",
            },
            {
              title: "secret url",
              url: `https://example.com/?value=${encoded}`,
            },
          ],
        },
      }),
    );
    const results = await provider.search({ query: "test", limit: 5 }, secret);
    expect(JSON.stringify(results)).not.toContain(encoded);
    expect(results).toHaveLength(1);
  });

  it("does not reveal a key in an upstream exception or authentication error", async () => {
    const secret = "fixture-key-843523";
    for (const fetcher of [
      async () => {
        throw new Error(`upstream said ${secret}`);
      },
      async () => new Response(secret, { status: 401 }),
    ]) {
      const { web, warnings } = makeWeb({
        searchKey: () => secret,
        searchProvider: braveSearchProvider(fetcher),
      });
      web.setWebSearch({
        enabled: true,
        backend: "provider",
        provider: "brave",
      });
      const result = await run(toolsOf(web).get("web_search"), {
        query: "test",
      });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/^SEARCH_(BACKEND_ERROR|AUTH_FAILED): /);
      expect(JSON.stringify({ result, warnings })).not.toContain(secret);
    }
  });

  it("does not silently ignore filters Brave cannot honor", async () => {
    let called = false;
    const { web } = makeWeb({
      searchKey: () => "test-key-123456",
      searchProvider: braveSearchProvider(async () => {
        called = true;
        return Response.json({});
      }),
    });
    web.setWebSearch({ enabled: true, backend: "provider", provider: "brave" });
    const search = toolsOf(web).get("web_search");
    for (const extra of [
      { sources: ["news"] },
      { includeDomains: ["example.com"] },
      { excludeDomains: ["example.com"] },
      { timeRange: "week" },
      { lang: "en" },
    ]) {
      const result = await run(search, { query: "test", ...extra });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/^BAD_REQUEST: /);
    }
    expect(called).toBe(false);
  });

  it("does not call Brave when its key is missing", async () => {
    let called = false;
    const { web } = makeWeb({
      searchEnabled: false,
      searchProvider: braveSearchProvider(async () => {
        called = true;
        return Response.json({});
      }),
    });
    web.setWebSearch({
      enabled: true,
      backend: "provider",
      provider: "brave",
    });
    const { text, isError } = await run(toolsOf(web).get("web_search"), {
      query: "eta search",
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/^SEARCH_KEY_MISSING: /);
    expect(called).toBe(false);
  });

  it("is not offered where there is no SearXNG to run, and the host says so once", () => {
    const { web, warnings } = makeWeb({
      platform: { os: "linux", cpu: "arm64" },
    });
    expect(web.searchable).toBe(false);
    expect([...toolsOf(web).keys()]).toEqual(["web_fetch"]);
    expect(warnings).toEqual([expect.stringContaining("--searxng-url")]);

    const given = makeWeb({
      platform: { os: "linux", cpu: "arm64" },
      searxngUrl: searxUrl,
    });
    expect([...toolsOf(given.web).keys()]).toEqual(["web_fetch", "web_search"]);
  });
});

describe("the libraries' logs", () => {
  it("reach the host's warn for warnings and errors, and nothing else, until it closes", async () => {
    const { web, warnings } = makeWeb({ searxngUrl: searxUrl });
    const scrape = channel("searxng-js:sex:scrape");
    scrape.publish({ level: "debug", msg: "fetched" });
    scrape.publish({
      level: "warn",
      msg: "blocked",
      fields: { status: 403, url: "https://a/" },
    });
    channel("searxng-js:sex:searxng").publish({
      level: "error",
      msg: "keeps failing",
    });
    await web.close();
    scrape.publish({ level: "warn", msg: "after close" });
    expect(warnings).toEqual([
      "[eta] web: scrape: blocked status=403 url=https://a/",
      "[eta] web: searxng: keeps failing",
    ]);
  });
});

describe("on an agent's session", () => {
  it("keeps search opt-in, seals its key and scrubs diagnostics", async () => {
    const secret = "brave-secret-58273642";
    const diagnostics = new DiagnosticsStore(":memory:");
    const requestsToBrave: string[] = [];
    const scripted = scriptedModels((request) =>
      request.lastRole !== "toolResult" && request.tools.includes("web_search")
        ? call("web_search", { query: "fixture" })
        : say("done"),
    );
    const w = await world({
      models: scripted.models,
      diagnostics,
      tasks: { runs: false },
      web: {
        searxngUrl: searxUrl,
        searchProvider: braveSearchProvider(async (_input, init) => {
          requestsToBrave.push(
            new Headers(init?.headers).get("x-subscription-token") ?? "",
          );
          return Response.json({
            web: {
              results: [{ title: "Result", url: "https://example.com/" }],
            },
          });
        }),
      },
    });
    try {
      const ada = await w.agent("Ada");
      const project = await w.project();
      async function sendInNewSession(text = "hello") {
        const group = await w.group(
          project.id,
          [ada.id],
          `web-${scripted.requests.length}`,
        );
        await w.watch(group.id);
        const index = scripted.requests.length;
        const sent = await w.send(group.id, text);
        await w.settled(group.id, sent.replies[0]!.id);
        return scripted.requests[index]!.tools;
      }
      expect(await sendInNewSession()).toContain("web_fetch");
      expect(scripted.requests.at(-1)!.tools).not.toContain("web_search");

      const saved = await w.client.call("providers", "setWebSearchKey", {
        apiKey: secret,
      });
      expect(saved).toEqual({ hasKey: true });
      const configPath = join(w.host.dataDir, "config.json");
      const store = new ProviderConfigStore({ path: configPath });
      await w.client.call("providers", "setWebSearch", {
        revision: (await store.view()).revision,
        enabled: true,
        backend: "provider",
        provider: "brave",
      });
      expect(await sendInNewSession("search now")).toContain("web_search");
      expect(requestsToBrave).toEqual([secret]);
      expect(scripted.requests.at(-1)!.last).toContain("https://example.com/");
      expect(JSON.stringify(scripted.requests)).not.toContain(secret);
      expect(await readFile(configPath, "utf8")).not.toContain(secret);
      expect(JSON.stringify(w.client.frames)).not.toContain(secret);
      const row = w.host.db
        .query<{ value: Uint8Array }, []>(
          "SELECT value FROM credential WHERE integration = 'web' AND key = 'search' AND kind = 'brave'",
        )
        .get();
      expect(row).not.toBeNull();
      expect(Buffer.from(row!.value).toString()).not.toContain(secret);
      expect(w.host.product.webSearchKey.read()).toBe(secret);

      diagnostics.log({
        level: "warn",
        source: "search-test",
        message: `message ${secret}`,
        detail: `detail ${secret}`,
        attributes: { value: secret },
      });
      diagnostics.span({
        traceId: "trace",
        spanId: "span",
        parentId: null,
        kind: "tool",
        name: `search ${secret}`,
        startedAt: 1,
        endedAt: 2,
        ok: true,
        attributes: { value: secret },
      });
      const diagnosticText = JSON.stringify({
        logs: diagnostics.logs({}),
        trace: diagnostics.trace("trace"),
        scrubbed: diagnostics.scrub(`raw ${secret}`),
      });
      expect(diagnosticText).not.toContain(secret);
      expect(diagnosticText).toContain("[redacted]");

      await w.client.call("providers", "setWebSearch", {
        revision: (await store.view()).revision,
        enabled: false,
        backend: "provider",
        provider: "brave",
      });
      expect(await sendInNewSession()).not.toContain("web_search");
      expect(requestsToBrave).toEqual([secret]);
    } finally {
      await w.host.close();
      diagnostics.close();
    }
    const restarted = await testHost({
      dataDir: w.host.dataDir,
      web: true,
      tasks: { runs: false },
    });
    expect(restarted.product.webSearchKey.read()).toBe(secret);
    expect(
      (
        await new ProviderConfigStore({
          path: join(restarted.dataDir, "config.json"),
        }).view()
      ).webSearch,
    ).toMatchObject({ enabled: false, backend: "provider", provider: "brave" });
  });

  it("are offered and run in the host, and a host without them offers neither", async () => {
    const results: string[] = [];
    const steps = [
      call("web_search", { query: "bun runtime", limit: 1 }),
      call("web_fetch", { url: `${siteUrl}/article` }),
    ];
    const { models, requests } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") results.push(request.last);
      return steps[results.length] ?? say("done");
    });
    const w = await world({
      models,
      tasks: { runs: false },
      web: { searxngUrl: searxUrl, searchEnabled: true },
    });
    const store = new ProviderConfigStore({
      path: join(w.host.dataDir, "config.json"),
    });
    await w.client.call("providers", "setWebSearch", {
      revision: (await store.view()).revision,
      enabled: true,
      backend: "searxng",
      provider: "brave",
    });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id]);
    await w.watch(group.id);
    const sent = await w.send(group.id, "look it up");
    const reply = await w.settled(group.id, sent.replies[0]!.id);
    expect(reply.text).toBe("done");
    expect(requests[0]!.tools).toEqual(
      expect.arrayContaining(["web_fetch", "web_search"]),
    );
    expect(results[0]).toContain("https://bun.sh/");
    // The host's own guard: the fixture is on loopback, so the agent cannot read it.
    expect(results[1]).toMatch(/^PRIVATE_NETWORK_BLOCKED: /);

    const none = scriptedModels(() => say("ok"));
    const bare = await world({ models: none.models, tasks: { runs: false } });
    const bob = await bare.agent("Bob");
    const theirs = await bare.project();
    const chat = await bare.group(theirs.id, [bob.id]);
    await bare.watch(chat.id);
    const hello = await bare.send(chat.id, "hi");
    await bare.settled(chat.id, hello.replies[0]!.id);
    expect(none.requests[0]!.tools).not.toContain("web_fetch");
    expect(none.requests[0]!.tools).not.toContain("web_search");
  });
});

// The internet, and the SearXNG the host runs itself: `ETA_WEB_LIVE=1 bun --bun vitest --run web`.
describe.skipIf(process.env.ETA_WEB_LIVE !== "1")("live", () => {
  it("fetches a public page", async () => {
    const { web } = makeWeb();
    const { text, isError } = await run(toolsOf(web).get("web_fetch"), {
      url: "https://example.com/",
    });
    expect(isError).toBe(false);
    expect(text).toContain("Example Domain");
  });

  it("searches with the managed SearXNG", { timeout: 120_000 }, async () => {
    const { web } = makeWeb();
    expect(web.searchable).toBe(true);
    const { text, isError } = await run(toolsOf(web).get("web_search"), {
      query: "bun javascript runtime",
    });
    expect(isError, text).toBe(false);
    expect(text).toMatch(/^1\. /);
  });
});

/** `web.privateNetwork` as the config store reports it. */
function privateNetwork(
  allow: string[],
  loopback = false,
  invalid: { entry: string; reason: "syntax" | "prefix" | "never" }[] = [],
) {
  return { allow, loopback, invalid };
}

describe("web_fetch and the private-network list", () => {
  it("reaches local services only while their switch is on, and follows the config without a restart", async () => {
    const { web, warnings } = makeWeb();
    const fetch = toolsOf(web).get("web_fetch");
    expect((await run(fetch, { url: `${siteUrl}/article` })).text).toMatch(
      /^PRIVATE_NETWORK_BLOCKED: /,
    );

    // A list alone does not open loopback, even one that covers every address.
    web.setPrivateNetwork(privateNetwork(["0.0.0.0/0", "::/0"]));
    expect((await run(fetch, { url: `${siteUrl}/article` })).text).toMatch(
      /^PRIVATE_NETWORK_BLOCKED: /,
    );

    web.setPrivateNetwork(privateNetwork([], true));
    const opened = await run(fetch, { url: `${siteUrl}/moved` });
    expect(opened.isError).toBe(false);
    expect(opened.text).toContain("**main content**");

    // Off again: the next fetch is refused, and no copy of the page is read on from.
    web.setPrivateNetwork(undefined);
    expect(
      (await run(fetch, { url: `${siteUrl}/long`, offset: 10 })).text,
    ).toMatch(/^PRIVATE_NETWORK_BLOCKED: /);
    expect(warnings.join("\n")).toContain("local services (loopback) on");
    expect(warnings.at(-1)).toContain("private network: closed");
  });

  it("lets a listed private address through and refuses an unlisted one", async () => {
    // 192.0.2.0/24 is a documentation network: nothing answers there, so an allowed fetch ends
    // in a connection failure or a timeout instead of a refusal.
    const { web } = makeWeb({ timeoutMs: 1_500 });
    web.setPrivateNetwork(privateNetwork(["192.0.2.0/24"]));
    const fetch = toolsOf(web).get("web_fetch");
    const allowed = await run(fetch, { url: "http://192.0.2.10/" });
    expect(allowed.isError).toBe(true);
    expect(allowed.text).not.toMatch(/^PRIVATE_NETWORK_BLOCKED/);
    const refused = await run(fetch, { url: "http://198.51.100.10/" });
    expect(refused.text).toMatch(/^PRIVATE_NETWORK_BLOCKED: .*Private network/);
    // A port on the entry opens that port only.
    web.setPrivateNetwork(privateNetwork(["192.0.2.10:8080"]));
    expect((await run(fetch, { url: "http://192.0.2.10/" })).text).toMatch(
      /^PRIVATE_NETWORK_BLOCKED: /,
    );
  });

  it("never reaches metadata or link-local addresses, even when the list names them", async () => {
    const { web } = makeWeb();
    web.setPrivateNetwork(
      privateNetwork(["169.0.0.0/8", "fe80::/9", "0.0.0.0/0", "::/0"], true),
    );
    const fetch = toolsOf(web).get("web_fetch");
    for (const url of [
      "http://169.254.169.254/latest/meta-data/",
      "http://169.254.10.1/",
      "http://[fe80::1]/",
      "http://[fd00:ec2::254]/",
    ]) {
      const { text } = await run(fetch, { url });
      expect(text, url).toMatch(/^PRIVATE_NETWORK_BLOCKED: .*never fetched/);
    }
  });

  it("checks every redirect: a page that sends the fetch to an unlisted or metadata address is refused", async () => {
    const { web } = makeWeb();
    web.setPrivateNetwork(privateNetwork(["10.0.0.0/8", "169.0.0.0/8"], true));
    const fetch = toolsOf(web).get("web_fetch");
    const unlisted = await run(fetch, { url: `${siteUrl}/to-private` });
    expect(unlisted.text).toMatch(/^PRIVATE_NETWORK_BLOCKED: 192\.168\.77\.1/);
    const metadata = await run(fetch, { url: `${siteUrl}/to-metadata` });
    expect(metadata.text).toMatch(
      /^PRIVATE_NETWORK_BLOCKED: 169\.254\.169\.254 .*never fetched/,
    );
  });

  it("logs and ignores an entry that is not valid, and the others apply", async () => {
    const { web, warnings } = makeWeb();
    web.setPrivateNetwork(
      privateNetwork(["10.0.0.0/33", "192.0.2.0/24"], true, [
        { entry: "10.0.0.0/33", reason: "prefix" },
      ]),
    );
    expect(warnings).toContainEqual(
      expect.stringContaining('ignoring "10.0.0.0/33"'),
    );
    expect(warnings).toContainEqual(
      expect.stringContaining("web_fetch may reach 192.0.2.0/24;"),
    );
    const fetch = toolsOf(web).get("web_fetch");
    expect((await run(fetch, { url: `${siteUrl}/article` })).isError).toBe(
      false,
    );
    // The same config again is not a change, and says nothing.
    const before = warnings.length;
    web.setPrivateNetwork(
      privateNetwork(["10.0.0.0/33", "192.0.2.0/24"], true, [
        { entry: "10.0.0.0/33", reason: "prefix" },
      ]),
    );
    expect(warnings.length).toBe(before);
  });
});
