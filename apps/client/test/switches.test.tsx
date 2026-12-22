import { expect, open, test } from "nsh/test";

const kinds = [
  ["legacy", "ToggleSwitch"],
  ["set", "SetToggle"],
  ["pill", "TogglePill"],
] as const;

function launch(kind: string, mode = "live") {
  return open("./fixtures/switches.tsx", {
    width: 480,
    height: 320,
    platform: "linux",
    storage: { kind, mode },
  });
}

for (const [kind, name] of kinds) {
  test(`${name}: Space and Enter each toggle exactly once`, async () => {
    const app = await launch(kind);
    expect(app.accessibility("label:Target")?.role).toBe("switch");
    expect(app.accessibility("label:Target")?.checked).toBe("false");

    await app.keyboard.press("tab");
    await app.keyboard.press("space");
    expect(app.texts()).toContain("changes:true");
    expect(app.accessibility("label:Target")?.checked).toBe("true");

    await app.keyboard.press("enter");
    expect(app.texts()).toContain("changes:true,false");
    expect(app.accessibility("label:Target")?.checked).toBe("false");
  });

  test(`${name}: a press reports the new value and a parent that keeps checked keeps the screen`, async () => {
    const app = await launch(kind, "frozen");
    await app.press("label:Target");
    expect(app.texts()).toContain("changes:true");
    expect(app.accessibility("label:Target")?.checked).toBe("false");
    await app.press("label:Target");
    expect(app.texts()).toContain("changes:true,true");
    expect(app.accessibility("label:Target")?.checked).toBe("false");
  });

  test(`${name}: disabled ignores press, Space and Enter and says it is disabled`, async () => {
    const app = await launch(kind, "disabled");
    expect(app.accessibility("label:Target")?.disabled).toBe(true);
    await app.press("label:Target").catch(() => {});
    await app.keyboard.press("tab");
    await app.keyboard.press("space");
    await app.keyboard.press("enter");
    expect(app.texts()).toContain("changes:");
    expect(app.accessibility("label:Target")?.checked).toBe("false");
  });
}

function launchRow(mode = "live") {
  return open("./fixtures/skill-switch-row.tsx", {
    width: 480,
    height: 320,
    platform: "linux",
    storage: { mode },
  });
}

test("skill switch row: Space and Enter each toggle exactly once", async () => {
  const app = await launchRow();
  expect(app.accessibility("label:Target")?.role).toBe("switch");
  expect(app.accessibility("label:Target")?.checked).toBe("false");

  await app.keyboard.press("tab");
  await app.keyboard.press("space");
  expect(app.texts()).toContain("changes:true");
  expect(app.accessibility("label:Target")?.checked).toBe("true");

  await app.keyboard.press("enter");
  expect(app.texts()).toContain("changes:true,false");
  expect(app.accessibility("label:Target")?.checked).toBe("false");
});

test("skill switch row: a parent that keeps checked keeps the screen", async () => {
  const app = await launchRow("frozen");
  await app.press("label:Target");
  await app.press("label:Target");
  expect(app.texts()).toContain("changes:true,true");
  expect(app.accessibility("label:Target")?.checked).toBe("false");
});
