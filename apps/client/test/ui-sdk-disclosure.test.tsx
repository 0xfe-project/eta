import { createDisclosureController, disclosure } from "nsh-ui-sdk/primitives";
import { expect, open, test } from "nsh/test";

function createKeyEvent(key: string) {
  return {
    key,
    code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
    modifiers: {
      shift: false,
      control: false,
      alt: false,
      platform: false,
      altGraph: false,
    },
    repeat: false,
    isComposing: false,
    defaultPrevented: false,
    timestamp: 0,
    cancelled: false,
  };
}

const fixture = "./fixtures/ui-sdk-disclosure.tsx";

test("NextDisclosure and Legacy Disclosure support uncontrolled toggle and ARIA expanded state", async () => {
  const app = await open(fixture, { width: 480, height: 640 });

  // Initially closed
  expect(app.accessibility("id:next-uncontrolled-trigger")?.expanded).toBe(
    false,
  );
  expect(app.texts()).not.toContain("Next uncontrolled body");
  expect(app.accessibility("id:legacy-uncontrolled-trigger")?.expanded).toBe(
    false,
  );
  expect(app.texts()).not.toContain("Legacy uncontrolled body");

  // Open NextDisclosure
  await app.press("id:next-uncontrolled-trigger");
  expect(app.accessibility("id:next-uncontrolled-trigger")?.expanded).toBe(
    true,
  );
  expect(app.texts()).toContain("Next uncontrolled body");

  // Close NextDisclosure
  await app.press("id:next-uncontrolled-trigger");
  expect(app.accessibility("id:next-uncontrolled-trigger")?.expanded).toBe(
    false,
  );
  expect(app.texts()).not.toContain("Next uncontrolled body");

  // Open Legacy Disclosure
  await app.press("id:legacy-uncontrolled-trigger");
  expect(app.accessibility("id:legacy-uncontrolled-trigger")?.expanded).toBe(
    true,
  );
  expect(app.texts()).toContain("Legacy uncontrolled body");

  // Close Legacy Disclosure
  await app.press("id:legacy-uncontrolled-trigger");
  expect(app.accessibility("id:legacy-uncontrolled-trigger")?.expanded).toBe(
    false,
  );
  expect(app.texts()).not.toContain("Legacy uncontrolled body");
});

test("NextDisclosure and Legacy Disclosure support controlled state and disabled guard", async () => {
  const app = await open(fixture, { width: 480, height: 640 });

  // Controlled Next starts closed, opens via external state or trigger
  expect(app.accessibility("id:next-controlled-trigger")?.expanded).toBe(false);
  expect(app.texts()).not.toContain("Next controlled body");
  await app.press("id:toggle-next-controlled");
  expect(app.accessibility("id:next-controlled-trigger")?.expanded).toBe(true);
  expect(app.texts()).toContain("Next controlled body");
  await app.press("id:next-controlled-trigger");
  expect(app.accessibility("id:next-controlled-trigger")?.expanded).toBe(false);
  expect(app.texts()).not.toContain("Next controlled body");

  // Controlled Legacy starts open, closes via external state or trigger
  expect(app.accessibility("id:legacy-controlled-trigger")?.expanded).toBe(
    true,
  );
  expect(app.texts()).toContain("Legacy controlled body");
  await app.press("id:toggle-legacy-controlled");
  expect(app.accessibility("id:legacy-controlled-trigger")?.expanded).toBe(
    false,
  );
  expect(app.texts()).not.toContain("Legacy controlled body");
  await app.press("id:legacy-controlled-trigger");
  expect(app.accessibility("id:legacy-controlled-trigger")?.expanded).toBe(
    true,
  );
  expect(app.texts()).toContain("Legacy controlled body");

  // Disabled disclosures expose disabled ARIA state and reject presses
  expect(app.accessibility("id:next-disabled-trigger")?.disabled).toBe(true);
  expect(app.accessibility("id:legacy-disabled-trigger")?.disabled).toBe(true);
  await expect(app.press("id:next-disabled-trigger")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });
  await expect(app.press("id:legacy-disabled-trigger")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });
  expect(app.texts()).not.toContain("Next disabled body");
  expect(app.texts()).not.toContain("Legacy disabled body");
});

test("disclosure primitive activates via keyboard (Enter / Space) and controller with ARIA bindings", () => {
  // Verify headless disclosure primitive keyboard + controller + ARIA bindings
  const controller = createDisclosureController();
  const reasons: string[] = [];
  const instance = disclosure.create({
    id: "disclosure-keyboard-test",
    accessibilityLabel: "Details",
    controller,
    onOpenChange: (_open, details) => {
      reasons.push(details.reason);
    },
  });

  const triggerPart = instance.part("trigger", {});
  const initialBinding = disclosure.slots.trigger.bindings!(
    instance.store.get(),
    triggerPart,
  );
  expect(initialBinding.role).toBe("button");
  expect(initialBinding.captureKeys).toEqual(["enter", "space"]);
  expect(initialBinding.accessibilityState?.expanded).toBe(false);

  initialBinding.onKeyDown?.(createKeyEvent("Enter"));
  expect(instance.api.isOpen()).toBe(true);
  expect(reasons).toEqual(["keyboard"]);

  const openBinding = disclosure.slots.trigger.bindings!(
    instance.store.get(),
    triggerPart,
  );
  expect(openBinding.accessibilityState?.expanded).toBe(true);

  openBinding.onKeyDown?.(createKeyEvent(" "));
  expect(instance.api.isOpen()).toBe(false);
  expect(reasons).toEqual(["keyboard", "keyboard"]);

  controller.open({ reason: "imperative" });
  expect(instance.api.isOpen()).toBe(true);
  expect(reasons).toEqual(["keyboard", "keyboard", "imperative"]);
  instance.destroy();
});
