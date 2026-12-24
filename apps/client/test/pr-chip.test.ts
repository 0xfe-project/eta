import type { PullRequestMetadata } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  formatPrChecksSummary,
  formatPrMergeStatus,
  formatPrRepoShortName,
  formatPrStateBadge,
  resolvePrChipMarker,
} from "../src/next/ui/pr-chip";

function pr(overrides: Partial<PullRequestMetadata> = {}): PullRequestMetadata {
  return {
    repo: "0xfe-project/eta",
    number: 1195,
    url: "https://github.com/0xfe-project/eta/pull/1195",
    title: "Enhance GitHub PR chips",
    state: "open",
    draft: false,
    mergeable: true,
    mergeableState: "clean",
    ...overrides,
  };
}

test("resolvePrChipMarker returns null when metadata is loading or unavailable", () => {
  expect(resolvePrChipMarker(null)).toBeNull();
  expect(resolvePrChipMarker(undefined)).toBeNull();
});

test("resolvePrChipMarker maps CI running, passed, failed, and priority correctly", () => {
  // 1. CI running (pending > 0 and failed === 0) -> yellow dot
  expect(
    resolvePrChipMarker(
      pr({
        checksSummary: {
          total: 4,
          passed: 3,
          failed: 0,
          pending: 1,
          skipped: 0,
        },
      }),
    ),
  ).toEqual({
    kind: "ci_running",
    tone: "warning",
    glyph: "dot",
    label: "CI running",
  });

  // 2. CI passed (total > 0, failed === 0, pending === 0) -> green check
  expect(
    resolvePrChipMarker(
      pr({
        checksSummary: {
          total: 5,
          passed: 4,
          failed: 0,
          pending: 0,
          skipped: 1,
        },
      }),
    ),
  ).toEqual({
    kind: "ci_passed",
    tone: "green",
    glyph: "check",
    label: "CI passed",
  });

  // 3. CI failed (failed > 0) -> red cross
  expect(
    resolvePrChipMarker(
      pr({
        checksSummary: {
          total: 3,
          passed: 2,
          failed: 1,
          pending: 0,
          skipped: 0,
        },
      }),
    ),
  ).toEqual({
    kind: "ci_failed",
    tone: "red",
    glyph: "cross",
    label: "CI failed",
  });

  // Priority: failed wins over running when both > 0
  expect(
    resolvePrChipMarker(
      pr({
        checksSummary: {
          total: 4,
          passed: 1,
          failed: 1,
          pending: 2,
          skipped: 0,
        },
      }),
    ),
  ).toEqual({
    kind: "ci_failed",
    tone: "red",
    glyph: "cross",
    label: "CI failed",
  });
});

test("resolvePrChipMarker falls back to conflict vs clean when no CI checks exist", () => {
  // No CI + mergeable === false -> red cross
  expect(
    resolvePrChipMarker(
      pr({
        checksSummary: undefined,
        mergeable: false,
        mergeableState: "clean",
      }),
    ),
  ).toEqual({
    kind: "conflicts",
    tone: "red",
    glyph: "cross",
    label: "Merge conflicts",
  });

  // No CI (total === 0) + mergeableState === "dirty" -> red cross
  expect(
    resolvePrChipMarker(
      pr({
        checksSummary: {
          total: 0,
          passed: 0,
          failed: 0,
          pending: 0,
          skipped: 0,
        },
        mergeable: null,
        mergeableState: "dirty",
      }),
    ),
  ).toEqual({
    kind: "conflicts",
    tone: "red",
    glyph: "cross",
    label: "Merge conflicts",
  });

  // No CI + clean -> green check
  expect(
    resolvePrChipMarker(
      pr({
        checksSummary: {
          total: 0,
          passed: 0,
          failed: 0,
          pending: 0,
          skipped: 0,
        },
        mergeable: true,
        mergeableState: "clean",
      }),
    ),
  ).toEqual({
    kind: "clean",
    tone: "green",
    glyph: "check",
    label: "No conflicts",
  });
});

test("a PR whose conflicts GitHub has not worked out yet has no mark", () => {
  expect(
    resolvePrChipMarker(
      pr({
        checksSummary: {
          total: 0,
          passed: 0,
          failed: 0,
          pending: 0,
          skipped: 0,
        },
        mergeable: null,
        mergeableState: "unknown",
      }),
    ),
  ).toBeNull();
});

test("PR chip formatting helpers format repo short name, checks, state badge, and merge status", () => {
  expect(formatPrRepoShortName("0xfe-project/eta")).toBe("eta");
  expect(formatPrRepoShortName("eta")).toBe("eta");
  expect(formatPrRepoShortName("")).toBe("");

  expect(formatPrChecksSummary(undefined)).toBe("No CI");
  expect(
    formatPrChecksSummary({
      total: 0,
      passed: 0,
      failed: 0,
      pending: 0,
      skipped: 0,
    }),
  ).toBe("No CI");
  expect(
    formatPrChecksSummary({
      total: 7,
      passed: 6,
      failed: 0,
      pending: 1,
      skipped: 0,
    }),
  ).toBe("1 running · 6 passed");
  expect(
    formatPrChecksSummary({
      total: 3,
      passed: 1,
      failed: 2,
      pending: 0,
      skipped: 0,
    }),
  ).toBe("2 failed · 1 passed");

  expect(formatPrStateBadge({ state: "open", draft: false }).label).toBe(
    "Open",
  );
  expect(formatPrStateBadge({ state: "open", draft: true }).label).toBe(
    "Draft",
  );
  expect(formatPrStateBadge({ state: "merged", draft: false }).label).toBe(
    "Merged",
  );
  expect(formatPrStateBadge({ state: "closed", draft: false }).label).toBe(
    "Closed",
  );

  expect(
    formatPrMergeStatus({
      state: "open",
      mergeable: false,
      mergeableState: "dirty",
    }),
  ).toEqual({ label: "Conflicts", tone: "red" });
  expect(
    formatPrMergeStatus({
      state: "open",
      mergeable: true,
      mergeableState: "behind",
    }),
  ).toEqual({ label: "Behind", tone: "warning" });
  expect(
    formatPrMergeStatus({
      state: "open",
      mergeable: true,
      mergeableState: "blocked",
    }),
  ).toEqual({ label: "Blocked", tone: "warning" });
  expect(
    formatPrMergeStatus({
      state: "open",
      mergeable: true,
      mergeableState: "clean",
    }),
  ).toEqual({ label: "Clean", tone: "green" });
});
