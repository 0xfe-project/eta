import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-settings-updates.tsx";

function openFixture(
  storage: Record<string, string> = {},
  locale: "en-US" | "zh-CN" = "en-US",
  options: { clock?: Record<string, never> } = {},
) {
  return open(fixture, {
    width: 1280,
    height: 820,
    locale,
    storage,
    ...(options.clock ? { clock: options.clock } : {}),
  });
}

function readRpc(app: Awaited<ReturnType<typeof open>>) {
  const raw = app.texts().find((t) => t.startsWith("rpc:")) ?? "rpc:[]";
  return JSON.parse(raw.slice(4)) as {
    target: string;
    action: string;
    args: Record<string, unknown>;
  }[];
}

test("auto-checks Host and Client on open with honest loading spinners and never fakes green Up to date", async () => {
  const app = await openFixture({
    hostDefer: "true",
    clientDefer: "true",
    hostScenario: "uptodate",
    clientOffer: "none",
  });

  await app.waitFor("id:next-updates-header");
  expect(app.shows("id:next-updates-check-btn")).toBe(true);
  expect(app.accessibility("id:next-updates-check-btn")).toMatchObject({
    busy: true,
    disabled: true,
  });

  // Neither Host nor Client may falsely say "Up to date" while checking.
  expect(app.texts()).not.toContain("Up to date");
  expect(
    app.texts().filter((t) => t === "Checking…").length,
  ).toBeGreaterThanOrEqual(2);

  await app.press("id:ctrl-answer-host");
  await app.waitFor("text:0.9.0");
  // Client is still checking so header button stays busy and Client is not "Up to date"
  expect(app.accessibility("id:next-updates-check-btn")?.busy).toBe(true);
  expect(app.texts()).toContain("Checking…");

  await app.press("id:ctrl-answer-client");
  await app.waitUntil(
    () => app.accessibility("id:next-updates-check-btn")?.busy !== true,
  );
  expect(app.texts()).toContain("Checked just now");
  expect(app.accessibility("id:next-updates-check-btn")?.name).toBe(
    "Check again",
  );
  expect(app.texts().filter((t) => t === "Up to date")).toHaveLength(2);
});

test("non-updatable client never shows Up to date and page-level Check stays enabled for Client when Host cannot check", async () => {
  const devApp = await openFixture({
    clientUpdatable: "false",
    clientPlatform: "none",
    clientVersion: "dev",
    hostScenario: "uptodate",
  });
  await devApp.waitFor("id:next-updates-client-row");
  expect(devApp.texts()).toContain("Not self-updating");
  expect(devApp.texts()).toContain("dev");
  expect(devApp.texts().filter((t) => t === "Up to date")).toHaveLength(1);

  const clientOnlyApp = await openFixture({
    hostCanCheck: "false",
    hostStatus: "reconnecting",
    clientUpdatable: "true",
    clientOffer: "none",
  });
  await clientOnlyApp.waitFor("id:next-updates-connect-btn");
  expect(clientOnlyApp.texts()).toContain("Not connected");
  expect(
    clientOnlyApp.accessibility("id:next-updates-check-btn")?.disabled,
  ).toBe(false);
  expect(clientOnlyApp.texts()).toContain("clientChecks:1");

  await clientOnlyApp.press("id:next-updates-check-btn");
  await clientOnlyApp.waitFor("text:clientChecks:2");

  await clientOnlyApp.press("id:next-updates-connect-btn");
  expect(clientOnlyApp.texts()).toContain("connect:1");
});

test("renders full Chinese localization cleanly without hardcoded English strings", async () => {
  const app = await openFixture(
    {
      hostScenario: "available",
      clientOffer: "app",
    },
    "zh-CN",
  );
  await app.waitFor("text:版本与更新");
  expect(app.texts()).toContain("正式版");
  expect(app.texts()).toContain("预发布版");
  expect(app.texts()).toContain("更新到 0.9.1");
  expect(app.texts()).toContain("下载更新");
  expect(app.texts()).not.toContain("Host Version");
  expect(app.texts()).not.toContain("Client Version");
});

test("Host release notes expand, Confirm Host Update sends exact payload without target, handles busy work and errors", async () => {
  const app = await openFixture(
    {
      hostScenario: "busy",
      deferStart: "true",
    },
    "en-US",
    { clock: {} },
  );
  await app.waitFor("id:next-updates-install-host-btn");
  expect(app.texts()).toContain("0.9.0 → 0.9.1");
  expect(
    app.accessibility("id:next-updates-release-notes-toggle")?.expanded,
  ).toBe(false);

  await app.press("id:next-updates-release-notes-toggle");
  await app.waitFor("id:next-updates-release-notes-body");
  expect(
    app.accessibility("id:next-updates-release-notes-toggle")?.expanded,
  ).toBe(true);
  expect(app.texts()).toContain("Highlights");
  expect(app.shows("id:next-updates-full-notes-btn")).toBe(true);

  await app.press("id:next-updates-install-host-btn");
  await app.waitFor("id:next-updates-confirm-host-modal");
  expect(app.texts()).toContain("• Task #1 Write release notes");
  expect(app.texts()).toContain("• Routine Nightly backup");

  // Triggering wait-for-work shows busy spinner while pending and surfaces RPC error if rejected
  await app.press("id:next-updates-confirm-host-wait");
  await app.waitUntil(
    () => app.accessibility("id:next-updates-confirm-host-wait")?.busy === true,
  );
  expect(app.shows("id:next-updates-confirm-host-modal")).toBe(true);

  await app.clock!.runFor(200);
  await app.waitFor("id:next-updates-confirm-host-error");
  expect(app.texts()).toContain("Upgrade service refused");
  expect(app.shows("id:next-updates-confirm-host-modal")).toBe(true);

  // Trigger force-now and verify exact upgrade.start payload (no { target })
  await app.press("id:next-updates-confirm-host-force");
  await app.waitUntil(
    () =>
      app.accessibility("id:next-updates-confirm-host-force")?.busy === true,
  );
  await app.clock!.runFor(200);
  await app.waitUntil(() => !app.shows("id:next-updates-confirm-host-modal"));

  const starts = readRpc(app).filter(
    (c) => c.target === "upgrade" && c.action === "start",
  );
  expect(starts).toHaveLength(2);
  expect(starts[0]!.args).toEqual({ force: false });
  expect("target" in starts[0]!.args).toBe(false);
  expect(starts[1]!.args).toEqual({ force: true });
  expect("target" in starts[1]!.args).toBe(false);
});

test("Host idle confirm, 5-step progress, waiting force-now, failed/rolled-back banners, and blocked reasons", async () => {
  const idleApp = await openFixture({
    hostScenario: "available",
  });
  await idleApp.waitFor("id:next-updates-install-host-btn");
  await idleApp.press("id:next-updates-install-host-btn");
  await idleApp.waitFor("id:next-updates-confirm-host-start");
  await idleApp.press("id:next-updates-confirm-host-start");
  await idleApp.waitUntil(
    () => !idleApp.shows("id:next-updates-confirm-host-modal"),
  );
  const startCall = readRpc(idleApp).find(
    (c) => c.target === "upgrade" && c.action === "start",
  );
  expect(startCall?.args).toEqual({ force: false });
  expect("target" in (startCall?.args ?? {})).toBe(false);

  // Downloading progress + 5 steps + cancel
  await idleApp.press("id:ctrl-host-downloading");
  await idleApp.waitFor("id:next-updates-host-progress");
  expect(idleApp.texts()).toContain("Downloading 62%");
  expect(idleApp.texts()).toContain("62%");
  expect(idleApp.texts()).toContain(
    "243.5 MB of 391.6 MB. Eta keeps working until the restart.",
  );
  expect(idleApp.shows("id:next-updates-host-steps")).toBe(true);
  expect(idleApp.texts()).toContain("Download");
  expect(idleApp.texts()).toContain("Wait for work");
  expect(idleApp.texts()).toContain("Back up");
  expect(idleApp.texts()).toContain("Restart");
  expect(idleApp.texts()).toContain("Check");
  expect(idleApp.shows("id:next-updates-host-progress-bar")).toBe(true);
  expect(idleApp.shows("role:progressbar")).toBe(true);

  await idleApp.press("id:next-updates-host-cancel-btn");
  expect(
    readRpc(idleApp).some(
      (c) => c.target === "upgrade" && c.action === "cancel",
    ),
  ).toBe(true);

  // Waiting phase + Update now (cancel + start force:true)
  await idleApp.press("id:ctrl-host-waiting");
  await idleApp.waitFor("id:next-updates-host-waiting-busy");
  expect(idleApp.texts()).toContain("• Task #7 Deploy build");
  await idleApp.press("id:next-updates-host-force-btn");
  await idleApp.waitUntil(() =>
    readRpc(idleApp).some(
      (c) =>
        c.target === "upgrade" && c.action === "start" && c.args.force === true,
    ),
  );

  // Failed & rolled-back banners
  await idleApp.press("id:ctrl-host-failed");
  await idleApp.waitFor("id:next-updates-host-result-banner");
  expect(idleApp.texts()).toContain("Update failed");
  expect(idleApp.texts()).toContain(
    "The update to 0.9.5 failed. Nothing changed.",
  );
  expect(idleApp.accessibility("id:next-updates-install-host-btn")?.name).toBe(
    "Try again",
  );

  await idleApp.press("id:ctrl-host-rolled-back");
  await idleApp.waitFor("text:Went back to 0.9.0");
  expect(idleApp.accessibility("id:next-updates-install-host-btn")?.name).toBe(
    "Try 0.9.1 again",
  );

  // Blocked host (service & source)
  const blockedApp = await openFixture({
    hostScenario: "blocked-service",
  });
  await blockedApp.waitFor("id:next-updates-host-blocked-banner");
  expect(blockedApp.texts()).toContain("Manual update");
  expect(blockedApp.texts()).toContain(
    "This Host must run as a service to update from Settings.",
  );

  const sourceBlockedApp = await openFixture({
    hostScenario: "blocked-source",
  });
  await sourceBlockedApp.waitFor("id:next-updates-host-blocked-banner");
  expect(sourceBlockedApp.texts()).toContain(
    "This Host runs from a checkout. Update the checkout and restart it.",
  );
});

test("Client flow covers download progress, ready, restart confirm modal with local-host upgrade lock, and failure/retry", async () => {
  const app = await openFixture({
    hostScenario: "uptodate",
    clientOffer: "app",
  });
  await app.waitFor("id:next-updates-client-action-btn");
  expect(app.texts()).toContain("1.2.0 → 1.3.0");
  expect(app.accessibility("id:next-updates-client-action-btn")?.name).toBe(
    "Download update",
  );

  await app.press("id:next-updates-client-action-btn");
  await app.waitFor("id:next-updates-client-progress");
  expect(app.texts()).toContain("45.0 MB of 100.0 MB");
  expect(app.texts()).toContain("45%");
  expect(app.shows("id:next-updates-client-progress-bar")).toBe(true);
  expect(app.shows("role:progressbar")).toBe(true);
  expect(
    app.accessibility("id:next-updates-client-channel-seg")?.disabled,
  ).toBe(true);

  await app.press("id:ctrl-client-ready");
  await app.waitFor("text:Ready");
  expect(app.accessibility("id:next-updates-client-action-btn")?.name).toBe(
    "Restart to update",
  );

  // While local host is mid-upgrade, Desktop Restart modal blocks "Restart now"
  await app.press("id:ctrl-host-downloading");
  await app.press("id:next-updates-client-action-btn");
  await app.waitFor("id:next-updates-confirm-client-modal");
  expect(app.shows("id:next-updates-client-host-lock-banner")).toBe(true);
  expect(
    app.accessibility("id:next-updates-confirm-client-restart")?.disabled,
  ).toBe(true);

  // Close modal, finish host upgrade, reopen modal -> Restart now unlocks and triggers restart
  await app.press("id:next-updates-confirm-client-modal >> label:Cancel");
  await app.waitUntil(() => !app.shows("id:next-updates-confirm-client-modal"));
  await app.press("id:ctrl-host-done");
  await app.press("id:next-updates-client-action-btn");
  await app.waitFor("id:next-updates-confirm-client-modal");
  expect(
    app.accessibility("id:next-updates-confirm-client-restart")?.disabled,
  ).toBe(false);
  await app.press("id:next-updates-confirm-client-restart");
  await app.waitFor("text:clientRestarts:1");

  // Client failure + retry
  const failApp = await openFixture({
    hostScenario: "uptodate",
    clientFail: "true",
  });
  await failApp.waitFor("id:next-updates-client-error-banner");
  expect(failApp.texts()).toContain("Client update server unreachable");
  expect(failApp.accessibility("id:next-updates-client-action-btn")?.name).toBe(
    "Retry",
  );
  await failApp.press("id:next-updates-client-action-btn");
  await failApp.waitFor("text:clientChecks:2");

  // Flatpak & Android platform copy
  const flatpakApp = await openFixture({
    clientPlatform: "flatpak",
    clientOffer: "flatpak",
  });
  await flatpakApp.waitFor("text:Desktop app · Flatpak");
  expect(
    flatpakApp.accessibility("id:next-updates-client-action-btn")?.name,
  ).toBe("Download Flatpak");

  const androidPkgApp = await openFixture({
    clientPlatform: "android",
    clientOffer: "package",
  });
  await androidPkgApp.waitFor("text:Android app · this device");
  await androidPkgApp.press("id:ctrl-client-ready");
  await androidPkgApp.waitFor("text:Ready");
  expect(
    androidPkgApp.accessibility("id:next-updates-client-action-btn")?.name,
  ).toBe("Close Eta to update");
});

test("Dual channel SegControls show optimistic/spinner feedback and Advanced source/token modals save and reset", async () => {
  const app = await openFixture({
    hostScenario: "uptodate",
    clientOffer: "none",
    deferPrerelease: "true",
  });
  await app.waitFor("id:next-updates-channels");

  // Host channel optimistic update + spinner + failure rollback
  const hostSegPre =
    "id:next-updates-host-channel-seg >> role:tab[Pre-release]";
  await app.press(hostSegPre);
  await app.waitFor("id:next-updates-host-channel-spinner");
  expect(app.accessibility(hostSegPre)?.selected).toBe(true);

  await app.press("id:ctrl-fail-pre");
  await app.waitFor("id:next-updates-host-error-banner");
  expect(app.texts()).toContain("Channel change rejected");
  expect(
    app.accessibility("id:next-updates-host-channel-seg >> role:tab[Stable]")
      ?.selected,
  ).toBe(true);

  // Save succeeds
  await app.press(hostSegPre);
  await app.waitFor("id:next-updates-host-channel-spinner");
  await app.press("id:ctrl-resolve-pre");
  await app.waitUntil(() => !app.shows("id:next-updates-host-channel-spinner"));
  expect(app.accessibility(hostSegPre)?.selected).toBe(true);

  // Client channel switches to rc and triggers recheck
  await app.press(
    "id:next-updates-client-channel-seg >> role:tab[Pre-release]",
  );
  await app.waitFor("text:clientChecks:2");

  // Advanced card starts collapsed for default build source
  expect(app.accessibility("id:next-updates-advanced-toggle")?.expanded).toBe(
    false,
  );
  expect(app.shows("id:next-updates-upstream-row")).toBe(false);

  await app.press("id:next-updates-advanced-toggle");
  await app.waitFor("id:next-updates-upstream-row");
  expect(app.shows("id:next-updates-token-row")).toBe(true);

  // Edit & reset upstream
  await app.press("id:next-updates-upstream-btn");
  await app.waitFor("id:next-updates-source-modal");
  await app.type("id:next-updates-source-input", "my-org/eta");
  await app.press("id:next-updates-source-save-btn");
  await app.waitUntil(() => !app.shows("id:next-updates-source-modal"));
  expect(
    readRpc(app).some(
      (c) =>
        c.target === "upgrade" &&
        c.action === "setUpstream" &&
        c.args.upstream === "my-org/eta",
    ),
  ).toBe(true);

  await app.press("id:next-updates-upstream-btn");
  await app.waitFor("id:next-updates-source-reset-btn");
  await app.press("id:next-updates-source-reset-btn");
  await app.waitUntil(() => !app.shows("id:next-updates-source-modal"));
  expect(
    readRpc(app).some(
      (c) =>
        c.target === "upgrade" &&
        c.action === "setUpstream" &&
        c.args.upstream === undefined,
    ),
  ).toBe(true);

  // Edit & remove token
  await app.press("id:next-updates-token-btn");
  await app.waitFor("id:next-updates-source-modal");
  await app.type("id:next-updates-source-input", "ghp_test_secret");
  await app.press("id:next-updates-source-save-btn");
  await app.waitUntil(() => !app.shows("id:next-updates-source-modal"));
  expect(
    readRpc(app).some(
      (c) =>
        c.target === "upgrade" &&
        c.action === "setToken" &&
        c.args.token === "ghp_test_secret",
    ),
  ).toBe(true);

  await app.press("id:next-updates-token-btn");
  await app.waitFor("id:next-updates-source-reset-btn");
  await app.press("id:next-updates-source-reset-btn");
  await app.waitUntil(() => !app.shows("id:next-updates-source-modal"));
  expect(
    readRpc(app).some(
      (c) =>
        c.target === "upgrade" &&
        c.action === "setToken" &&
        c.args.token === undefined,
    ),
  ).toBe(true);
});

test("Advanced section auto-expands for custom upstream and NextSettingsPage sidebar badge reflects both Host and Client offers", async () => {
  const customApp = await openFixture({
    hostScenario: "custom-upstream",
  });
  await customApp.waitFor("id:next-updates-upstream-row");
  expect(
    customApp.accessibility("id:next-updates-advanced-toggle")?.expanded,
  ).toBe(true);
  expect(customApp.texts()).toContain("custom/eta-fork · Settings");

  const pageApp = await openFixture({
    mode: "page",
    hostScenario: "available",
  });
  await pageApp.waitFor("id:next-settings-nav-updates");
  expect(pageApp.texts()).toContain("0.9.1");

  // When Host has no offer, a Client offer still produces the warning badge on "updates" nav item.
  await pageApp.press("id:ctrl-set-page-host-clear");
  await pageApp.press("id:ctrl-set-page-client-offer");
  await pageApp.waitFor("text:1.3.0");
});

test("a Windows Host that is not a service says how to set one up, with its own path", async () => {
  const app = await openFixture({
    hostScenario: "blocked-windows-service",
    hostProgram: "& 'D:\\tools\\eta-host.exe'",
  });
  const command = "& 'D:\\tools\\eta-host.exe' install-service";
  await app.waitFor("id:next-updates-windows-service");
  expect(app.texts()).toContain(
    "Set up the Windows service to update this Host from Settings.",
  );
  expect(app.texts()).toContain(command);
  expect(app.texts()).toContain(
    "Then press Ctrl+C in the window of the Host you started by hand. The service takes over from it.",
  );
  await app.press("id:next-updates-windows-service-copy");
  await app.waitFor("text:Copied");
  expect(app.clipboard()).toBe(command);
});

test("the Windows service steps are in Chinese too", async () => {
  const app = await openFixture(
    { hostScenario: "blocked-windows-service" },
    "zh-CN",
  );
  await app.waitFor("id:next-updates-windows-service");
  expect(app.texts()).toContain(
    "然后在手动启动的主机窗口里按 Ctrl+C 停止它，服务会接替它运行。",
  );
});
