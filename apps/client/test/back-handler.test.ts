import { signal } from "nsh";
import { expect, test } from "nsh/test";
import {
  dispatchBackPress,
  hasActiveBackHandler,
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
