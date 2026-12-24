/**
 * Declarative watches (#1285, D3 Mode 1 and 3.2): the static check says every problem with a path,
 * the condition tree knows only its twelve operators, and a dry run is one probe and the moves it
 * makes from `initial`.
 */
import type { WatchProbeResult } from "../src/watches/adapters";
import type { WatchCondition, WatchProbe } from "../src/watches/tree";
import { describe, expect, it } from "vitest";
import {
  adapterProbe,
  decideWatch,
  dryRunWatch,
  evaluateCondition,
  validateWatchMachine,
  WATCH_MAX_PROBE_BACKOFF_MS,
  WATCH_MAX_TIMEOUT_MS,
  WATCH_MIN_INTERVAL_MS,
  WATCH_OPERATORS,
  watchProbeBackoffMs,
} from "../src/watches/tree";

/** A pull request's CI: running, then red or green. */
const ci = () => ({
  probe: { adapter: "github_pr", repo: "o/r", number: 7 },
  initial: "ci",
  states: {
    ci: {
      label: "CI running",
      intervalMs: 60_000,
      on: [
        {
          when: { gt: [{ path: "data.summary.fail" }, 0] },
          to: "red",
          label: "a check failed",
        },
        { when: { eq: [{ path: "data.summary.pending" }, 0] }, to: "green" },
      ],
    },
    red: { label: "CI failed", wake: true },
    green: { label: "CI passed", wake: true },
  },
  handoff: "Fix what failed, or ask for review.",
  timeoutMs: 2 * 60 * 60 * 1000,
});

const pr = (
  summary: { total?: number; pass?: number; fail?: number; pending?: number },
  checks: { name: string; bucket: string }[] = [],
  overrides: {
    state?: "open" | "closed" | "merged";
    mergeable?: boolean | null;
    mergeableState?: string | null;
  } = {},
): WatchProbeResult => ({
  adapter: "github_pr",
  via: "api",
  ok: true,
  truncated: false,
  elapsedMs: 1,
  data: {
    repo: "o/r",
    number: 7,
    title: "Add the thing",
    state: overrides.state ?? "open",
    draft: false,
    mergeable: overrides.mergeable === undefined ? true : overrides.mergeable,
    mergeableState:
      overrides.mergeableState === undefined
        ? "clean"
        : overrides.mergeableState,
    headSha: "abc",
    url: "https://github.com/o/r/pull/7",
    summary: {
      total: 0,
      pass: 0,
      fail: 0,
      pending: 0,
      skipping: 0,
      cancel: 0,
      ...summary,
    },
    checks: checks.map((check) => ({
      ...check,
      workflow: null,
      state: check.bucket.toUpperCase(),
      url: null,
    })) as never,
  },
});

function errorsOf(input: unknown) {
  const result = validateWatchMachine(input);
  if (result.ok) throw new Error("expected the machine to be refused");
  return result.errors;
}

function machineOf(input: unknown) {
  const result = validateWatchMachine(input);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result;
}

describe("validateWatchMachine", () => {
  it("takes a good machine and fills in its defaults", () => {
    const { machine, warnings } = machineOf(ci());
    expect(machine.mode).toBe("declarative");
    expect(machine.onTimeout).toBe("wake");
    expect(machine.maxProbeFailures).toBe(3);
    expect(machine.states.red).toEqual({
      label: "CI failed",
      wake: true,
      intervalMs: 60_000,
      on: [],
    });
    expect(warnings).toEqual([]);
  });

  it("is not a machine when it is not an object", () => {
    expect(errorsOf([])).toEqual([
      { code: "schema", path: "", message: "a watch is a JSON object" },
    ]);
  });

  it("names unknown and mistyped fields", () => {
    const input = {
      ...ci(),
      timeout: 5,
      onTimeout: "sleep",
      maxProbeFailures: 0,
      handoff: 3,
      mode: "esm",
    };
    input.states.ci = { ...input.states.ci, intervall: 1 } as never;
    const errors = errorsOf(input);
    expect(errors.map((error) => [error.code, error.path])).toEqual(
      expect.arrayContaining([
        ["schema", "timeout"],
        ["schema", "onTimeout"],
        ["schema", "maxProbeFailures"],
        ["schema", "handoff"],
        ["schema", "mode"],
        ["schema", "states.ci.intervall"],
      ]),
    );
    expect(errors.every((error) => error.code === "schema")).toBe(true);
  });

  it("checks the probe", () => {
    expect(
      errorsOf({ ...ci(), probe: { adapter: "shell", command: "ls" } }),
    ).toEqual([
      expect.objectContaining({ code: "schema", path: "probe.adapter" }),
    ]);
    expect(
      errorsOf({
        ...ci(),
        probe: { adapter: "github_pr", repo: "nope", number: 0 },
      }).map((error) => error.path),
    ).toEqual(["probe.repo", "probe.number"]);
    expect(
      errorsOf({ ...ci(), probe: { adapter: "http", url: "file:///etc" } }),
    ).toEqual([expect.objectContaining({ path: "probe.url" })]);
    expect(
      machineOf({
        ...ci(),
        probe: { adapter: "http", url: "https://x.test/h" },
      }).machine.probe,
    ).toEqual({ adapter: "http", url: "https://x.test/h" });
  });

  it("refuses a `to` that names no state", () => {
    const input = ci();
    input.states.ci.on[1]!.to = "gren";
    const errors = errorsOf(input);
    expect(errors).toContainEqual({
      code: "dangling_to",
      path: "states.ci.on.1.to",
      message: '"gren" is not a state; the states are ci, red, green',
    });
  });

  it("refuses an initial that names no state", () => {
    expect(errorsOf({ ...ci(), initial: "start" })).toEqual([
      expect.objectContaining({ code: "dangling_to", path: "initial" }),
    ]);
  });

  it("refuses a machine whose wake states cannot be reached", () => {
    const input = {
      ...ci(),
      initial: "a",
      states: {
        a: { intervalMs: 30_000, on: [{ to: "b" }] },
        b: { intervalMs: 30_000, on: [{ when: { eq: [1, 2] }, to: "a" }] },
        done: { wake: true },
      },
    };
    expect(errorsOf(input)).toEqual([
      expect.objectContaining({
        code: "unreachable_wake",
        path: "initial",
        message: expect.stringContaining("it reaches a, b"),
      }),
    ]);
  });

  it("finds a wake state several moves away, and warns of what cannot be reached", () => {
    const { warnings } = machineOf({
      ...ci(),
      initial: "queued",
      states: {
        queued: { on: [{ to: "running" }] },
        running: { on: [{ when: { eq: [{ path: "ok" }, true] }, to: "done" }] },
        stuck: { on: [{ to: "stuck" }] },
        done: { wake: true },
      },
    });
    expect(warnings).toEqual(['"stuck" cannot be reached from "queued"']);
  });

  it("warns of a reachable state that never wakes", () => {
    const { warnings } = machineOf({
      ...ci(),
      initial: "a",
      states: {
        a: { on: [{ when: { eq: [1, 1] }, to: "done" }, { to: "trap" }] },
        trap: {},
        done: { wake: true },
      },
    });
    expect(warnings).toEqual([
      'from "trap" no wake state can be reached: a watch there only times out',
    ]);
  });

  it("refuses an initial state that already wakes", () => {
    expect(errorsOf({ ...ci(), initial: "green" })).toEqual([
      expect.objectContaining({ code: "unreachable_wake", path: "initial" }),
    ]);
  });

  it("refuses a wake state with transitions", () => {
    const input = ci();
    (input.states.red as Record<string, unknown>).on = [{ to: "ci" }];
    expect(errorsOf(input)).toEqual([
      expect.objectContaining({ code: "schema", path: "states.red.on" }),
    ]);
  });

  it(`refuses intervalMs under ${WATCH_MIN_INTERVAL_MS}`, () => {
    const input = ci();
    input.states.ci.intervalMs = WATCH_MIN_INTERVAL_MS - 1;
    expect(errorsOf(input)).toEqual([
      expect.objectContaining({
        code: "interval_too_short",
        path: "states.ci.intervalMs",
      }),
    ]);
    input.states.ci.intervalMs = WATCH_MIN_INTERVAL_MS;
    expect(validateWatchMachine(input).ok).toBe(true);
  });

  it("refuses timeoutMs over 24 hours, and a missing or zero one", () => {
    expect(errorsOf({ ...ci(), timeoutMs: WATCH_MAX_TIMEOUT_MS + 1 })).toEqual([
      expect.objectContaining({ code: "timeout_too_long", path: "timeoutMs" }),
    ]);
    expect(
      validateWatchMachine({ ...ci(), timeoutMs: WATCH_MAX_TIMEOUT_MS }).ok,
    ).toBe(true);
    expect(errorsOf({ ...ci(), timeoutMs: undefined })).toEqual([
      expect.objectContaining({ code: "schema", path: "timeoutMs" }),
    ]);
    expect(errorsOf({ ...ci(), timeoutMs: 0 })).toEqual([
      expect.objectContaining({ code: "schema", path: "timeoutMs" }),
    ]);
  });

  it("says every problem at once", () => {
    const input = { ...ci(), timeoutMs: WATCH_MAX_TIMEOUT_MS * 2 };
    input.states.ci.intervalMs = 1000;
    input.states.ci.on[0]!.to = "nowhere";
    expect(
      errorsOf(input)
        .map((error) => error.code)
        .sort(),
    ).toEqual(["dangling_to", "interval_too_short", "timeout_too_long"]);
  });

  describe("conditions", () => {
    const withWhen = (when: unknown) => {
      const input = ci();
      (input.states.ci.on[0] as Record<string, unknown>).when = when;
      return input;
    };

    it("accepts every operator on the list", () => {
      const when = {
        and: [
          { eq: [{ path: "data.state" }, "open"] },
          { ne: [{ path: "data.draft" }, true] },
          { gt: [{ count: [{ path: "data.checks" }] }, 0] },
          { lt: [{ path: "data.summary.fail" }, 1] },
          { in: [{ path: "data.state" }, ["open", "merged"]] },
          { contains: [{ path: "data.title" }, "thing"] },
          {
            or: [
              {
                some: [
                  { path: "data.checks" },
                  { eq: [{ item: "bucket" }, "fail"] },
                ],
              },
              {
                every: [
                  { path: "data.checks" },
                  { eq: [{ item: "bucket" }, "pass"] },
                ],
              },
            ],
          },
          { not: { eq: [{ path: "ok" }, false] } },
        ],
      };
      expect(validateWatchMachine(withWhen(when)).ok).toBe(true);
      expect(WATCH_OPERATORS).toHaveLength(12);
    });

    it("refuses an operator that is not on the list", () => {
      expect(
        errorsOf(withWhen({ matches: [{ path: "data.title" }, ".*"] })),
      ).toEqual([
        expect.objectContaining({
          code: "operator",
          path: "states.ci.on.0.when",
          message: expect.stringContaining('"matches" is not an operator'),
        }),
      ]);
      expect(
        errorsOf(withWhen({ and: [{ eq: [1, 1] }, { gte: [1, 1] }] })),
      ).toEqual([
        expect.objectContaining({
          code: "operator",
          path: "states.ci.on.0.when.and.1",
        }),
      ]);
    });

    it("refuses an operator used wrongly", () => {
      const cases: [unknown, string][] = [
        [{ eq: [1] }, "states.ci.on.0.when.eq"],
        [{ gt: [{ path: "a" }, null] }, "states.ci.on.0.when.gt"],
        [{ some: [{ path: "data.checks" }] }, "states.ci.on.0.when.some"],
        [{ and: [] }, "states.ci.on.0.when.and"],
        [{ count: [{ path: "data.checks" }] }, "states.ci.on.0.when"],
        [{ eq: [{ eq: [1, 1] }, true] }, "states.ci.on.0.when.eq.0"],
        [{ eq: [{ item: "bucket" }, "fail"] }, "states.ci.on.0.when.eq.0"],
      ];
      for (const [when, path] of cases)
        expect(errorsOf(withWhen(when)), JSON.stringify(when)).toEqual([
          expect.objectContaining({ code: "operator", path }),
        ]);
    });

    it("refuses a condition that is not one operator, and bad paths", () => {
      expect(errorsOf(withWhen({ eq: [1, 1], ne: [1, 2] }))).toEqual([
        expect.objectContaining({
          code: "schema",
          path: "states.ci.on.0.when",
        }),
      ]);
      expect(errorsOf(withWhen({ eq: [{ path: "a..b" }, 1] }))).toEqual([
        expect.objectContaining({
          code: "schema",
          path: "states.ci.on.0.when.eq.0.path",
        }),
      ]);
      expect(errorsOf(withWhen({ eq: [{ data: 1 }, 1] }))).toEqual([
        expect.objectContaining({
          code: "schema",
          path: "states.ci.on.0.when.eq.0",
        }),
      ]);
    });

    it("refuses a tree nested too deep", () => {
      let when: unknown = { eq: [1, 1] };
      for (let i = 0; i < 20; i += 1) when = { not: when };
      expect(errorsOf(withWhen(when))[0]).toEqual(
        expect.objectContaining({
          code: "schema",
          message: expect.stringContaining("deeper"),
        }),
      );
    });
  });
});

describe("evaluateCondition", () => {
  const result = pr({ pass: 2, fail: 1, pending: 0 }, [
    { name: "linux", bucket: "pass" },
    { name: "macos", bucket: "pass" },
    { name: "windows", bucket: "fail" },
  ]);
  const holds = (when: WatchCondition) => evaluateCondition(when, result).holds;

  it("eq and ne compare JSON values, lists included", () => {
    expect(holds({ eq: [{ path: "data.state" }, "open"] })).toBe(true);
    expect(holds({ eq: [{ path: "data.summary.fail" }, 1] })).toBe(true);
    expect(holds({ eq: [{ path: "data.summary.fail" }, "1"] })).toBe(false);
    expect(holds({ eq: [{ path: "data.checks.2.name" }, "windows"] })).toBe(
      true,
    );
    expect(
      holds({
        eq: [
          [1, [2]],
          [1, [2]],
        ],
      }),
    ).toBe(true);
    expect(holds({ ne: [{ path: "data.state" }, "merged"] })).toBe(true);
    expect(holds({ ne: [{ path: "data.state" }, "open"] })).toBe(false);
  });

  it("gt and lt compare numbers, or strings, and nothing else", () => {
    expect(holds({ gt: [{ path: "data.summary.pass" }, 1] })).toBe(true);
    expect(holds({ gt: [{ path: "data.summary.pass" }, 2] })).toBe(false);
    expect(holds({ lt: [{ path: "data.summary.pending" }, 1] })).toBe(true);
    expect(holds({ lt: [{ path: "data.summary.fail" }, 1] })).toBe(false);
    expect(holds({ gt: [{ path: "data.headSha" }, "abb"] })).toBe(true);
    expect(holds({ gt: [{ path: "data.summary.pass" }, "1"] })).toBe(false);
    expect(holds({ lt: [{ path: "data.nothing" }, 5] })).toBe(false);
  });

  it("in: an element of a list, or a part of a string", () => {
    expect(holds({ in: [{ path: "data.state" }, ["open", "merged"]] })).toBe(
      true,
    );
    expect(holds({ in: [{ path: "data.state" }, ["closed"]] })).toBe(false);
    expect(holds({ in: ["Add", { path: "data.title" }] })).toBe(true);
    expect(holds({ in: [1, { path: "data.summary" }] })).toBe(false);
  });

  it("contains: the other way round", () => {
    expect(holds({ contains: [{ path: "data.title" }, "thing"] })).toBe(true);
    expect(holds({ contains: [{ path: "data.title" }, "other"] })).toBe(false);
    expect(holds({ contains: [["a", "b"], "b"] })).toBe(true);
    expect(holds({ contains: [{ path: "data.summary.fail" }, 1] })).toBe(false);
  });

  it("some and every read each element with item", () => {
    expect(
      holds({
        some: [{ path: "data.checks" }, { eq: [{ item: "bucket" }, "fail"] }],
      }),
    ).toBe(true);
    expect(
      holds({
        every: [{ path: "data.checks" }, { eq: [{ item: "bucket" }, "pass"] }],
      }),
    ).toBe(false);
    expect(
      holds({
        every: [{ path: "data.checks" }, { ne: [{ item: "name" }, ""] }],
      }),
    ).toBe(true);
    expect(holds({ some: [["a", "b"], { eq: [{ item: "" }, "b"] }] })).toBe(
      true,
    );
    expect(holds({ every: [[], { eq: [1, 2] }] })).toBe(true);
    expect(holds({ some: [{ path: "data.title" }, { eq: [1, 1] }] })).toBe(
      false,
    );
  });

  it("count is the length of a list, or of what holds in it", () => {
    expect(holds({ eq: [{ count: [{ path: "data.checks" }] }, 3] })).toBe(true);
    expect(
      holds({
        eq: [
          {
            count: [
              { path: "data.checks" },
              { eq: [{ item: "bucket" }, "pass"] },
            ],
          },
          2,
        ],
      }),
    ).toBe(true);
    expect(holds({ eq: [{ count: [{ path: "data.title" }] }, 0] })).toBe(true);
  });

  it("and, or, not", () => {
    const yes = { eq: [1, 1] } as WatchCondition;
    const no = { eq: [1, 2] } as WatchCondition;
    expect(holds({ and: [yes, yes] })).toBe(true);
    expect(holds({ and: [yes, no] })).toBe(false);
    expect(holds({ or: [no, yes] })).toBe(true);
    expect(holds({ or: [no, no] })).toBe(false);
    expect(holds({ not: no })).toBe(true);
    expect(holds({ not: yes })).toBe(false);
  });

  it("a path that leads nowhere is null, and is said", () => {
    expect(
      evaluateCondition({ eq: [{ path: "data.sumary.fail" }, null] }, result),
    ).toEqual({ holds: true, missing: ["data.sumary.fail"] });
    expect(
      evaluateCondition(
        { some: [{ path: "data.checks" }, { eq: [{ item: "bukket" }, "x"] }] },
        result,
      ).missing,
    ).toEqual(["item.bukket"]);
  });
});

describe("decideWatch", () => {
  const { machine } = machineOf(ci());

  it("stays while nothing holds, with the state's interval", () => {
    expect(decideWatch(machine, "ci", pr({ pending: 2 }))).toEqual({
      kind: "checked",
      state: "ci",
      phaseLabel: "CI running",
      moves: [],
      wake: false,
      intervalMs: 60_000,
      missing: [],
    });
  });

  it("takes the first transition that holds", () => {
    const decision = decideWatch(machine, "ci", pr({ fail: 1, pending: 0 }));
    expect(decision).toMatchObject({
      kind: "checked",
      state: "red",
      wake: true,
      moves: [{ from: "ci", to: "red", label: "a check failed" }],
    });
  });

  it("follows moves on the same answer until none holds, and stops on a cycle", () => {
    const { machine: chain } = machineOf({
      ...ci(),
      initial: "queued",
      states: {
        queued: {
          label: "Queued",
          on: [{ when: { eq: [{ path: "ok" }, true] }, to: "running" }],
        },
        running: {
          label: "Running",
          on: [
            { when: { eq: [{ path: "data.summary.pending" }, 0] }, to: "done" },
          ],
        },
        done: { label: "Done", wake: true },
      },
    });
    expect(decideWatch(chain, "queued", pr({ pending: 1 }))).toMatchObject({
      state: "running",
      wake: false,
      moves: [{ from: "queued", to: "running", label: "Running" }],
    });
    expect(decideWatch(chain, "queued", pr({}))).toMatchObject({
      state: "done",
      wake: true,
      moves: [{ to: "running" }, { to: "done" }],
    });

    const { machine: loop } = machineOf({
      ...ci(),
      initial: "a",
      states: {
        a: { on: [{ when: { eq: [1, 2] }, to: "z" }, { to: "b" }] },
        b: { on: [{ to: "a" }] },
        z: { wake: true },
      },
    });
    expect(decideWatch(loop, "a", pr({}))).toMatchObject({
      state: "a",
      moves: [{ to: "b" }, { to: "a" }],
    });
  });

  it("counts a probe with no answer as a failure, backs off exponentially, and wakes at the limit", () => {
    const failed: WatchProbeResult = {
      adapter: "github_pr",
      via: "gh",
      ok: false,
      truncated: false,
      elapsedMs: 1,
      data: null,
      error: "gh is not installed on the task's machine",
    };
    expect(decideWatch(machine, "ci", failed, 0)).toEqual({
      kind: "probe_failed",
      state: "ci",
      error: "gh is not installed on the task's machine",
      failures: 1,
      exhausted: false,
      intervalMs: 120_000,
    });
    expect(decideWatch(machine, "ci", failed, 1)).toMatchObject({
      failures: 2,
      exhausted: false,
      intervalMs: 240_000,
    });
    expect(decideWatch(machine, "ci", failed, 2)).toMatchObject({
      failures: 3,
      exhausted: true,
      intervalMs: 480_000,
    });
  });

  it("keeps fixed intervalMs on healthy ticks, caps error backoff, and resets immediately on recovery", () => {
    expect(watchProbeBackoffMs(60_000, 0)).toBe(60_000);
    expect(watchProbeBackoffMs(60_000, 1)).toBe(120_000);
    expect(watchProbeBackoffMs(60_000, 2)).toBe(240_000);
    expect(watchProbeBackoffMs(60_000, 3)).toBe(480_000);
    expect(watchProbeBackoffMs(60_000, 10)).toBe(WATCH_MAX_PROBE_BACKOFF_MS);
    expect(watchProbeBackoffMs(60_000, 5, 300_000)).toBe(300_000);
    // Cap never drops below the state's own configured base interval.
    expect(watchProbeBackoffMs(600_000, 2, 300_000)).toBe(600_000);

    const failed: WatchProbeResult = {
      adapter: "github_pr",
      via: "api",
      ok: false,
      truncated: false,
      elapsedMs: 1,
      data: null,
      error: "502 Bad Gateway",
    };
    const healthy = pr({ pending: 2 });

    // Healthy checks stay fixed even if prior failures were passed in.
    expect(decideWatch(machine, "ci", healthy, 0)).toMatchObject({
      kind: "checked",
      intervalMs: 60_000,
    });
    expect(decideWatch(machine, "ci", healthy, 2)).toMatchObject({
      kind: "checked",
      intervalMs: 60_000,
    });
    expect(decideWatch(machine, "ci", failed, 2, 180_000)).toMatchObject({
      kind: "probe_failed",
      failures: 3,
      intervalMs: 180_000,
    });
  });

  it("evaluates an HTTP answer that is not 2xx", () => {
    const { machine: health } = machineOf({
      probe: { adapter: "http", url: "https://x.test/health" },
      initial: "down",
      states: {
        down: {
          intervalMs: 15_000,
          on: [{ when: { eq: [{ path: "data.status" }, 200] }, to: "up" }],
        },
        up: { wake: true },
      },
      timeoutMs: 600_000,
    });
    const answer = (status: number): WatchProbeResult => ({
      adapter: "http",
      ok: status < 400,
      truncated: false,
      elapsedMs: 1,
      data: {
        url: "https://x.test/health",
        status,
        contentType: null,
        body: "",
      },
    });
    expect(decideWatch(health, "down", answer(503))).toMatchObject({
      kind: "checked",
      state: "down",
    });
    expect(decideWatch(health, "down", answer(200))).toMatchObject({
      state: "up",
      wake: true,
    });
  });
});

describe("dryRunWatch", () => {
  it("probes once and reaches a wake state", async () => {
    const asked: unknown[] = [];
    const probe: WatchProbe = async (spec) => {
      asked.push(spec);
      return pr({ pass: 3, pending: 0 });
    };
    const run = await dryRunWatch(ci(), probe);
    expect(asked).toEqual([{ adapter: "github_pr", repo: "o/r", number: 7 }]);
    expect(run).toMatchObject({
      ok: true,
      decision: {
        kind: "checked",
        state: "green",
        phaseLabel: "CI passed",
        wake: true,
        moves: [{ from: "ci", to: "green", label: "CI passed" }],
      },
    });
  });

  it("waits when the probe says nothing has happened yet", async () => {
    const run = await dryRunWatch(ci(), async () => pr({ pending: 3 }));
    expect(run).toMatchObject({
      ok: true,
      decision: { state: "ci", wake: false, moves: [], intervalMs: 60_000 },
    });
  });

  it("does not probe a machine that fails the check", async () => {
    let probes = 0;
    const run = await dryRunWatch({ ...ci(), initial: "nope" }, async () => {
      probes += 1;
      return pr({});
    });
    expect(probes).toBe(0);
    expect(run).toMatchObject({ ok: false, errors: [{ code: "dangling_to" }] });
  });

  it("says a first probe with no answer", async () => {
    const run = await dryRunWatch(ci(), async () => ({
      adapter: "github_pr",
      via: "api",
      ok: false,
      truncated: false,
      elapsedMs: 1,
      data: null,
      error: "GitHub answered 404: Not Found",
    }));
    expect(run).toMatchObject({
      ok: false,
      errors: [
        {
          code: "probe_failed",
          path: "probe",
          message:
            "the first probe got no answer: GitHub answered 404: Not Found",
        },
      ],
      result: { ok: false },
    });
  });

  it("runs through the real http adapter and wakes", async () => {
    const asked: string[] = [];
    const probe = adapterProbe({
      githubToken: () => undefined,
      fetch: (async (url: string) => {
        asked.push(url);
        return new Response(JSON.stringify({ status: "deployed" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    const run = await dryRunWatch(
      {
        probe: { adapter: "http", url: "https://deploy.test/status" },
        initial: "deploying",
        states: {
          deploying: {
            label: "Deploying",
            intervalMs: 30_000,
            on: [
              {
                when: { contains: [{ path: "data.body" }, '"deployed"'] },
                to: "live",
              },
            ],
          },
          live: { label: "Live", wake: true },
        },
        timeoutMs: 3_600_000,
      },
      probe,
    );
    expect(asked).toEqual(["https://deploy.test/status"]);
    expect(run).toMatchObject({
      ok: true,
      decision: { state: "live", wake: true },
      result: { adapter: "http", data: { status: 200 } },
    });
  });
});

describe("github_pr CI watch pattern with merge conflict and unstarted checks", () => {
  const prCiMachine = () =>
    machineOf({
      probe: { adapter: "github_pr", repo: "o/r", number: 7 },
      initial: "ci",
      states: {
        ci: {
          label: "CI running",
          intervalMs: 60_000,
          on: [
            {
              when: { ne: [{ path: "data.state" }, "open"] },
              to: "closed",
            },
            {
              when: {
                or: [
                  { eq: [{ path: "data.mergeable" }, false] },
                  { eq: [{ path: "data.mergeableState" }, "dirty"] },
                ],
              },
              to: "conflict",
            },
            {
              when: { gt: [{ path: "data.summary.fail" }, 0] },
              to: "red",
            },
            {
              when: {
                and: [
                  { gt: [{ path: "data.summary.total" }, 0] },
                  { eq: [{ path: "data.summary.pending" }, 0] },
                ],
              },
              to: "green",
            },
          ],
        },
        conflict: { label: "Merge conflict", wake: true },
        closed: { label: "PR closed or merged", wake: true },
        red: { label: "CI failed", wake: true },
        green: { label: "CI passed", wake: true },
      },
      handoff: "Resolve conflicts, fix what failed, or report for review.",
      timeoutMs: 7_200_000,
      onTimeout: "wake",
    }).machine;

  it("stays in ci when total is 0, pending is 0, and mergeable is null", () => {
    const decision = decideWatch(
      prCiMachine(),
      "ci",
      pr({ total: 0, pending: 0 }, [], {
        mergeable: null,
        mergeableState: "unknown",
      }),
    );
    expect(decision).toMatchObject({
      kind: "checked",
      state: "ci",
      phaseLabel: "CI running",
      wake: false,
      moves: [],
      intervalMs: 60_000,
    });
  });

  it("transitions immediately to conflict and wakes when mergeable is false / dirty", () => {
    const decision = decideWatch(
      prCiMachine(),
      "ci",
      pr({ total: 0, pending: 0 }, [], {
        mergeable: false,
        mergeableState: "dirty",
      }),
    );
    expect(decision).toMatchObject({
      kind: "checked",
      state: "conflict",
      phaseLabel: "Merge conflict",
      wake: true,
      moves: [{ from: "ci", to: "conflict", label: "Merge conflict" }],
      intervalMs: 60_000,
    });
  });

  it("transitions to green and wakes when checks started and all passed", () => {
    const decision = decideWatch(
      prCiMachine(),
      "ci",
      pr(
        { total: 3, pass: 3, fail: 0, pending: 0 },
        [
          { name: "lint", bucket: "pass" },
          { name: "typecheck", bucket: "pass" },
          { name: "test", bucket: "pass" },
        ],
        { mergeable: true, mergeableState: "clean" },
      ),
    );
    expect(decision).toMatchObject({
      kind: "checked",
      state: "green",
      phaseLabel: "CI passed",
      wake: true,
      moves: [{ from: "ci", to: "green", label: "CI passed" }],
      intervalMs: 60_000,
    });
  });

  it("transitions to closed and wakes when PR is closed or merged", () => {
    const decision = decideWatch(
      prCiMachine(),
      "ci",
      pr({ total: 0, pending: 0 }, [], {
        state: "merged",
        mergeable: null,
        mergeableState: null,
      }),
    );
    expect(decision).toMatchObject({
      kind: "checked",
      state: "closed",
      phaseLabel: "PR closed or merged",
      wake: true,
      moves: [{ from: "ci", to: "closed", label: "PR closed or merged" }],
      intervalMs: 60_000,
    });
  });
});
