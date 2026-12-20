import type { WatchProbeResult } from "../src/watches/adapters";
import { describe, expect, it, vi } from "vitest";
import {
  createPrMetadataLookup,
  PR_METADATA_ERROR_TTL_MS,
  PR_METADATA_OPEN_TTL_MS,
  PR_METADATA_SETTLED_TTL_MS,
} from "../src/projects/pr-metadata";

function okProbe(
  overrides: Partial<
    Extract<WatchProbeResult, { adapter: "github_pr" }>["data"] & object
  > = {},
): WatchProbeResult {
  return {
    adapter: "github_pr",
    via: "api",
    ok: true,
    truncated: false,
    elapsedMs: 12,
    data: {
      repo: "0xfe-project/eta",
      number: 1195,
      title: "Enhance GitHub PR chips",
      state: "open",
      draft: false,
      mergeable: true,
      mergeableState: "clean",
      headSha: "abc123",
      author: "akrc",
      headBranch: "eta/task-1195",
      baseBranch: "main",
      additions: 120,
      deletions: 24,
      url: "https://github.com/0xfe-project/eta/pull/1195",
      summary: {
        total: 4,
        pass: 3,
        fail: 0,
        pending: 1,
        skipping: 0,
        cancel: 0,
      },
      checks: [],
      ...overrides,
    },
  };
}

describe("createPrMetadataLookup", () => {
  it("maps github_pr probe fields and caches open PRs for openTtlMs", async () => {
    let clock = 1_000;
    const probe = vi.fn(async () =>
      okProbe({
        summary: {
          total: 5,
          pass: 2,
          fail: 1,
          pending: 0,
          skipping: 1,
          cancel: 1,
        },
      }),
    );
    const lookup = createPrMetadataLookup({
      probe,
      now: () => clock,
    });

    const first = await lookup({ repo: "0xfe-project/eta", number: 1195 });
    expect(first).toEqual({
      repo: "0xfe-project/eta",
      number: 1195,
      url: "https://github.com/0xfe-project/eta/pull/1195",
      title: "Enhance GitHub PR chips",
      state: "open",
      draft: false,
      mergeable: true,
      mergeableState: "clean",
      author: "akrc",
      headRef: "eta/task-1195",
      baseRef: "main",
      checksSummary: {
        total: 5,
        passed: 2,
        failed: 2,
        pending: 0,
        skipped: 1,
      },
    });
    expect(probe).toHaveBeenCalledTimes(1);

    // Still fresh within 60s TTL (case-insensitive repo key).
    clock += PR_METADATA_OPEN_TTL_MS - 1;
    const second = await lookup({ repo: "0XFE-PROJECT/ETA", number: 1195 });
    expect(second).toEqual(first);
    expect(probe).toHaveBeenCalledTimes(1);

    // Expired after 60s -> re-probes.
    clock += 2;
    await lookup({ repo: "0xfe-project/eta", number: 1195 });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("caches merged and closed PRs for the longer settled TTL", async () => {
    let clock = 1_000;
    const probe = vi.fn(async () => okProbe({ state: "merged" }));
    const lookup = createPrMetadataLookup({
      probe,
      now: () => clock,
    });

    await lookup({ repo: "0xfe-project/eta", number: 42 });
    expect(probe).toHaveBeenCalledTimes(1);

    clock += PR_METADATA_OPEN_TTL_MS * 3;
    await lookup({ repo: "0xfe-project/eta", number: 42 });
    expect(probe).toHaveBeenCalledTimes(1);

    clock += PR_METADATA_SETTLED_TTL_MS;
    await lookup({ repo: "0xfe-project/eta", number: 42 });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("deduplicates concurrent in-flight requests for the same repo#number", async () => {
    let resolveProbe!: (value: WatchProbeResult) => void;
    const probe = vi.fn(
      () =>
        new Promise<WatchProbeResult>((resolve) => {
          resolveProbe = resolve;
        }),
    );
    const lookup = createPrMetadataLookup({ probe });

    const p1 = lookup({ repo: "0xfe-project/eta", number: 77 });
    const p2 = lookup({ repo: "0XFE-PROJECT/eta", number: 77 });
    expect(probe).toHaveBeenCalledTimes(1);

    resolveProbe(okProbe({ number: 77 }));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1?.number).toBe(77);
    expect(r2).toEqual(r1);
  });

  it("degrades cleanly to null on probe failure, throw, or invalid input", async () => {
    let clock = 1_000;
    const probe = vi
      .fn<() => Promise<WatchProbeResult>>()
      .mockResolvedValueOnce({
        adapter: "github_pr",
        via: "gh",
        ok: false,
        truncated: false,
        elapsedMs: 5,
        data: null,
        error: "no GitHub token",
      })
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(okProbe({ number: 99 }));

    const lookup = createPrMetadataLookup({
      probe,
      now: () => clock,
    });

    expect(await lookup({ repo: "invalid repo", number: 1 })).toBeNull();
    expect(await lookup({ repo: "0xfe-project/eta", number: 0 })).toBeNull();
    expect(probe).toHaveBeenCalledTimes(0);

    // Probe returns ok: false -> null + negative-cached for errorTtlMs.
    expect(await lookup({ repo: "0xfe-project/eta", number: 99 })).toBeNull();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(await lookup({ repo: "0xfe-project/eta", number: 99 })).toBeNull();
    expect(probe).toHaveBeenCalledTimes(1);

    // After negative TTL expires, thrown error still degrades cleanly to null.
    clock += PR_METADATA_ERROR_TTL_MS + 1;
    expect(await lookup({ repo: "0xfe-project/eta", number: 99 })).toBeNull();
    expect(probe).toHaveBeenCalledTimes(2);

    // Recovers after negative TTL expires again.
    clock += PR_METADATA_ERROR_TTL_MS + 1;
    const recovered = await lookup({ repo: "0xfe-project/eta", number: 99 });
    expect(recovered?.number).toBe(99);
    expect(probe).toHaveBeenCalledTimes(3);
  });
});
