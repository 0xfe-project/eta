import type { BoardTaskDetail, BoardTaskView } from "@eta/client-contracts";
import type { Request } from "./support/models";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import {
  explicitUrlLink,
  githubPrChecksLink,
  validateWatchUrl,
  watchLinkOf,
} from "../src/watches/link";
import { dryRunEsmWatch, validateEsmWatchMachine } from "../src/watches/realm";
import { validateWatchMachine } from "../src/watches/tree";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

function mockGithubPrProbe(
  repo: string,
  number: number,
  options: { url?: string; pending?: number } = {},
) {
  return async (spec: { adapter: string; repo?: string; number?: number }) => {
    if (spec.adapter === "github_pr") {
      return {
        adapter: "github_pr" as const,
        via: "api" as const,
        ok: true,
        truncated: false,
        elapsedMs: 12,
        data: {
          repo: spec.repo ?? repo,
          number: spec.number ?? number,
          title: `PR #${spec.number ?? number}`,
          state: "open" as const,
          draft: false,
          mergeable: true,
          mergeableState: "clean",
          headSha: "abc123",
          url:
            options.url ??
            `https://github.com/${spec.repo ?? repo}/pull/${spec.number ?? number}`,
          summary: {
            total: 2,
            pass: 1,
            fail: 0,
            pending: options.pending ?? 1,
            skipping: 0,
            cancel: 0,
          },
          checks: [],
        },
      };
    }
    return {
      adapter: "http" as const,
      ok: true,
      truncated: false,
      elapsedMs: 5,
      data: {
        url: "http://127.0.0.1/status",
        status: 200,
        contentType: "text/plain",
        body: "PENDING",
      },
    };
  };
}

describe("watch link validation and derivation", () => {
  it("validates http(s) URLs, strips credentials, and rejects unsafe schemes", () => {
    expect(validateWatchUrl(undefined)).toEqual({ ok: true, url: undefined });
    expect(validateWatchUrl(null)).toEqual({ ok: true, url: undefined });
    expect(validateWatchUrl("https://ci.example.com/builds/42")).toEqual({
      ok: true,
      url: "https://ci.example.com/builds/42",
    });
    expect(
      validateWatchUrl("https://user:secret@ci.example.com/builds/42"),
    ).toEqual({
      ok: true,
      url: "https://ci.example.com/builds/42",
    });
    expect(validateWatchUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateWatchUrl("file:///etc/passwd").ok).toBe(false);
    expect(validateWatchUrl("data:text/html,hi").ok).toBe(false);
    expect(validateWatchUrl("ftp://example.com/file").ok).toBe(false);
    expect(validateWatchUrl("not-a-url").ok).toBe(false);
    expect(validateWatchUrl("").ok).toBe(false);
  });

  it("derives readable labels for PR checks, PR pages, actions, and custom hosts", () => {
    expect(
      githubPrChecksLink({ repo: "0xfe-project/eta", number: 1694 }),
    ).toEqual({
      label: "PR #1694 CI",
      url: "https://github.com/0xfe-project/eta/pull/1694/checks",
    });
    expect(
      githubPrChecksLink({
        repo: "0xfe-project/eta",
        number: 1694,
        prUrl: "https://github.com/0xfe-project/eta/pull/1694/",
      }),
    ).toEqual({
      label: "PR #1694 CI",
      url: "https://github.com/0xfe-project/eta/pull/1694/checks",
    });
    expect(
      explicitUrlLink("https://github.com/0xfe-project/eta/pull/12/checks"),
    ).toEqual({
      label: "PR #12 CI",
      url: "https://github.com/0xfe-project/eta/pull/12/checks",
    });
    expect(
      explicitUrlLink("https://github.com/0xfe-project/eta/pull/12"),
    ).toEqual({
      label: "PR #12",
      url: "https://github.com/0xfe-project/eta/pull/12",
    });
    expect(
      explicitUrlLink("https://github.com/0xfe-project/eta/actions/runs/99"),
    ).toEqual({
      label: "CI",
      url: "https://github.com/0xfe-project/eta/actions/runs/99",
    });
    expect(explicitUrlLink("https://ci.example.com/builds/42")).toEqual({
      label: "ci.example.com",
      url: "https://ci.example.com/builds/42",
    });
  });

  it("prioritizes explicit url over declarative github_pr and falls back to lastEffects", () => {
    expect(
      watchLinkOf({
        mode: "declarative",
        spec: {
          probe: { adapter: "github_pr", repo: "0xfe-project/eta", number: 12 },
          url: "https://ci.example.com/builds/42",
        },
        lastResult: {
          adapter: "github_pr",
          data: {
            repo: "0xfe-project/eta",
            number: 12,
            url: "https://github.com/0xfe-project/eta/pull/12",
          },
        },
        lastEffects: [],
      }),
    ).toEqual({
      label: "ci.example.com",
      url: "https://ci.example.com/builds/42",
    });

    expect(
      watchLinkOf({
        mode: "esm",
        spec: {},
        lastResult: null,
        lastEffects: [
          {
            name: "watch.github.pr",
            at: { identifier: "watch", line: 0, column: 0 },
            status: "ok",
            ms: 15,
            detail: "0xfe-project/eta#1694",
          },
        ],
      }),
    ).toEqual({
      label: "PR #1694 CI",
      url: "https://github.com/0xfe-project/eta/pull/1694/checks",
    });

    expect(
      watchLinkOf({
        mode: "declarative",
        spec: { probe: { adapter: "http", url: "https://example.com/health" } },
        lastResult: {
          adapter: "http",
          data: { url: "https://example.com/health", status: 200 },
        },
        lastEffects: [],
      }),
    ).toBeNull();
  });

  it("gates url and probedLink behind persisted validation in declarative and esm watch specs", () => {
    const declSpec = {
      mode: "declarative",
      probe: { adapter: "http", url: "https://example.com/health" },
      url: "https://ci.example.com/builds/7",
      initial: "wait",
      states: {
        wait: {
          intervalMs: 15_000,
          on: [{ when: { eq: [{ path: "data.status" }, 200] }, to: "done" }],
        },
        done: { wake: true },
      },
      timeoutMs: 60_000,
    };
    expect(validateWatchMachine(declSpec).ok).toBe(false);
    const okDecl = validateWatchMachine(declSpec, { persisted: true });
    expect(okDecl.ok).toBe(true);
    if (okDecl.ok)
      expect(okDecl.machine.url).toBe("https://ci.example.com/builds/7");

    const esmBase = {
      mode: "esm",
      script:
        'export default async function check() { return { to: "wait" }; }',
      initial: "wait",
      states: {
        wait: { intervalMs: 15_000 },
        done: { wake: true },
      },
      timeoutMs: 60_000,
    };
    expect(
      validateEsmWatchMachine({
        ...esmBase,
        url: "https://ci.example.com/builds/7",
      }).ok,
    ).toBe(false);
    expect(
      validateEsmWatchMachine({
        ...esmBase,
        probedLink: {
          label: "PR #1694 CI",
          url: "https://github.com/0xfe-project/eta/pull/1694/checks",
        },
      }).ok,
    ).toBe(false);

    const okEsm = validateEsmWatchMachine(
      {
        ...esmBase,
        url: "https://ci.example.com/builds/7",
        probedLink: {
          label: "PR #1694 CI",
          url: "https://github.com/0xfe-project/eta/pull/1694/checks",
        },
      },
      { persisted: true },
    );
    expect(okEsm.ok).toBe(true);
    if (okEsm.ok) {
      expect(okEsm.machine.url).toBe("https://ci.example.com/builds/7");
      expect(okEsm.machine.probedLink).toEqual({
        label: "PR #1694 CI",
        url: "https://github.com/0xfe-project/eta/pull/1694/checks",
      });
    }

    const badEsm = validateEsmWatchMachine(
      {
        ...esmBase,
        url: "javascript:alert(1)",
      },
      { persisted: true },
    );
    expect(badEsm.ok).toBe(false);
  });

  it("captures probedLink from github.pr in ESM dry runs (positional and object args)", async () => {
    const dryPositional = await dryRunEsmWatch(
      {
        mode: "esm",
        script: `
          import { github } from "eta:watch";
          export default async function check() {
            const res = await github.pr("0xfe-project/eta", 1694);
            return { to: res.data.summary.pending === 0 ? "done" : "ci" };
          }
        `,
        initial: "ci",
        states: {
          ci: { label: "CI running", intervalMs: 15_000 },
          done: { label: "Done", wake: true },
        },
        timeoutMs: 120_000,
      },
      mockGithubPrProbe("0xfe-project/eta", 1694),
    );
    expect(dryPositional.ok).toBe(true);
    if (dryPositional.ok) {
      expect(dryPositional.probedLink).toEqual({
        label: "PR #1694 CI",
        url: "https://github.com/0xfe-project/eta/pull/1694/checks",
      });
    }

    const dryObject = await dryRunEsmWatch(
      {
        mode: "esm",
        script: `
          import { github } from "eta:watch";
          export default async function check() {
            await github.pr({ repo: "0xfe-project/eta", number: 1700 });
            return { to: "ci" };
          }
        `,
        initial: "ci",
        states: {
          ci: { label: "CI running", intervalMs: 15_000 },
          done: { label: "Done", wake: true },
        },
        timeoutMs: 120_000,
      },
      mockGithubPrProbe("0xfe-project/eta", 1700),
    );
    expect(dryObject.ok).toBe(true);
    if (dryObject.ok) {
      expect(dryObject.probedLink).toEqual({
        label: "PR #1700 CI",
        url: "https://github.com/0xfe-project/eta/pull/1700/checks",
      });
    }
  });
});

const origFetch = globalThis.fetch;
const origGhToken = process.env.GH_TOKEN;

afterEach(() => {
  globalThis.fetch = origFetch;
  if (origGhToken === undefined) delete process.env.GH_TOKEN;
  else process.env.GH_TOKEN = origGhToken;
});

function installGithubApiStub(repo: string, number: number) {
  process.env.GH_TOKEN = "ghp_test_watch_link";
  const baseFetch = globalThis.fetch;
  globalThis.fetch = (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.startsWith("https://api.github.com/repos/")) {
      if (url.includes("/check-runs")) {
        return new Response(
          JSON.stringify({
            check_runs: [
              {
                name: "ci",
                status: "in_progress",
                conclusion: null,
                html_url: `https://github.com/${repo}/actions/runs/1`,
                app: { name: "GitHub Actions" },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/status")) {
        return new Response(JSON.stringify({ statuses: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          number,
          title: `PR #${number}`,
          state: "open",
          merged: false,
          draft: false,
          mergeable: true,
          mergeable_state: "clean",
          html_url: `https://github.com/${repo}/pull/${number}`,
          head: { sha: "abc123", ref: "eta/task-1226" },
          base: { ref: "main" },
          user: { login: "tester" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return baseFetch(input, init);
  }) as typeof fetch;
}

describe("task wait_external link persistence and URL validation", () => {
  it("populates link for declarative github_pr watches", async () => {
    installGithubApiStub("0xfe-project/eta", 1694);
    const { models } = scriptedModels((request: Request) => {
      if (request.lastRole === "toolResult") return say("Parked on PR CI.");
      return call("wait_external", {
        summary: "CI of PR #1694",
        watch: {
          mode: "declarative",
          probe: {
            adapter: "github_pr",
            repo: "0xfe-project/eta",
            number: 1694,
          },
          initial: "ci",
          states: {
            ci: {
              label: "CI running",
              intervalMs: 15_000,
              on: [
                {
                  when: { eq: [{ path: "data.summary.pending" }, 0] },
                  to: "done",
                },
              ],
            },
            done: { label: "CI passed", wake: true },
          },
          timeoutMs: 3_600_000,
        },
      });
    });

    const w = await world({
      models,
      captain: false,
    });
    const agent = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id]);
    await w.watch(group.id);
    w.client.subscribe("tasks");

    const task = w.host.product.board.create(
      {
        title: "Watch PR #1694",
        description: "Verify declarative link derivation",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: agent.id },
    );
    w.client.subscribe(`tasks.${task.id}`);

    const boardRow = () =>
      w.client
        .section<BoardTaskView[]>("tasks", "list")
        ?.find((entry) => entry.id === task.id);
    const detail = () =>
      w.client.section<BoardTaskDetail>(`tasks.${task.id}`, "task");

    await until(() => boardRow()?.activeWatch?.currentState === "ci");
    await until(() => detail()?.watchDetail?.status === "active");

    expect(boardRow()!.activeWatch!.link).toEqual({
      label: "PR #1694 CI",
      url: "https://github.com/0xfe-project/eta/pull/1694/checks",
    });
    expect(detail()!.watchDetail!.link).toEqual({
      label: "PR #1694 CI",
      url: "https://github.com/0xfe-project/eta/pull/1694/checks",
    });
  });

  it("populates link for ESM watches on initial dry-run and later scheduler ticks", async () => {
    installGithubApiStub("0xfe-project/eta", 1694);
    const { models } = scriptedModels((request: Request) => {
      if (request.lastRole === "toolResult") return say("Parked on ESM watch.");
      return call("wait_external", {
        summary: "Multi-job CI of PR #1694",
        watch: {
          mode: "esm",
          script: `
            import { github } from "eta:watch";
            export default async function check({ vars }) {
              if (!vars.probeNow) {
                return { to: "ci", vars: { probeNow: true } };
              }
              await github.pr("0xfe-project/eta", 1694);
              return { to: "ci", vars: { probeNow: true } };
            }
          `,
          initial: "ci",
          vars: { probeNow: false },
          states: {
            ci: { label: "CI running", intervalMs: 15_000 },
            done: { label: "CI done", wake: true },
          },
          timeoutMs: 3_600_000,
        },
      });
    });

    const w = await world({
      models,
      captain: false,
    });
    const agent = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id]);
    await w.watch(group.id);
    w.client.subscribe("tasks");

    const task = w.host.product.board.create(
      {
        title: "Watch ESM PR #1694",
        description: "Verify later-tick ESM probedLink persistence",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: agent.id },
    );
    w.client.subscribe(`tasks.${task.id}`);

    const boardRow = () =>
      w.client
        .section<BoardTaskView[]>("tasks", "list")
        ?.find((entry) => entry.id === task.id);
    const detail = () =>
      w.client.section<BoardTaskDetail>(`tasks.${task.id}`, "task");

    await until(() => boardRow()?.activeWatch?.currentState === "ci");
    expect(boardRow()!.activeWatch!.link).toBeNull();

    const watchId = boardRow()!.activeWatch!.id;
    w.host.db
      .query("UPDATE task_watch SET next_check_at = 0 WHERE id = ?")
      .run(watchId);
    await w.host.product.watches.scheduler.tick();

    await until(
      () =>
        boardRow()?.activeWatch?.link?.url ===
        "https://github.com/0xfe-project/eta/pull/1694/checks",
    );
    await until(
      () =>
        detail()?.watchDetail?.link?.url ===
        "https://github.com/0xfe-project/eta/pull/1694/checks",
    );
    expect(boardRow()!.activeWatch!.link).toEqual({
      label: "PR #1694 CI",
      url: "https://github.com/0xfe-project/eta/pull/1694/checks",
    });
  });

  it("lets explicit url override auto-derived link and rejects non-http(s) schemes", async () => {
    installGithubApiStub("0xfe-project/eta", 1694);
    const toolReplies: string[] = [];
    let attempt = 0;
    const { models } = scriptedModels((request: Request) => {
      if (request.lastRole === "toolResult") {
        toolReplies.push(request.last);
        attempt += 1;
        if (attempt === 2) {
          return call("wait_external", {
            summary: "CI with bad file scheme",
            url: "file:///etc/passwd",
            watch: {
              mode: "declarative",
              probe: {
                adapter: "github_pr",
                repo: "0xfe-project/eta",
                number: 1694,
              },
              initial: "ci",
              states: {
                ci: {
                  label: "CI running",
                  intervalMs: 15_000,
                  on: [
                    {
                      when: { eq: [{ path: "data.summary.pending" }, 0] },
                      to: "done",
                    },
                  ],
                },
                done: { wake: true },
              },
              timeoutMs: 3_600_000,
            },
          });
        }
        if (attempt === 3) {
          return call("wait_external", {
            summary: "CI with custom URL",
            url: "https://ci.example.com/builds/42",
            watch: {
              mode: "declarative",
              probe: {
                adapter: "github_pr",
                repo: "0xfe-project/eta",
                number: 1694,
              },
              initial: "ci",
              states: {
                ci: {
                  label: "CI running",
                  intervalMs: 15_000,
                  on: [
                    {
                      when: { eq: [{ path: "data.summary.pending" }, 0] },
                      to: "done",
                    },
                  ],
                },
                done: { wake: true },
              },
              timeoutMs: 3_600_000,
            },
          });
        }
        return say("Parked with explicit URL.");
      }
      if (attempt === 0) {
        attempt = 1;
        return call("wait_external", {
          summary: "CI with bad js scheme",
          url: "javascript:alert(1)",
          watch: {
            mode: "declarative",
            probe: {
              adapter: "github_pr",
              repo: "0xfe-project/eta",
              number: 1694,
            },
            initial: "ci",
            states: {
              ci: {
                label: "CI running",
                intervalMs: 15_000,
                on: [
                  {
                    when: { eq: [{ path: "data.summary.pending" }, 0] },
                    to: "done",
                  },
                ],
              },
              done: { wake: true },
            },
            timeoutMs: 3_600_000,
          },
        });
      }
      return say("Unexpected retry");
    });

    const w = await world({
      models,
      captain: false,
    });
    const agent = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id]);
    await w.watch(group.id);
    w.client.subscribe("tasks");

    const task = w.host.product.board.create(
      {
        title: "Watch URL validation",
        description: "Reject javascript/file and accept explicit https url",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: agent.id },
    );

    const boardRow = () =>
      w.client
        .section<BoardTaskView[]>("tasks", "list")
        ?.find((entry) => entry.id === task.id);

    await until(
      () => boardRow()?.activeWatch?.summary === "CI with custom URL",
    );

    expect(toolReplies[0]).toContain("invalid url");
    expect(toolReplies[1]).toContain("invalid url");
    expect(w.host.product.watches.store.ofTask(task.id)).toHaveLength(1);
    expect(boardRow()!.activeWatch!.link).toEqual({
      label: "ci.example.com",
      url: "https://ci.example.com/builds/42",
    });
  });
});
