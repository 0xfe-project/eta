import type { BackState } from "../src/app/back";
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { backAction } from "../src/app/back";
import {
  hasBackLayer,
  popBackLayer,
  registerBackLayer,
} from "../src/shared/back-layer";

/** Everything closed but the chat list on a phone: the starting point each case changes. */
const quiet: BackState = {
  overlay: "absent",
  settings: undefined,
  task: false,
  layer: false,
  phone: true,
  page: "chat",
  conversation: false,
  onboarding: false,
};

test("back closes a dismissable overlay before anything under it", () => {
  expect(backAction({ ...quiet, overlay: "dismissable" })).toEqual({
    kind: "dismiss-overlay",
  });
});

test("a dismissable overlay closes before the Settings under it", () => {
  expect(
    backAction({ ...quiet, overlay: "dismissable", settings: "Agents" }),
  ).toEqual({ kind: "dismiss-overlay" });
});

test("back goes to Settings before the task, layer, and conversation under it", () => {
  expect(
    backAction({
      ...quiet,
      settings: "Agents",
      task: true,
      layer: true,
      conversation: true,
    }),
  ).toEqual({ kind: "close-settings", section: "Agents" });
});

test("back closes a task pushed over its page before any page layer under it", () => {
  expect(
    backAction({ ...quiet, task: true, layer: true, conversation: true }),
  ).toEqual({
    kind: "close-task",
  });
});

test("back closes an active page-level layer before conversation, onboarding, or exiting", () => {
  expect(backAction({ ...quiet, page: "routines", layer: true })).toEqual({
    kind: "close-layer",
  });
  expect(backAction({ ...quiet, page: "tasks", layer: true })).toEqual({
    kind: "close-layer",
  });
  expect(backAction({ ...quiet, page: "plugins", layer: true })).toEqual({
    kind: "close-layer",
  });
  expect(backAction({ ...quiet, page: "usage", layer: true })).toEqual({
    kind: "close-layer",
  });
  expect(
    backAction({ ...quiet, layer: true, conversation: true, onboarding: true }),
  ).toEqual({ kind: "close-layer" });
});

test("back takes the phone conversation off the chat list", () => {
  expect(backAction({ ...quiet, conversation: true })).toEqual({
    kind: "back-to-list",
  });
});

test("a phone conversation closes before onboarding under it", () => {
  expect(
    backAction({ ...quiet, conversation: true, onboarding: true }),
  ).toEqual({
    kind: "back-to-list",
  });
});

test("back leaves onboarding before it leaves the app", () => {
  expect(backAction({ ...quiet, onboarding: true })).toEqual({
    kind: "leave-onboarding",
  });
});

test("back with nothing open leaves the app", () => {
  expect(backAction(quiet)).toEqual({ kind: "exit-app" });
});

test("a phone conversation is one layer: on a desktop it is not a layer at all", () => {
  expect(backAction({ ...quiet, phone: false, conversation: true })).toEqual({
    kind: "exit-app",
  });
});

test("an overlay that refuses to close does not swallow the press", () => {
  expect(
    backAction({ ...quiet, overlay: "blocked", settings: "Appearance" }),
  ).toEqual({ kind: "close-settings", section: "Appearance" });
  expect(backAction({ ...quiet, overlay: "blocked", layer: true })).toEqual({
    kind: "close-layer",
  });
  expect(backAction({ ...quiet, overlay: "blocked" })).toEqual({
    kind: "exit-app",
  });
});

test("back layer stack pops innermost active handler first and skips disabled entries", () => {
  const calls: string[] = [];
  const innerEnabled = signal(true);
  const disposeOuter = registerBackLayer({
    onBack: () => calls.push("outer"),
  });
  const disposeInner = registerBackLayer({
    enabled: innerEnabled,
    onBack: () => calls.push("inner"),
  });
  try {
    expect(hasBackLayer()).toBe(true);
    expect(popBackLayer()).toBe(true);
    expect(calls).toEqual(["inner"]);

    // Disabling the innermost layer falls through to the outer active layer.
    innerEnabled.set(false);
    expect(hasBackLayer()).toBe(true);
    expect(popBackLayer()).toBe(true);
    expect(calls).toEqual(["inner", "outer"]);
  } finally {
    disposeInner();
    disposeOuter();
  }
  expect(hasBackLayer()).toBe(false);
  expect(popBackLayer()).toBe(false);
});

test("back layer chain walks routine report -> routine detail -> routines list -> exit", () => {
  const steps: string[] = [];
  const report = signal("run-1");
  const selected = signal("routine-1");
  const onRoutines = signal(true);

  const dispose = registerBackLayer({
    enabled: () => Boolean(report() || selected() || onRoutines()),
    onBack: () => {
      if (report()) {
        steps.push("close-report");
        report.set("");
      } else if (selected()) {
        steps.push("close-detail");
        selected.set("");
      } else if (onRoutines()) {
        steps.push("leave-routines");
        onRoutines.set(false);
      }
    },
  });

  try {
    const press = () => {
      const action = backAction({
        ...quiet,
        page: onRoutines() ? "routines" : "pending",
        layer: hasBackLayer(),
      });
      if (action.kind === "close-layer") popBackLayer();
      return action.kind;
    };

    expect(press()).toBe("close-layer");
    expect(press()).toBe("close-layer");
    expect(press()).toBe("close-layer");
    expect(press()).toBe("exit-app");
    expect(steps).toEqual(["close-report", "close-detail", "leave-routines"]);
  } finally {
    dispose();
  }
});

test("back layer chain walks task detail over archived tasks -> archived tasks -> board", () => {
  const steps: string[] = [];
  const archive = signal(true);
  const taskOpen = signal(true);

  const disposeArchive = registerBackLayer({
    enabled: archive,
    onBack: () => {
      steps.push("close-archive");
      archive.set(false);
    },
  });
  const disposeTask = registerBackLayer({
    enabled: taskOpen,
    onBack: () => {
      steps.push("close-task");
      taskOpen.set(false);
    },
  });

  try {
    const press = () => {
      const action = backAction({
        ...quiet,
        page: "tasks",
        layer: hasBackLayer(),
      });
      if (action.kind === "close-layer") popBackLayer();
      return action.kind;
    };

    expect(press()).toBe("close-layer");
    expect(press()).toBe("close-layer");
    expect(press()).toBe("exit-app");
    expect(steps).toEqual(["close-task", "close-archive"]);
  } finally {
    disposeTask();
    disposeArchive();
  }
});
