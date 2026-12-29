/**
 * The read-only adapters of task watches (#1285, D2 and F2): `github_pr` asks the API with the
 * host's token when there is one and runs `gh` on the task's machine when there is not, with one
 * result either way; `http` is one GET. Both fit in 16 KiB, redact, and stop at their own deadline.
 *
 * Every token here is made up at run time, and none is a real one.
 */
import type { SshResult, SshRunOptions, SshTransport } from "@eta/ssh";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  hostGithubToken,
  partialCiFailureGuidance,
  probeGithubPr,
  probeHttp,
  WATCH_RESULT_CAP,
} from "../src/watches/adapters";

/** Shaped like a classic personal access token, so the shape rules would catch it too. */
const FAKE_TOKEN = `gh${"p_"}${"FAKEtoken0".repeat(4)}`;
/** Shaped like nothing: only knowing the value can take it out. */
const PLAIN_TOKEN = "plain-not-a-real-token-0123456789";

const size = (value: unknown): number =>
  Buffer.byteLength(JSON.stringify(value), "utf8");

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const PR = {
  number: 7,
  title: "Add the thing",
  state: "open",
  draft: false,
  merged: false,
  merged_at: null,
  html_url: "https://github.com/o/r/pull/7",
  head: { sha: "abc123" },
};

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** A fetch that answers GitHub's three reads, and remembers what it was asked. */
function githubApi(
  runs: unknown[] = [],
  statuses: unknown[] = [],
): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const stub = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/pulls/7")) return json(PR);
    if (url.includes("/check-runs")) return json({ check_runs: runs });
    if (url.includes("/status")) return json({ statuses });
    return json({ message: "Not Found" }, 404);
  }) as typeof fetch;
  return { fetch: stub, calls };
}

/** A machine that answers `gh` from a table, and remembers the scripts it ran. */
function machine(
  answer: (script: string, options?: SshRunOptions) => Promise<SshResult>,
): { transport: SshTransport; scripts: string[] } {
  const scripts: string[] = [];
  const transport: SshTransport = {
    home: "/home/x",
    overSsh: false,
    run: async (script, options) => {
      scripts.push(script);
      return answer(script, options);
    },
    close: async () => {},
  };
  return { transport, scripts };
}

const ok = (value: unknown, code = 0): SshResult => ({
  code,
  stdout: JSON.stringify(value),
  stderr: "",
});

const noFetch = (() => {
  throw new Error("fetch must not be used");
}) as unknown as typeof fetch;

describe("github_pr", () => {
  it("asks the API with the host's token, and never runs gh", async () => {
    const api = githubApi(
      [
        {
          name: "Linux",
          status: "completed",
          conclusion: "success",
          html_url: "https://github.com/o/r/runs/1",
          app: { name: "GitHub Actions" },
        },
        { name: "macOS", status: "in_progress", conclusion: null },
        { name: "Windows", status: "completed", conclusion: "failure" },
      ],
      [{ context: "deploy", state: "pending", target_url: null }],
    );
    const { transport, scripts } = machine(async () => ok({}));
    const result = await probeGithubPr(
      {
        githubToken: () => FAKE_TOKEN,
        transport: () => transport,
        fetch: api.fetch,
      },
      { repo: "o/r", number: 7 },
    );
    expect(scripts).toEqual([]);
    expect(api.calls.map((call) => call.url)).toEqual([
      "https://api.github.com/repos/o/r/pulls/7",
      "https://api.github.com/repos/o/r/commits/abc123/check-runs?per_page=100",
      "https://api.github.com/repos/o/r/commits/abc123/status?per_page=100",
    ]);
    expect(
      (api.calls[0]?.init?.headers as Record<string, string>).authorization,
    ).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(api.calls.every((call) => call.init?.method === "GET")).toBe(true);
    expect(result).toMatchObject({
      adapter: "github_pr",
      via: "api",
      ok: true,
      truncated: false,
      data: {
        repo: "o/r",
        number: 7,
        state: "open",
        draft: false,
        headSha: "abc123",
        summary: {
          total: 4,
          pass: 1,
          pending: 2,
          fail: 1,
          skipping: 0,
          cancel: 0,
        },
      },
    });
    expect(result.data).toMatchObject({
      checks: [
        {
          name: "Linux",
          bucket: "pass",
          state: "SUCCESS",
          workflow: "GitHub Actions",
        },
        { name: "macOS", bucket: "pending", state: "IN_PROGRESS" },
        { name: "Windows", bucket: "fail", state: "FAILURE" },
        { name: "deploy", bucket: "pending", state: "PENDING" },
      ],
    });
  });

  it("falls back to gh on the machine without a token, with the same result shape", async () => {
    const { transport, scripts } = machine(async (script) => {
      if (script.includes("'view'"))
        return ok({
          number: 7,
          title: "Add the thing",
          state: "MERGED",
          isDraft: false,
          headRefOid: "abc123",
          url: "https://github.com/o/r/pull/7",
        });
      // gh says 8 when checks are pending; its JSON is still the answer.
      return ok(
        [
          {
            name: "Linux",
            state: "SUCCESS",
            bucket: "pass",
            link: "https://x/1",
            workflow: "CI",
          },
          {
            name: "macOS",
            state: "IN_PROGRESS",
            bucket: "pending",
            link: "",
            workflow: "CI",
          },
        ],
        8,
      );
    });
    const result = await probeGithubPr(
      {
        githubToken: () => undefined,
        transport: () => transport,
        fetch: noFetch,
      },
      { repo: "o/r", number: 7 },
    );
    expect(scripts).toEqual([
      "'gh' 'pr' 'view' '7' '--repo' 'o/r' '--json' 'number,title,state,isDraft,mergeable,mergeStateStatus,headRefOid,headRefName,baseRefName,additions,deletions,url,author'",
      "'gh' 'pr' 'checks' '7' '--repo' 'o/r' '--json' 'name,state,bucket,link,workflow'",
    ]);
    expect(result).toMatchObject({
      adapter: "github_pr",
      via: "gh",
      ok: true,
      data: {
        number: 7,
        state: "merged",
        headSha: "abc123",
        summary: { total: 2, pass: 1, pending: 1 },
        checks: [
          { name: "Linux", bucket: "pass", workflow: "CI", url: "https://x/1" },
          { name: "macOS", bucket: "pending", url: null },
        ],
      },
    });
  });

  it("takes a pull request with no checks yet as an answer", async () => {
    const { transport } = machine(async (script) =>
      script.includes("'view'")
        ? ok({ number: 7, state: "OPEN", isDraft: true, headRefOid: "s" })
        : {
            code: 1,
            stdout: "",
            stderr: "no checks reported on the 'x' branch\n",
          },
    );
    const result = await probeGithubPr(
      { githubToken: () => undefined, transport: () => transport },
      { repo: "o/r", number: 7 },
    );
    expect(result).toMatchObject({
      ok: true,
      data: { draft: true, summary: { total: 0 }, checks: [] },
    });
  });

  it("normalizes mergeable and mergeableState identically across API and gh", async () => {
    const cases: {
      label: string;
      api: { mergeable?: unknown; mergeable_state?: unknown };
      gh: { mergeable?: unknown; mergeStateStatus?: unknown };
      expected: { mergeable: boolean | null; mergeableState: string | null };
    }[] = [
      {
        label: "clean",
        api: { mergeable: true, mergeable_state: "clean" },
        gh: { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" },
        expected: { mergeable: true, mergeableState: "clean" },
      },
      {
        label: "conflicting/dirty",
        api: { mergeable: false, mergeable_state: "dirty" },
        gh: { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
        expected: { mergeable: false, mergeableState: "dirty" },
      },
      {
        label: "unknown/null",
        api: { mergeable: null, mergeable_state: "unknown" },
        gh: { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" },
        expected: { mergeable: null, mergeableState: "unknown" },
      },
      {
        label: "absent",
        api: {},
        gh: {},
        expected: { mergeable: null, mergeableState: null },
      },
    ];

    for (const c of cases) {
      const apiFetch = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/pulls/7")) return json({ ...PR, ...c.api });
        if (url.includes("/check-runs")) return json({ check_runs: [] });
        if (url.includes("/status")) return json({ statuses: [] });
        return json({ message: "Not Found" }, 404);
      }) as typeof fetch;

      const apiResult = await probeGithubPr(
        { githubToken: () => FAKE_TOKEN, fetch: apiFetch },
        { repo: "o/r", number: 7 },
      );
      expect(apiResult, `api ${c.label}`).toMatchObject({
        ok: true,
        via: "api",
        data: c.expected,
      });

      const { transport } = machine(async (script) =>
        script.includes("'view'")
          ? ok({
              number: 7,
              title: "Add the thing",
              state: "OPEN",
              isDraft: false,
              headRefOid: "abc123",
              url: "https://github.com/o/r/pull/7",
              ...c.gh,
            })
          : ok([]),
      );
      const ghResult = await probeGithubPr(
        { githubToken: () => undefined, transport: () => transport },
        { repo: "o/r", number: 7 },
      );
      expect(ghResult, `gh ${c.label}`).toMatchObject({
        ok: true,
        via: "gh",
        data: c.expected,
      });
    }
  });

  it("says when gh is missing, or there is neither a token nor a machine", async () => {
    const { transport } = machine(async () => ({
      code: 127,
      stdout: "",
      stderr: "sh: gh: not found",
    }));
    expect(
      await probeGithubPr(
        { githubToken: () => undefined, transport: () => transport },
        { repo: "o/r", number: 7 },
      ),
    ).toMatchObject({
      ok: false,
      data: null,
      error: expect.stringMatching(/not installed/),
    });
    expect(
      await probeGithubPr(
        { githubToken: () => "" },
        { repo: "o/r", number: 7 },
      ),
    ).toMatchObject({
      ok: false,
      via: "gh",
      error: expect.stringMatching(/no GitHub token/),
    });
  });

  it("refuses what is not owner/name and a number before asking anyone", async () => {
    const result = await probeGithubPr(
      { githubToken: () => FAKE_TOKEN, fetch: noFetch },
      { repo: "o/r/../../user", number: 7 },
    );
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/owner\/name/),
    });
  });

  it("never repeats the token, whatever GitHub or gh echo back", async () => {
    const echo = (async () =>
      json(
        { message: `Bad credentials for ${PLAIN_TOKEN} and ${FAKE_TOKEN}` },
        401,
      )) as unknown as typeof fetch;
    const api = await probeGithubPr(
      { githubToken: () => PLAIN_TOKEN, fetch: echo },
      { repo: "o/r", number: 7 },
    );
    expect(api).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^GitHub answered 401/),
    });
    expect(JSON.stringify(api)).not.toContain(PLAIN_TOKEN);
    expect(JSON.stringify(api)).not.toContain(FAKE_TOKEN);

    // A title or a check that carries a credential-shaped string (a bot pasting one) is cleaned too.
    const { transport } = machine(async (script) =>
      script.includes("'view'")
        ? ok({
            number: 7,
            title: `leak ${FAKE_TOKEN}`,
            state: "OPEN",
            headRefOid: "s",
          })
        : ok([
            {
              name: "ci",
              bucket: "pass",
              state: "SUCCESS",
              link: "https://u:pw@x/?token=abcdef12",
            },
          ]),
    );
    const gh = await probeGithubPr(
      { githubToken: () => undefined, transport: () => transport },
      { repo: "o/r", number: 7 },
    );
    const text = JSON.stringify(gh);
    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).not.toContain("u:pw@");
    expect(text).not.toContain("abcdef12");
    expect(gh.data).toMatchObject({ title: "leak [redacted]" });
  });

  it("keeps the counts and the failing checks when the list does not fit", async () => {
    const runs = Array.from({ length: 600 }, (_, i) => ({
      name: `job ${i} ${"x".repeat(40)}`,
      status: "completed",
      conclusion: i === 599 ? "failure" : "success",
      html_url: `https://github.com/o/r/actions/runs/${i}`,
    }));
    const api = githubApi(runs);
    const result = await probeGithubPr(
      { githubToken: () => FAKE_TOKEN, fetch: api.fetch },
      { repo: "o/r", number: 7 },
    );
    expect(size(result)).toBeLessThanOrEqual(WATCH_RESULT_CAP);
    expect(result.truncated).toBe(true);
    if (result.adapter !== "github_pr" || result.data === null)
      throw new Error("no data");
    expect(result.data.summary).toMatchObject({
      total: 600,
      pass: 599,
      fail: 1,
    });
    expect(result.data.checks.length).toBeGreaterThan(0);
    expect(result.data.checks.length).toBeLessThan(600);
    expect(result.data.checks[0]).toMatchObject({
      name: expect.stringMatching(/^job 599/),
      bucket: "fail",
    });
  });

  it("gives up on a request at its own deadline, over the API and over gh", async () => {
    const hang = ((_: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        );
      })) as unknown as typeof fetch;
    const started = Date.now();
    const api = await probeGithubPr(
      { githubToken: () => FAKE_TOKEN, fetch: hang },
      { repo: "o/r", number: 7 },
      { timeoutMs: 50 },
    );
    expect(api).toMatchObject({
      ok: false,
      timedOut: true,
      error: expect.stringMatching(/in time/),
    });
    expect(Date.now() - started).toBeLessThan(2_000);

    let seen: SshRunOptions | undefined;
    const { transport } = machine(
      (_script, options) =>
        new Promise((resolve) => {
          seen = options;
          options?.signal?.addEventListener("abort", () =>
            resolve({ code: 143, stdout: "", stderr: "", aborted: true }),
          );
        }),
    );
    const gh = await probeGithubPr(
      { githubToken: () => undefined, transport: () => transport },
      { repo: "o/r", number: 7 },
      { timeoutMs: 50 },
    );
    expect(seen?.timeoutMs).toBe(50);
    expect(gh).toMatchObject({ ok: false, via: "gh", timedOut: true });
  });

  it("stops when the caller's signal does, without calling it a timeout", async () => {
    const hang = ((_: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        // As fetch does: a signal already aborted rejects at once.
        if (init?.signal?.aborted) reject(new Error("aborted"));
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
      })) as unknown as typeof fetch;
    const controller = new AbortController();
    const pending = probeGithubPr(
      { githubToken: () => FAKE_TOKEN, fetch: hang },
      { repo: "o/r", number: 7 },
      { signal: controller.signal, timeoutMs: 60_000 },
    );
    controller.abort();
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBeUndefined();
  });
});

describe("hostGithubToken", () => {
  it("reads GH_TOKEN, then GITHUB_TOKEN, then a token saved for github.com only", () => {
    expect(hostGithubToken({ GH_TOKEN: "a", GITHUB_TOKEN: "b" })).toBe("a");
    expect(
      hostGithubToken(
        { GITHUB_TOKEN: "b" },
        { host: "github.com", token: "c" },
      ),
    ).toBe("b");
    expect(hostGithubToken({}, { host: "github.com", token: "c" })).toBe("c");
    expect(
      hostGithubToken({}, { host: "ghe.example.com", token: "c" }),
    ).toBeUndefined();
    expect(hostGithubToken({ GH_TOKEN: " " })).toBeUndefined();
  });
});

describe("http", () => {
  const servers: { close: () => void }[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) server.close();
  });

  /** A real server on loopback: `/ok`, `/big` (endless), `/secret`, `/slow` (never answers). */
  async function serve(): Promise<string> {
    const server = createServer((request, response) => {
      if (request.url === "/ok") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({ status: "healthy", method: request.method }),
        );
      } else if (request.url === "/big") {
        response.writeHead(200, { "content-type": "text/plain" });
        const chunk = "é".repeat(4096);
        const timer = setInterval(() => response.write(chunk), 1);
        response.on("close", () => clearInterval(timer));
      } else if (request.url?.startsWith("/secret")) {
        response.writeHead(503, { "content-type": "text/plain" });
        response.end(
          `down; authorization: Bearer ${FAKE_TOKEN}\napi_key=${PLAIN_TOKEN}`,
        );
      } else {
        // Anything else (the slow one): headers never come.
      }
    });
    servers.push({
      close: () => server.close() && server.closeAllConnections(),
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("gets and says the status and body", async () => {
    const base = await serve();
    expect(await probeHttp({}, { url: `${base}/ok` })).toMatchObject({
      adapter: "http",
      ok: true,
      truncated: false,
      data: {
        url: `${base}/ok`,
        status: 200,
        contentType: "application/json",
        body: '{"status":"healthy","method":"GET"}',
      },
    });
  });

  it("reads an endless body only up to the cap, and the whole result fits", async () => {
    const base = await serve();
    const result = await probeHttp(
      {},
      { url: `${base}/big` },
      { timeoutMs: 5_000 },
    );
    expect(result).toMatchObject({
      ok: true,
      truncated: true,
      data: { status: 200 },
    });
    expect(size(result)).toBeLessThanOrEqual(WATCH_RESULT_CAP);
    if (result.adapter !== "http" || result.data === null)
      throw new Error("no data");
    // Cut on a character, not inside one.
    expect(result.data.body).toMatch(/^é+$/);
    expect(result.data.body.length).toBeGreaterThan(1000);
  });

  it("a body of escapes still fits once it is JSON", async () => {
    const quotes = (async () =>
      new Response('"'.repeat(20_000))) as unknown as typeof fetch;
    const result = await probeHttp(
      { fetch: quotes },
      { url: "https://example.test/" },
    );
    expect(result.truncated).toBe(true);
    expect(size(result)).toBeLessThanOrEqual(WATCH_RESULT_CAP);
  });

  it("redacts the body, and the address's own user and password", async () => {
    const base = await serve();
    const url = base.replace("http://", "http://watcher:hunter2-not-real@");
    const result = await probeHttp(
      {},
      { url: `${url}/secret?token=abcdef1234` },
    );
    const text = JSON.stringify(result);
    expect(result).toMatchObject({
      ok: false,
      error: "answered 503",
      data: { status: 503 },
    });
    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).not.toContain(PLAIN_TOKEN);
    expect(text).not.toContain("hunter2-not-real");
    expect(text).not.toContain("watcher:");
    expect(text).not.toContain("abcdef1234");
  });

  it("gives up at its deadline on a server that never answers", async () => {
    const base = await serve();
    const started = Date.now();
    const result = await probeHttp(
      {},
      { url: `${base}/slow` },
      { timeoutMs: 100 },
    );
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(result).toMatchObject({
      ok: false,
      timedOut: true,
      data: null,
      error: `${base}/slow did not answer in time`,
    });
  });

  it("only GETs http and https addresses", async () => {
    expect(
      await probeHttp({ fetch: noFetch }, { url: "file:///etc/passwd" }),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^not an address to GET/),
    });
  });
});

describe("partialCiFailureGuidance", () => {
  const prResult = (
    fail: number,
    pending: number,
    checks: Array<{
      name: string;
      workflow: string | null;
      bucket: "pass" | "fail" | "pending" | "skipping" | "cancel";
      state: string;
      url: string | null;
    }> = [],
  ) => ({
    ok: true,
    adapter: "github_pr",
    via: "api",
    truncated: false,
    elapsedMs: 10,
    data: {
      repo: "o/r",
      number: 42,
      title: "Fix thing",
      state: "open",
      draft: false,
      mergeable: true,
      mergeableState: "unstable",
      headSha: "abc123",
      url: "https://github.com/o/r/pull/42",
      summary: {
        pass: 2,
        fail,
        pending,
        skipping: 0,
        cancel: 0,
        total: 2 + fail + pending,
      },
      checks,
    },
  });

  it("guides the act-now vs wait-for-full-run choice when fail > 0 and pending > 0", () => {
    const note = partialCiFailureGuidance(
      prResult(1, 2, [
        {
          name: "upgrade (windows-latest)",
          workflow: "Host upgrade E2E",
          bucket: "fail",
          state: "FAILURE",
          url: null,
        },
        {
          name: "macOS",
          workflow: "CI",
          bucket: "pending",
          state: "IN_PROGRESS",
          url: null,
        },
        {
          name: "check",
          workflow: null,
          bucket: "pending",
          state: "QUEUED",
          url: null,
        },
      ]),
      "wait_for",
    );
    expect(note).toBeDefined();
    expect(note).toContain("## CI failure while checks are still running");
    expect(note).toContain(
      "1 check failed (Host upgrade E2E / upgrade (windows-latest))",
    );
    expect(note).toContain("2 checks are still pending (CI / macOS, check)");
    expect(note).toContain("Handle now");
    expect(note).toContain("Wait for the full run");
    expect(note).toContain("`wait_for`");
    expect(note).toContain("data.summary.pending == 0");
  });

  it("names wait_external for task watches and truncates > 5 check names", () => {
    const checks = Array.from({ length: 6 }, (_, i) => ({
      name: `job-${i + 1}`,
      workflow: "CI",
      bucket: "fail" as const,
      state: "FAILURE",
      url: null,
    }));
    const note = partialCiFailureGuidance(
      prResult(6, 1, checks),
      "wait_external",
    );
    expect(note).toContain("6 checks failed");
    expect(note).toContain("+1 more");
    expect(note).toContain("`wait_external`");
  });

  it("returns undefined when all checks finished, none failed, or adapter is not github_pr", () => {
    expect(
      partialCiFailureGuidance(prResult(1, 0), "wait_for"),
    ).toBeUndefined();
    expect(
      partialCiFailureGuidance(prResult(0, 2), "wait_for"),
    ).toBeUndefined();
    expect(
      partialCiFailureGuidance(
        { ok: false, adapter: "github_pr", data: null },
        "wait_for",
      ),
    ).toBeUndefined();
    expect(
      partialCiFailureGuidance(
        { ok: true, adapter: "http", data: { status: 500 } },
        "wait_for",
      ),
    ).toBeUndefined();
    expect(partialCiFailureGuidance(null, "wait_for")).toBeUndefined();
  });
});
