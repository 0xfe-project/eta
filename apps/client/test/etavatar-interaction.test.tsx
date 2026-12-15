import { expect, open, test } from "nsh/test";

test("pressing directly on thumbnail avatars does not swallow parent button presses", async () => {
  const app = await open("./fixtures/etavatar-interaction.tsx", {
    width: 800,
    height: 600,
    locale: "en-US",
    platform: "web",
  });

  await app.waitFor("id:hit-agent-face");

  await app.press("id:hit-agent-face");
  await app.press("id:hit-winkfold-avatar");
  await app.press("id:hit-captain-face");
  await app.press("id:hit-captain-bloom");
  await app.press("id:hit-avatar-stack");

  expect(app.texts()).toContain(
    "agentFace:1 winkfold:1 captainFace:1 captainBloom:1 stack:1 interactive:0",
  );
  expect(app.count("id:interactive-etavatar")).toBe(1);
});
