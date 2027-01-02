import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

type Skin = "legacy" | "next";

const start = async (skin: Skin, before: string[] = []) => {
  const app = await open("./fixtures/machine-submits.tsx", {
    width: 1280,
    height: 1600,
    locale: "en-US",
  });
  for (const command of before) await app.host.send(command);
  await app.host.send(`show-${skin}`);
  return app;
};

/** A press that may find the control already disabled. */
const again = (app: App, target: string) => app.press(target).catch(() => {});

const sent = (app: App, count: number) => app.waitFor(`text:calls:${count}`);
const call = (app: App, index: number) =>
  app.texts().find((text) => text.startsWith(`#${index} `)) ?? "";
const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";
const shown = (app: App, text: string) =>
  app.waitUntil(() => app.texts().includes(text));
const gone = (app: App, text: string) =>
  app.waitUntil(() => !app.texts().includes(text));
const untouched = (app: App) => {
  expect(line(app, "banner:")).toBe("banner:");
  expect(line(app, "toasts:")).toBe("toasts:");
};
const bannered = async (app: App) => {
  await app.waitFor("text:banner:refused by host");
  expect(line(app, "toasts:")).toBe("toasts:");
};

const toggles = {
  legacy: {
    tailscale: "label:Tailscale HTTPS",
    lan: "label:LAN access",
    token: "label:Show",
    regenerate: "label:Regenerate",
    confirm: "label:Regenerate >> nth=1",
  },
  next: {
    tailscale: "id:next-tailscale-toggle",
    lan: "id:next-lan-access-toggle",
    token: "id:next-access-token-toggle",
    regenerate: "id:next-access-token-regenerate",
    confirm: "id:next-access-token-regenerate-confirm",
  },
} as const;

for (const skin of ["legacy", "next"] as const) {
  const at = toggles[skin];

  test(`${skin} asks for the addresses once on open`, async () => {
    const app = await start(skin);
    await app.waitFor(at.lan);
    expect(call(app, 1)).toBe("#1 machines.addresses {}");
    expect(line(app, "calls:")).toBe("calls:1");
  });

  test(`${skin} says nothing when the addresses cannot be read`, async () => {
    const app = await start(skin, ["hold-addresses"]);
    await sent(app, 1);
    await app.host.send("drop");
    await app.host.send("reopen");
    await app.wait(200);
    expect(app.shows(at.lan)).toBe(false);
    expect(line(app, "calls:")).toBe("calls:1");
    untouched(app);
  });

  test(`${skin} Tailscale HTTPS sends once with the long timeout, writes a failure in the row and can be switched again`, async () => {
    const app = await start(skin);
    await app.press(at.tailscale);
    await again(app, at.tailscale);
    await sent(app, 2);
    expect(call(app, 2)).toBe(
      '#2 machines.setTailscaleServe {"enabled":true} timeoutMs=90000',
    );
    await app.waitUntil(() => app.shows("Enabling Tailscale HTTPS…"));
    await app.host.send("fail");
    await shown(app, "refused by host");
    untouched(app);
    await app.press(at.tailscale);
    await sent(app, 3);
    await gone(app, "refused by host");
    await app.host.send("ok");
    await shown(app, "https://mac.tail.ts.net");
    await app.waitFor("text:synced:serve-token");
    await app.press(at.tailscale);
    await sent(app, 4);
    expect(call(app, 4)).toBe(
      '#4 machines.setTailscaleServe {"enabled":false} timeoutMs=90000',
    );
    await app.waitUntil(() => app.shows("Disabling Tailscale HTTPS…"));
  });

  test(`${skin} LAN access sends once, writes a failure in the row and can be switched again`, async () => {
    const app = await start(skin);
    await app.press(at.lan);
    await again(app, at.lan);
    await sent(app, 2);
    expect(call(app, 2)).toBe(
      '#2 machines.setLanAccess {"enabled":true} timeoutMs=180000',
    );
    await app.host.send("fail");
    await shown(app, "refused by host");
    untouched(app);
    await app.press(at.lan);
    await sent(app, 3);
    await gone(app, "refused by host");
    await app.host.send("hold-auth");
    await app.host.send("ok");
    await app.waitFor("text:synced:lan-token");
    await again(app, at.lan);
    await app.wait(200);
    expect(line(app, "calls:")).toBe("calls:3");
    await app.host.send("release-auth");
    await shown(app, "http://192.168.1.42:8787");
    await app.press(at.lan);
    await sent(app, 4);
  });

  test(`${skin} LAN access and a new token answered together are both kept`, async () => {
    const app = await start(skin);
    await app.press(at.token);
    await app.press(at.lan);
    await app.press(at.regenerate);
    await app.press(at.confirm);
    await sent(app, 3);
    await app.host.send("ok-all");
    await shown(app, "second-token");
    await app.wait(200);
    expect(app.texts()).toContain("http://192.168.1.42:8787");
    expect(app.texts()).toContain("second-token");
  });

  test(`${skin} phone pairing makes no new code when Tailscale HTTPS did not come up`, async () => {
    const app = await start(skin, ["serve-refuses"]);
    await app.press(
      skin === "legacy"
        ? "label:Connect phone"
        : "id:next-machines-connect-phone-btn",
    );
    const enable =
      skin === "legacy"
        ? "label:Enable Tailscale HTTPS"
        : "id:next-phone-enable-tailscale";
    await app.waitFor(enable);
    const before = Number(line(app, "calls:").slice("calls:".length));
    await app.press(enable);
    await sent(app, before + 1);
    await app.host.send("ok");
    await app.waitFor("text:synced:serve-token");
    await app.wait(200);
    expect(line(app, "calls:")).toBe(`calls:${before + 1}`);
  });

  test(`${skin} LAN access cut off by a dropped connection writes why in the row`, async () => {
    const app = await start(skin);
    await app.press(at.lan);
    await sent(app, 2);
    await app.host.send("drop");
    await shown(app, "Can't reach the host. Try again once it's connected.");
    await app.waitFor("text:disconnected:true");
    untouched(app);
  });

  test(`${skin} regenerating sends once and keeps busy until the session has the new token`, async () => {
    const app = await start(skin);
    await app.press(at.token);
    await app.press(at.regenerate);
    await app.press(at.confirm);
    await again(app, at.confirm);
    await sent(app, 2);
    expect(call(app, 2)).toBe("#2 machines.rotateAccessToken {}");
    await app.host.send("fail");
    await shown(app, "refused by host");
    untouched(app);
    await app.host.send("hold-auth");
    await app.press(at.confirm);
    await sent(app, 3);
    await gone(app, "refused by host");
    await app.host.send("ok");
    await app.waitFor("text:synced:second-token");
    await again(app, at.confirm);
    await app.wait(200);
    expect(line(app, "calls:")).toBe("calls:3");
    expect(app.texts()).toContain("first-token");
    await app.host.send("release-auth");
    await shown(app, "second-token");
    await gone(app, "Regenerate the access token?");
  });

  test(`${skin} regenerating cut off by a dropped connection writes why in the dialog`, async () => {
    const app = await start(skin);
    await app.press(at.regenerate);
    await app.press(at.confirm);
    await sent(app, 2);
    await app.host.send("drop");
    await shown(app, "Can't reach the host. Try again once it's connected.");
    await app.waitFor("text:disconnected:true");
    expect(app.texts()).toContain("Regenerate the access token?");
    untouched(app);
  });

  test(`${skin} phone pairing switches Tailscale HTTPS once and makes a code for the new address`, async () => {
    const app = await start(skin);
    await app.press(
      skin === "legacy"
        ? "label:Connect phone"
        : "id:next-machines-connect-phone-btn",
    );
    const enable =
      skin === "legacy"
        ? "label:Enable Tailscale HTTPS"
        : "id:next-phone-enable-tailscale";
    await app.waitFor(enable);
    const before = Number(line(app, "calls:").slice("calls:".length));
    await app.press(enable);
    await again(app, enable);
    await sent(app, before + 1);
    expect(call(app, before + 1)).toBe(
      `#${before + 1} machines.setTailscaleServe {"enabled":true} timeoutMs=90000`,
    );
    await app.host.send("fail");
    await shown(app, "refused by host");
    untouched(app);
    await app.press(enable);
    await sent(app, before + 2);
    await gone(app, "refused by host");
    await app.host.send("ok");
    await sent(app, before + 3);
    expect(call(app, before + 3)).toBe(
      `#${before + 3} machines.phoneLink {"url":"https://mac.tail.ts.net"}`,
    );
    await app.waitFor("text:synced:serve-token");
  });
}

const rowAction = async (app: App, name: string, action: string) => {
  await app.press(`label:Actions for ${name}`);
  await app.press(`label:${action}`);
};

test("minimalist rename sends once, reports a failure in the banner and closes on success", async () => {
  const app = await start("legacy");
  await rowAction(app, "gpu-box", "Rename");
  await app.clear("label:Machine name");
  await app.type("label:Machine name", "render-box");
  await app.press("label:Save");
  await again(app, "label:Save");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 machines.rename {"machineId":"gpu","name":"render-box"}',
  );
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Save");
  await sent(app, 3);
  expect(line(app, "banner:")).toBe("banner:");
  await app.host.send("ok");
  await app.waitFor("label:Machine name", { state: "gone" });
});

test("minimalist runs limit sends once, reports a failure in the banner and closes on success", async () => {
  const app = await start("legacy");
  await rowAction(app, "gpu-box", "Runs at once");
  await app.clear("label:Maximum task runs");
  await app.type("label:Maximum task runs", "5");
  await app.press("label:Save");
  await again(app, "label:Save");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 machines.setMaxActiveRuns {"machineId":"gpu","maxActiveRuns":5}',
  );
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Save");
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitFor("label:Maximum task runs", { state: "gone" });
});

test("minimalist remove waits for the preview, sends once and reports a failure in the banner", async () => {
  const app = await start("legacy");
  await rowAction(app, "gpu-box", "Remove");
  await sent(app, 2);
  expect(call(app, 2)).toBe('#2 machines.removePreview {"machineId":"gpu"}');
  expect(app.texts()).toContain("Checking what will be deleted…");
  expect(app.enabled("label:Remove machine")).toBe(false);
  await again(app, "label:Remove machine");
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:2");
  await app.host.send("ok");
  await shown(app, "remote-repo (/srv/repo)");
  await app.press("label:Remove machine");
  await again(app, "label:Removing…");
  await sent(app, 3);
  expect(call(app, 3)).toBe('#3 machines.remove {"machineId":"gpu"}');
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Remove machine");
  await sent(app, 4);
  await app.host.send("ok");
  await gone(app, "Remove machine?");
});

test("minimalist remove can also stop the daemon service and reports the outcome", async () => {
  const app = await start("legacy");
  await rowAction(app, "gpu-box", "Remove");
  await sent(app, 2);
  await app.host.send("ok");
  await shown(app, "remote-repo (/srv/repo)");
  const stopLabel = "label:Also stop the daemon service on the target machine";
  expect(app.shows(stopLabel)).toBe(true);
  expect(app.texts()).toContain(
    "Stops and disables the daemon service there; its ~/.eta data and eta-daemon binary stay on that machine.",
  );
  await app.press(stopLabel);
  await app.host.send("removed-service-disabled");
  await app.press("label:Remove machine");
  await sent(app, 3);
  expect(call(app, 3)).toBe(
    '#3 machines.remove {"machineId":"gpu","disableDaemonService":true}',
  );
  await app.host.send("ok");
  await app.waitUntil(() =>
    line(app, "toasts:").includes("Daemon service stop requested"),
  );
  expect(line(app, "toasts:")).toContain(
    "Machine removed. The target machine has been asked to stop its daemon service; its ~/.eta data and eta-daemon binary stay on that machine.",
  );
  await gone(app, "Remove machine?");
});

test("minimalist remove writes a failed preview in the dialog and asks again when reopened", async () => {
  const app = await start("legacy");
  await rowAction(app, "gpu-box", "Remove");
  await sent(app, 2);
  await app.host.send("fail");
  await shown(app, "refused by host");
  expect(app.enabled("label:Remove machine")).toBe(false);
  untouched(app);
  await app.press("label:Cancel");
  await rowAction(app, "gpu-box", "Remove");
  await sent(app, 3);
  expect(app.texts()).not.toContain("refused by host");
});

test("minimalist approve sends once, reports a failure in the banner and clears on success", async () => {
  const app = await start("legacy");
  await app.press("label:newcomer");
  await app.type("label:Machine fingerprint", "abcd");
  await app.press("label:Approve");
  await again(app, "label:Approve");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 machines.approve {"machineId":"new","fingerprint":"abcd"}',
  );
  await app.host.send("fail");
  await bannered(app);
  await app.press("label:Approve");
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitUntil(() => app.value("label:Machine fingerprint") === "");
});

const method = async (app: App, name: string) => {
  await app.press("label:Method");
  await app.press(`label:${name}`);
};

test("minimalist add machine holds one submit across both methods and reports failures in the banner", async () => {
  const app = await start("legacy");
  await app.press("label:Add machine");
  await app.press("label:Generate command");
  await again(app, "label:Generate command");
  await sent(app, 2);
  expect(call(app, 2)).toBe('#2 machines.enroll {"url":"http://host.invalid"}');
  await method(app, "Install over SSH");
  await app.type("label:Target", "me@box");
  await app.type("label:Password", "secret");
  await again(app, "label:Install");
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:2");
  await app.host.send("fail");
  await bannered(app);
  // Whatever answers, a password typed meanwhile is cleared with it.
  await app.waitUntil(() => app.value("label:Password") === "");
  await app.type("label:Password", "secret");
  await app.press("label:Install");
  await again(app, "label:Install");
  await sent(app, 3);
  await method(app, "Run a command");
  await again(app, "label:Generate command");
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:3");
  await method(app, "Install over SSH");
  expect(call(app, 3)).toBe(
    '#3 machines.install {"url":"http://host.invalid","host":"me@box","password":"secret"}',
  );
  await app.host.send("fail");
  await bannered(app);
  await app.waitUntil(() => app.value("label:Password") === "");
  await app.type("label:Password", "again");
  await app.press("label:Install");
  await sent(app, 4);
  await app.host.send("ok");
  await app.waitUntil(() => app.value("label:Password") === "");
  await method(app, "Run a command");
  await app.press("label:Generate command");
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:4");
});

test("minimalist add machine shows the command it was given", async () => {
  const app = await start("legacy");
  await app.press("label:Add machine");
  await app.press("label:Generate command");
  await sent(app, 2);
  await app.host.send("ok");
  await shown(app, "eta daemon enroll XYZ");
});

const edit = async (app: App, name: string, runs: string) => {
  await app.press("id:next-machine-edit-gpu");
  await app.clear("id:next-machine-rename-input");
  await app.type("id:next-machine-rename-input", name);
  await app.clear("id:next-machine-max-runs-input");
  await app.type("id:next-machine-max-runs-input", runs);
};

test("colorful edit sends the rename then the limit as one submit and writes a failure in the dialog", async () => {
  const app = await start("next");
  await edit(app, "render-box", "5");
  await app.press("id:next-machine-edit-save");
  await again(app, "id:next-machine-edit-save");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 machines.rename {"machineId":"gpu","name":"render-box"}',
  );
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:2");
  await app.press("id:next-machine-edit-save");
  await sent(app, 3);
  await gone(app, "refused by host");
  await app.host.send("ok");
  await sent(app, 4);
  expect(call(app, 4)).toBe(
    '#4 machines.setMaxActiveRuns {"machineId":"gpu","maxActiveRuns":5}',
  );
  await again(app, "id:next-machine-edit-save");
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:4");
  await app.host.send("fail");
  await shown(app, "refused by host");
  expect(app.shows("id:next-machine-edit-modal")).toBe(true);
  await app.press("id:next-machine-edit-save");
  await sent(app, 5);
  await app.host.send("ok");
  await sent(app, 6);
  await app.host.send("ok");
  await app.waitFor("id:next-machine-edit-modal", { state: "gone" });
});

test("colorful edit sends only what changed, and nothing for an empty name", async () => {
  const app = await start("next");
  await edit(app, "gpu-box", "5");
  await app.press("id:next-machine-edit-save");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 machines.setMaxActiveRuns {"machineId":"gpu","maxActiveRuns":5}',
  );
  await app.host.send("ok");
  await app.waitFor("id:next-machine-edit-modal", { state: "gone" });
  await app.press("id:next-machine-edit-gpu");
  await app.clear("id:next-machine-rename-input");
  await app.press("id:next-machine-edit-save");
  await shown(app, "Machine name is required");
  expect(line(app, "calls:")).toBe("calls:2");
});

test("colorful remove waits for the preview, sends once and writes a failure in the dialog", async () => {
  const app = await start("next");
  await app.press("id:next-machine-remove-gpu");
  await sent(app, 2);
  expect(call(app, 2)).toBe('#2 machines.removePreview {"machineId":"gpu"}');
  expect(app.texts()).toContain("Checking what will be deleted…");
  expect(app.enabled("id:next-machine-remove-confirm")).toBe(false);
  await again(app, "id:next-machine-remove-confirm");
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:2");
  await app.host.send("ok");
  await app.waitFor("text:/1 projects/");
  await app.press("id:next-machine-remove-confirm");
  await again(app, "id:next-machine-remove-confirm");
  await sent(app, 3);
  expect(call(app, 3)).toBe('#3 machines.remove {"machineId":"gpu"}');
  expect(app.enabled("label:Cancel")).toBe(false);
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  expect(app.shows("id:next-machine-remove-modal")).toBe(true);
  await app.press("label:Cancel");
  await app.press("id:next-machine-remove-gpu");
  await sent(app, 4);
  expect(app.texts()).not.toContain("refused by host");
  await app.host.send("ok");
  await app.press("id:next-machine-remove-confirm");
  await sent(app, 5);
  await app.host.send("ok");
  await app.waitFor("id:next-machine-remove-modal", { state: "gone" });
});

test("colorful remove can also stop the daemon service and reports the outcome", async () => {
  const app = await start("next");
  await app.press("id:next-machine-remove-gpu");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitFor("text:/1 projects/");
  const toggle = "id:next-machine-remove-stop-service";
  expect(app.shows(toggle)).toBe(true);
  await app.press(toggle);
  await app.host.send("removed-service-failed");
  await app.press("id:next-machine-remove-confirm");
  await sent(app, 3);
  expect(call(app, 3)).toBe(
    '#3 machines.remove {"machineId":"gpu","disableDaemonService":true}',
  );
  await app.host.send("ok");
  await shown(
    app,
    "Machine removed, but stopping the daemon service on the target machine failed: launchd is away. Run `eta-daemon uninstall-service` on that machine to stop it.",
  );
  expect(app.shows("id:next-machine-remove-done")).toBe(true);
  await app.press("id:next-machine-remove-done");
  await app.waitFor("id:next-machine-remove-modal", { state: "gone" });
});

test("colorful remove writes a failed preview in the dialog, and a late one is not shown for another open", async () => {
  const app = await start("next");
  await app.press("id:next-machine-remove-gpu");
  await sent(app, 2);
  await app.host.send("fail");
  await shown(app, "refused by host");
  expect(app.enabled("id:next-machine-remove-confirm")).toBe(false);
  untouched(app);
  await app.press("label:Cancel");
  await app.press("id:next-machine-remove-gpu");
  await sent(app, 3);
  expect(app.texts()).not.toContain("refused by host");
  await app.press("label:Cancel");
  await app.press("id:next-machine-remove-new");
  await sent(app, 4);
  await app.host.send("ok");
  await app.wait(200);
  expect(app.texts()).toContain("Checking what will be deleted…");
  expect(app.enabled("id:next-machine-remove-confirm")).toBe(false);
});

test("colorful approve sends once, writes a failure in the dialog and closes on success", async () => {
  const app = await start("next");
  await app.press("id:next-machine-approve-new");
  await app.type("id:next-machine-fingerprint-input", "abcd");
  await app.press("id:next-machine-approve-submit");
  await again(app, "id:next-machine-approve-submit");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 machines.approve {"machineId":"new","fingerprint":"abcd"}',
  );
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("id:next-machine-approve-submit");
  await sent(app, 3);
  await gone(app, "refused by host");
  await app.host.send("ok");
  await app.waitFor("id:next-machine-detail-modal", { state: "gone" });
});

test("colorful add machine holds one submit across both methods and writes failures in the dialog", async () => {
  const app = await start("next");
  await app.press("id:next-machines-add-btn");
  await app.press("id:next-machine-generate-btn");
  await again(app, "id:next-machine-generate-btn");
  await sent(app, 2);
  expect(call(app, 2)).toBe('#2 machines.enroll {"url":"http://host.invalid"}');
  await app.press("label:Install over SSH");
  await app.type("id:next-machine-ssh-target", "me@box");
  await app.type("id:next-machine-ssh-password", "secret");
  await again(app, "id:next-machine-ssh-install-btn");
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:2");
  await app.host.send("fail");
  await shown(app, "refused by host");
  untouched(app);
  await app.press("id:next-machine-ssh-install-btn");
  await again(app, "id:next-machine-ssh-install-btn");
  await sent(app, 3);
  await app.press("label:Run a command");
  await again(app, "id:next-machine-generate-btn");
  await app.wait(200);
  expect(line(app, "calls:")).toBe("calls:3");
  await app.press("label:Install over SSH");
  await gone(app, "refused by host");
  expect(call(app, 3)).toBe(
    '#3 machines.install {"url":"http://host.invalid","host":"me@box","password":"secret"}',
  );
  await app.host.send("fail");
  await shown(app, "refused by host");
  await app.waitUntil(() => app.value("id:next-machine-ssh-password") === "");
  await app.type("id:next-machine-ssh-password", "again");
  await app.press("id:next-machine-ssh-install-btn");
  await sent(app, 4);
  await app.host.send("ok");
  await app.waitUntil(() => app.value("id:next-machine-ssh-password") === "");
});

test("colorful add machine shows the command it was given", async () => {
  const app = await start("next");
  await app.press("id:next-machines-add-btn");
  await app.press("id:next-machine-generate-btn");
  await sent(app, 2);
  await app.host.send("ok");
  await shown(app, "eta daemon enroll XYZ");
});

for (const skin of ["legacy", "next"] as const) {
  test(`${skin} asks to turn on LAN access before an SSH install with no reachable address, then continues after confirming`, async () => {
    const app = await start(skin, ["loopback"]);
    if (skin === "legacy") {
      await app.press("label:Add machine");
      await method(app, "Install over SSH");
    } else {
      await app.press("id:next-machines-add-btn");
      await app.press("label:Install over SSH");
    }
    const target =
      skin === "legacy" ? "label:Target" : "id:next-machine-ssh-target";
    const password =
      skin === "legacy" ? "label:Password" : "id:next-machine-ssh-password";
    const install =
      skin === "legacy" ? "label:Install" : "id:next-machine-ssh-install-btn";
    const confirm =
      skin === "legacy"
        ? "id:ssh-lan-confirm-enable"
        : "id:next-machine-lan-confirm-enable";
    await app.type(target, "me@box");
    await app.type(password, "secret");
    await app.press(install);
    await shown(app, "LAN access is needed");
    await sent(app, 2);
    expect(call(app, 2)).toBe("#2 machines.addresses {}");
    await app.press(confirm);
    await sent(app, 3);
    expect(call(app, 3)).toBe(
      '#3 machines.setLanAccess {"enabled":true} timeoutMs=180000',
    );
    await app.host.send("ok");
    await sent(app, 5);
    expect(call(app, 4)).toBe("#4 machines.addresses {}");
    expect(call(app, 5)).toBe(
      '#5 machines.install {"host":"me@box","password":"secret"}',
    );
    await app.host.send("ok");
  });

  test(`${skin} keeps the LAN prompt open and reports the error when the host refuses to open LAN access`, async () => {
    const app = await start(skin, ["loopback", "lan-refuses"]);
    if (skin === "legacy") {
      await app.press("label:Add machine");
      await method(app, "Install over SSH");
    } else {
      await app.press("id:next-machines-add-btn");
      await app.press("label:Install over SSH");
    }
    const target =
      skin === "legacy" ? "label:Target" : "id:next-machine-ssh-target";
    const password =
      skin === "legacy" ? "label:Password" : "id:next-machine-ssh-password";
    const install =
      skin === "legacy" ? "label:Install" : "id:next-machine-ssh-install-btn";
    const confirm =
      skin === "legacy"
        ? "id:ssh-lan-confirm-enable"
        : "id:next-machine-lan-confirm-enable";
    await app.type(target, "me@box");
    await app.type(password, "secret");
    await app.press(install);
    await shown(app, "LAN access is needed");
    await sent(app, 2);
    await app.press(confirm);
    await sent(app, 3);
    expect(call(app, 3)).toBe(
      '#3 machines.setLanAccess {"enabled":true} timeoutMs=180000',
    );
    await app.host.send("ok");
    await shown(app, "No port could be opened");
    expect(app.texts().includes("LAN access is needed")).toBe(true);
    expect(line(app, "calls:")).toBe("calls:3");
  });

  test(`${skin} installs to a manually typed server with its own port and username`, async () => {
    const app = await start(skin);
    if (skin === "legacy") {
      await app.press("label:Add machine");
      await method(app, "Install over SSH");
    } else {
      await app.press("id:next-machines-add-btn");
      await app.press("label:Install over SSH");
    }
    const target =
      skin === "legacy" ? "label:Target" : "id:next-machine-ssh-target";
    const port = skin === "legacy" ? "id:ssh-port" : "id:next-machine-ssh-port";
    const user =
      skin === "legacy" ? "id:ssh-username" : "id:next-machine-ssh-user";
    const password =
      skin === "legacy" ? "label:Password" : "id:next-machine-ssh-password";
    const install =
      skin === "legacy" ? "label:Install" : "id:next-machine-ssh-install-btn";
    await app.type(target, "10.0.0.9");
    await app.type(port, "2222");
    await app.type(user, "me");
    await app.type(password, "secret");
    await app.press(install);
    await sent(app, 2);
    expect(call(app, 2)).toBe(
      '#2 machines.install {"url":"http://host.invalid","host":"me@10.0.0.9","port":2222,"password":"secret"}',
    );
    await app.host.send("ok");
  });

  test(`${skin} lists ~/.ssh/config hosts and deploys to selected aliases`, async () => {
    const app = await start(skin, ["ssh-config"]);
    if (skin === "legacy") {
      await app.press("label:Add machine");
      await method(app, "Install over SSH");
    } else {
      await app.press("id:next-machines-add-btn");
      await app.press("label:Install over SSH");
    }
    const prefix =
      skin === "legacy"
        ? "id:ssh-config-host-"
        : "id:next-machine-ssh-config-host-";
    const target =
      skin === "legacy" ? "label:Target" : "id:next-machine-ssh-target";
    const password =
      skin === "legacy" ? "label:Password" : "id:next-machine-ssh-password";
    const deploy =
      skin === "legacy"
        ? "id:ssh-config-deploy-selected"
        : "id:next-machine-ssh-deploy-selected";
    await shown(app, "Aliases from ~/.ssh/config on this host");
    // An installed machine is ticked, a pending one says so, and neither can be selected.
    await shown(app, "gpu-box · Installed ✓");
    await shown(app, "newcomer · Awaiting approval");
    await app.press(`${prefix}gpu-box`).catch(() => {});
    await app.press(`${prefix}newcomer`).catch(() => {});
    await app.wait(150);
    expect(app.value(target)).toBe("");
    await app.press(`${prefix}laptop`);
    await app.waitUntil(() => app.value(target) === "laptop");
    await app.press(`${prefix}workbox`);
    await app.type(password, "secret");
    await app.press(deploy);
    await sent(app, 2);
    expect(call(app, 2)).toBe(
      '#2 machines.install {"url":"http://host.invalid","password":"secret","host":"laptop"}',
    );
    await app.host.send("ok");
    await sent(app, 3);
    expect(call(app, 3)).toBe(
      '#3 machines.install {"url":"http://host.invalid","password":"secret","host":"workbox"}',
    );
    await app.host.send("ok");
  });
}
