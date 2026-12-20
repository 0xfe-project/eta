import type { BackProgressEvent } from "../src/shared/back-handler";
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import {
  dispatchBackPress,
  dispatchBackProgress,
  hasActiveBackHandler,
  isProgressListenerAttached,
  registerBackHandler,
} from "../src/shared/back-handler";
import {
  hasBackLayer,
  popBackLayer,
  registerBackLayer,
} from "../src/shared/back-layer";

test("dispatches strictly LIFO within the same priority tier", () => {
  const calls: string[] = [];
  const disposeFirst = registerBackHandler({
    priority: "detail",
    onBack: () => {
      calls.push("first");
      return true;
    },
  });
  const disposeSecond = registerBackHandler({
    priority: "detail",
    onBack: () => {
      calls.push("second");
      return true;
    },
  });
  try {
    expect(hasActiveBackHandler("detail")).toBe(true);
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["second"]);

    disposeSecond();
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["second", "first"]);
  } finally {
    disposeSecond();
    disposeFirst();
  }
  expect(hasActiveBackHandler("detail")).toBe(false);
  expect(dispatchBackPress()).toBe(false);
});

test("orders tiers overlay > drawer > detail > navigation > root regardless of registration order", () => {
  const calls: string[] = [];
  const disposers = [
    registerBackHandler({
      priority: "overlay",
      onBack: () => {
        calls.push("overlay");
        return true;
      },
    }),
    registerBackHandler({
      priority: "root",
      onBack: () => {
        calls.push("root");
        return true;
      },
    }),
    registerBackHandler({
      priority: "navigation",
      onBack: () => {
        calls.push("navigation");
        return true;
      },
    }),
    registerBackHandler({
      priority: "detail",
      onBack: () => {
        calls.push("detail");
        return true;
      },
    }),
    registerBackHandler({
      priority: "drawer",
      onBack: () => {
        calls.push("drawer");
        return true;
      },
    }),
  ];
  try {
    // Disposing in order of firing confirms exact tier precedence.
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["overlay"]);
    disposers[0]!();

    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["overlay", "drawer"]);
    disposers[4]!();

    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["overlay", "drawer", "detail"]);
    disposers[3]!();

    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["overlay", "drawer", "detail", "navigation"]);
    disposers[2]!();

    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual([
      "overlay",
      "drawer",
      "detail",
      "navigation",
      "root",
    ]);
    disposers[1]!();
  } finally {
    for (const d of disposers) d();
  }
  expect(dispatchBackPress()).toBe(false);
});

test("disabled handlers do not block lower entries and returning false falls through", () => {
  const calls: string[] = [];
  const overlayEnabled = signal(false);
  const disposeNav = registerBackHandler({
    priority: "navigation",
    onBack: () => {
      calls.push("nav");
      return true;
    },
  });
  const disposeOverlay = registerBackHandler({
    priority: "overlay",
    enabled: overlayEnabled,
    onBack: () => {
      calls.push("overlay-skip");
      return false;
    },
  });
  try {
    // Disabled overlay is skipped silently.
    expect(hasActiveBackHandler("overlay")).toBe(false);
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["nav"]);

    // Enabled overlay returning false falls through to navigation.
    overlayEnabled.set(true);
    expect(hasActiveBackHandler("overlay")).toBe(true);
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["nav", "overlay-skip", "nav"]);
  } finally {
    disposeOverlay();
    disposeNav();
  }
});

test("blocking handler returning true stops propagation to drawer, nav, and root", () => {
  const calls: string[] = [];
  const busy = signal(true);
  const disposeRoot = registerBackHandler({
    priority: "root",
    onBack: () => {
      calls.push("exit");
      return true;
    },
  });
  const disposeDrawer = registerBackHandler({
    priority: "drawer",
    onBack: () => {
      calls.push("drawer");
      return true;
    },
  });
  const disposeModal = registerBackHandler({
    priority: "overlay",
    onBack: () => {
      if (busy()) {
        calls.push("blocked");
        return true;
      }
      calls.push("closed");
      return true;
    },
  });
  try {
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["blocked"]);

    busy.set(false);
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["blocked", "closed"]);
  } finally {
    disposeModal();
    disposeDrawer();
    disposeRoot();
  }
});

test("out-of-order dispose removes only the disposed entry and preserves remaining stack", () => {
  const calls: string[] = [];
  const disposeA = registerBackHandler({
    priority: "detail",
    onBack: () => {
      calls.push("A");
      return true;
    },
  });
  const disposeB = registerBackHandler({
    priority: "detail",
    onBack: () => {
      calls.push("B");
      return true;
    },
  });
  const disposeC = registerBackHandler({
    priority: "detail",
    onBack: () => {
      calls.push("C");
      return true;
    },
  });
  try {
    // Remove middle entry first and call dispose twice to confirm idempotency.
    disposeB();
    disposeB();
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["C"]);

    disposeC();
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["C", "A"]);
  } finally {
    disposeC();
    disposeB();
    disposeA();
  }
});

test("back-layer bridge interoperates at detail priority below drawer/overlay and above navigation/root", () => {
  const calls: string[] = [];
  const disposeNav = registerBackHandler({
    priority: "navigation",
    onBack: () => {
      calls.push("nav");
      return true;
    },
  });
  const disposeLayer = registerBackLayer({
    onBack: () => {
      calls.push("layer");
    },
  });
  const disposeDrawer = registerBackHandler({
    priority: "drawer",
    onBack: () => {
      calls.push("drawer");
      return true;
    },
  });
  try {
    expect(hasBackLayer()).toBe(true);
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["drawer"]);

    // Targeted popBackLayer only evaluates the detail tier.
    expect(popBackLayer()).toBe(true);
    expect(calls).toEqual(["drawer", "layer"]);

    disposeDrawer();
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["drawer", "layer", "layer"]);

    disposeLayer();
    expect(hasBackLayer()).toBe(false);
    expect(dispatchBackPress()).toBe(true);
    expect(calls).toEqual(["drawer", "layer", "layer", "nav"]);
  } finally {
    disposeDrawer();
    disposeLayer();
    disposeNav();
  }
});

test("dispatchBackProgress locks on start to highest-priority LIFO owner even if newer layer registers mid-gesture", () => {
  const navEvents: BackProgressEvent[] = [];
  const detailAEvents: BackProgressEvent[] = [];
  const detailBEvents: BackProgressEvent[] = [];
  const lateEvents: BackProgressEvent[] = [];

  const disposeNav = registerBackHandler({
    priority: "navigation",
    onBack: () => true,
    onProgress: (ev) => navEvents.push(ev),
  });
  const disposeDetailA = registerBackHandler({
    priority: "detail",
    onBack: () => true,
    onProgress: (ev) => detailAEvents.push(ev),
  });
  const disposeDetailB = registerBackHandler({
    priority: "detail",
    onBack: () => true,
    onProgress: (ev) => detailBEvents.push(ev),
  });
  let disposeLate: (() => void) | undefined;
  try {
    expect(
      dispatchBackProgress({ phase: "start", progress: 0.1, edge: "left" }),
    ).toBe(true);

    // Register a higher-priority overlay mid-gesture; locked detailB still owns move/end.
    disposeLate = registerBackHandler({
      priority: "overlay",
      onBack: () => true,
      onProgress: (ev) => lateEvents.push(ev),
    });

    expect(
      dispatchBackProgress({ phase: "move", progress: 0.5, edge: "left" }),
    ).toBe(true);
    expect(
      dispatchBackProgress({ phase: "end", progress: 1.5, edge: "left" }),
    ).toBe(true);

    expect(navEvents).toEqual([]);
    expect(detailAEvents).toEqual([]);
    expect(lateEvents).toEqual([]);
    expect(detailBEvents).toEqual([
      { phase: "start", progress: 0.1, edge: "left" },
      { phase: "move", progress: 0.5, edge: "left" },
      { phase: "end", progress: 1, edge: "left" },
    ]);

    // Next start locks onto the new overlay owner.
    expect(
      dispatchBackProgress({ phase: "start", progress: 0.2, edge: "right" }),
    ).toBe(true);
    expect(
      dispatchBackProgress({ phase: "cancel", progress: 0.2, edge: "right" }),
    ).toBe(true);
    expect(lateEvents).toEqual([
      { phase: "start", progress: 0.2, edge: "right" },
      { phase: "cancel", progress: 0.2, edge: "right" },
    ]);
  } finally {
    disposeLate?.();
    disposeDetailB();
    disposeDetailA();
    disposeNav();
  }
});

test("higher-priority active layer without onProgress blocks lower layers from receiving progress", () => {
  const lowerEvents: BackProgressEvent[] = [];
  const disposeLower = registerBackHandler({
    priority: "detail",
    onBack: () => true,
    onProgress: (ev) => lowerEvents.push(ev),
  });
  const disposeBlocker = registerBackHandler({
    priority: "overlay",
    onBack: () => true,
  });
  try {
    expect(
      dispatchBackProgress({ phase: "start", progress: 0.1, edge: "left" }),
    ).toBe(true);
    expect(
      dispatchBackProgress({ phase: "move", progress: 0.6, edge: "left" }),
    ).toBe(true);
    expect(
      dispatchBackProgress({ phase: "cancel", progress: 0.6, edge: "left" }),
    ).toBe(true);
    expect(lowerEvents).toEqual([]);
  } finally {
    disposeBlocker();
    disposeLower();
  }
});

test("disposing or disabling locked handler mid-gesture emits cancel and swallows orphaned move/end", () => {
  const lowerEvents: BackProgressEvent[] = [];
  const ownerEvents: BackProgressEvent[] = [];
  const secondEnabled = signal(true);
  const secondEvents: BackProgressEvent[] = [];

  const disposeLower = registerBackHandler({
    priority: "navigation",
    onBack: () => true,
    onProgress: (ev) => lowerEvents.push(ev),
  });
  const disposeOwner = registerBackHandler({
    priority: "detail",
    onBack: () => true,
    onProgress: (ev) => ownerEvents.push(ev),
  });
  const disposeSecond = registerBackHandler({
    priority: "detail",
    enabled: secondEnabled,
    onBack: () => true,
    onProgress: (ev) => secondEvents.push(ev),
  });
  try {
    // 1. Dispose locked handler mid-gesture: cancels with lastEdge and orphans remainder.
    expect(
      dispatchBackProgress({ phase: "start", progress: 0.1, edge: "right" }),
    ).toBe(true);
    disposeSecond();
    expect(secondEvents).toEqual([
      { phase: "start", progress: 0.1, edge: "right" },
      { phase: "cancel", progress: 0, edge: "right" },
    ]);
    expect(
      dispatchBackProgress({ phase: "move", progress: 0.5, edge: "right" }),
    ).toBe(false);
    expect(
      dispatchBackProgress({ phase: "end", progress: 1, edge: "right" }),
    ).toBe(false);
    expect(ownerEvents).toEqual([]);
    expect(lowerEvents).toEqual([]);

    // 2. Disabling locked handler mid-gesture emits cancel on move and swallows until end.
    const thirdEnabled = signal(true);
    const thirdEvents: BackProgressEvent[] = [];
    const disposeThird = registerBackHandler({
      priority: "overlay",
      enabled: thirdEnabled,
      onBack: () => true,
      onProgress: (ev) => thirdEvents.push(ev),
    });
    try {
      expect(
        dispatchBackProgress({ phase: "start", progress: 0.2, edge: "left" }),
      ).toBe(true);
      thirdEnabled.set(false);
      expect(
        dispatchBackProgress({ phase: "move", progress: 0.4, edge: "left" }),
      ).toBe(false);
      expect(
        dispatchBackProgress({ phase: "end", progress: 0.8, edge: "left" }),
      ).toBe(false);
      expect(thirdEvents).toEqual([
        { phase: "start", progress: 0.2, edge: "left" },
        { phase: "cancel", progress: 0, edge: "left" },
      ]);
      expect(ownerEvents).toEqual([]);
      expect(lowerEvents).toEqual([]);
    } finally {
      disposeThird();
    }
  } finally {
    disposeSecond();
    disposeOwner();
    disposeLower();
  }
});

test("root handler without onProgress does not lock predictive back progress and leaves progress listener unattached", () => {
  const disposeRoot = registerBackHandler({
    priority: "root",
    onBack: () => true,
  });
  try {
    expect(isProgressListenerAttached()).toBe(false);
    expect(
      dispatchBackProgress({ phase: "start", progress: 0.2, edge: "left" }),
    ).toBe(false);
    expect(
      dispatchBackProgress({ phase: "move", progress: 0.6, edge: "left" }),
    ).toBe(false);
    expect(
      dispatchBackProgress({ phase: "cancel", progress: 0.6, edge: "left" }),
    ).toBe(false);
  } finally {
    disposeRoot();
  }
});
