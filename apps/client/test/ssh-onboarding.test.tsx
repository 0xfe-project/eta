import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = async (noConfig = false) => {
  return await open("./fixtures/ssh-onboarding.tsx", {
    width: 1280,
    height: 900,
    locale: "en-US",
    storage: noConfig ? { noConfig: "true" } : {},
  });
};

const call = (app: App, index: number) =>
  app.texts().find((text) => text.startsWith(`#${index + 1} `)) ?? "";
const sent = (app: App, count: number) => app.waitFor(`text:calls:${count}`);

test("first-start SSH step lists ~/.ssh/config aliases and deploys to the selected hosts", async () => {
  const app = await start();
  await app.waitFor("label:Deploy over SSH");
  expect(app.shows("label:laptop")).toBe(true);
  expect(app.shows("label:gpu-box · Already a machine")).toBe(true);

  await app.press("id:ssh-setup-host-laptop");
  await app.press("id:ssh-setup-host-gpu-box");
  await app.press("id:ssh-setup-deploy");
  await sent(app, 2);
  expect(call(app, 0)).toBe(
    '#1 machines.install {"url":"http://host.invalid","host":"laptop"}',
  );
  expect(call(app, 1)).toBe(
    '#2 machines.install {"url":"http://host.invalid","host":"gpu-box"}',
  );

  await app.press("label:Skip");
  await app.waitFor("text:closed:true");
});

test("first-start SSH step asks for a password only when the key is turned off", async () => {
  const app = await start();
  await app.waitFor("label:Deploy over SSH");
  await app.press(
    "label:Logs in without a password (SSH key or Tailscale SSH)",
  );
  await app.waitFor("label:Password");
  await app.type("label:Password", "secret");
  await app.press("id:ssh-setup-host-laptop");
  await app.press("id:ssh-setup-deploy");
  await sent(app, 1);
  expect(call(app, 0)).toBe(
    '#1 machines.install {"url":"http://host.invalid","password":"secret","host":"laptop"}',
  );
});

test("first-start SSH step says why there are no hosts and can be skipped", async () => {
  const app = await start(true);
  await app.waitFor("text:No ~/.ssh/config on this host");
  expect(app.shows("label:Deploy")).toBe(true);
  await app.press("label:Skip");
  await app.waitFor("text:closed:true");
  expect(app.texts().some((text) => text.startsWith("#1 "))).toBe(false);
});
