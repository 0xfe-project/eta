import { describe, expect, it } from "vitest";
import { systemNoticeOf } from "../src/system-notice";

describe("systemNoticeOf routine_report", () => {
  it("keeps legacy minimal shape when metadata fields are absent", () => {
    expect(
      systemNoticeOf({
        text: "Routine reported",
        data: {
          event: "routine_report",
          routineName: "Daily digest",
          title: "3 PRs",
        },
      }),
    ).toEqual({
      kind: "routineReport",
      name: "Daily digest",
      title: "3 PRs",
    });
  });

  it("extracts routineId, runId, and valid durationMs when present", () => {
    expect(
      systemNoticeOf({
        text: "Routine reported",
        data: {
          event: "routine_report",
          routineId: "r-1",
          routineName: "CI triage",
          runId: "run-9",
          title: "2 failed checks",
          durationMs: 16340,
        },
      }),
    ).toEqual({
      kind: "routineReport",
      name: "CI triage",
      title: "2 failed checks",
      routineId: "r-1",
      runId: "run-9",
      durationMs: 16340,
    });
  });

  it("omits empty ids and invalid durationMs", () => {
    expect(
      systemNoticeOf({
        text: "Routine reported",
        data: {
          event: "routine_report",
          routineId: "",
          routineName: "CI triage",
          runId: "",
          title: "",
          durationMs: -5,
        },
      }),
    ).toEqual({
      kind: "routineReport",
      name: "CI triage",
      title: null,
    });
  });
});
