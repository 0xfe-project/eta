import { expect, open, test } from "nsh/test";

test("createPressable guards disabled and busy presses", async () => {
  const app = await open("./fixtures/pressable-adjustable.tsx", {
    width: 800,
    height: 600,
  });
  expect(app.shows("text:press:0")).toBe(true);
  await app.press("id:pressable");
  expect(app.shows("text:press:1")).toBe(true);

  await app.press("text:Toggle disabled");
  await expect(app.press("id:pressable")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });
  expect(app.shows("text:press:1")).toBe(true);
  await app.press("text:Toggle disabled");

  await app.press("text:Toggle busy");
  await app.press("id:pressable");
  expect(app.shows("text:press:1")).toBe(true);
  await app.press("text:Toggle busy");

  await app.press("id:pressable");
  expect(app.shows("text:press:2")).toBe(true);
});

test("createAdjustable steps by key and clamps to its bounds", async () => {
  const app = await open("./fixtures/pressable-adjustable.tsx", {
    width: 800,
    height: 600,
  });
  expect(app.shows("text:width:300")).toBe(true);
  await app.press("text:Step up");
  expect(app.shows("text:width:320")).toBe(true);
  await app.press("text:Large up");
  expect(app.shows("text:width:420")).toBe(true);
  await app.press("text:Adj min");
  expect(app.shows("text:width:200")).toBe(true);
});
