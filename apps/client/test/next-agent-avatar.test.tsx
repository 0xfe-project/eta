import { expect, open, test } from "nsh/test";

const shows = "id:next-agent-avatar-preview:";

async function editing() {
  const app = await open("./fixtures/next-agent-avatar.tsx", {
    width: 1100,
    height: 900,
    locale: "en-US",
  });
  await app.waitFor("id:next-agent-edit-a1");
  await app.press("id:next-agent-edit-a1");
  await app.waitFor(`${shows}etavatar:v3:bear:sky`);
  return app;
}

test("a face put together by hand is saved once, when it is worn", async () => {
  const app = await editing();
  await app.press("id:next-avatar-look-trigger");
  await app.press("id:next-avatar-shape:frog");
  await app.press("id:next-avatar-color:lemon");
  expect(app.count(`${shows}etavatar:v3:frog:lemon`)).toBe(1);
  expect(app.texts()).toContain("Sent: ");
  await app.press("id:next-avatar-look-use");
  await app.waitFor("text:Sent: agents.update etavatar:v3:frog:lemon");
  expect(app.count(`${shows}etavatar:v3:frog:lemon`)).toBe(1);
});

test("closing the picker puts the worn face back", async () => {
  const app = await editing();
  await app.press("id:next-avatar-look-trigger");
  await app.press("id:next-avatar-shape:dog");
  await app.press("id:next-avatar-look-trigger");
  expect(app.count(`${shows}etavatar:v3:bear:sky`)).toBe(1);
  expect(app.texts()).toContain("Sent: ");
});

test("a face can be solid, and the flat one picked before comes back", async () => {
  const app = await editing();
  await app.press("id:next-avatar-look-trigger");
  await app.press("id:next-avatar-shape:dog");
  await app.press("label:3D solid");
  expect(app.count(`${shows}etavatar:v2:freddy:sky`)).toBe(1);
  await app.press("label:2D flat");
  expect(app.count(`${shows}etavatar:v3:dog:sky`)).toBe(1);
  await app.press("label:3D solid");
  await app.press("id:next-avatar-shape:cloudee");
  await app.press("id:next-avatar-look-use");
  await app.waitFor("text:Sent: agents.update etavatar:v2:cloudee:sky");
});
