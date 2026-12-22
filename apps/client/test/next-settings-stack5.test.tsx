import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-settings-stack5.tsx";

test("MCP browser sign-in dismisses the manual callback without resubmitting", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
    storage: { browserLogin: "automatic" },
  });
  await app.press("id:next-settings-nav-mcp");
  await app.press("id:next-mcp-login-btn-linear-oauth");
  await app.waitFor("text:linear-oauth · Signed in");
  expect(app.count("id:next-mcp-oauth-modal")).toBe(0);
});

test("a late manual callback error does not undo browser sign-in", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
    storage: { browserLogin: "race" },
  });
  await app.press("id:next-settings-nav-mcp");
  await app.press("id:next-mcp-login-btn-linear-oauth");
  await app.waitFor("id:next-mcp-oauth-modal");
  await app.type(
    "id:next-mcp-callback-input",
    "http://localhost/callback?code=test",
  );
  await app.press("id:next-mcp-complete-login-btn");
  await app.waitFor("text:linear-oauth · Signed in");
  expect(app.count("id:next-mcp-oauth-modal")).toBe(0);
  expect(app.texts()).not.toContain("No pending login with that id");
});

test("Stack 5 P0 parity: Models OAuth/discovery, Machines QR/pending/SSH/Tailscale, Diagnostics 6-tab + Data, MCP OAuth, Row Search", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
  });

  // 1. IA-03 Row-level Settings Search: query "opentelemetry" jumps to Diagnostics > OpenTelemetry tab & highlights
  await app.type("id:next-settings-search-input", "opentelemetry");
  await app.waitFor("id:next-settings-search-results");
  await app.waitFor("id:next-settings-search-row-diagnostics-telemetry");
  await app.press("id:next-settings-search-row-diagnostics-telemetry");
  await app.waitFor("id:next-settings-diagnostics");
  await app.waitFor("id:next-diagnostics-tab-telemetry");
  await app.waitFor("id:next-settings-highlight-diagnostics-telemetry");
  await app.press("id:next-settings-search-clear");

  // 2. SET-03 Diagnostics 6-tab workbench, Run Waterfall, Data maintenance, Tools, Bundle Modal
  expect(app.texts()).not.toContain("2 errors");
  expect(app.texts()).toContain("1 error");

  await app.press("label:Overview");
  await app.waitFor("id:next-diagnostics-tab-overview");
  await app.press("id:next-diagnostics-problem-fp-timeout-1");
  await app.waitFor("id:next-diagnostics-tab-logs");
  expect(app.texts()).toContain("Upstream gateway rate limit exceeded");

  await app.press("label:Runs");
  await app.waitFor("id:next-diagnostics-tab-runs");
  await app.press("id:next-diagnostics-run-row-trace-run-1");
  await app.waitFor("id:next-diagnostics-run-timeline");
  await app.press("label:Close >> nth=0");

  await app.press("label:Data");
  await app.waitFor("id:next-diagnostics-tab-data");
  await app.press("id:next-data-check-btn");
  await app.press("id:next-data-backup-now-btn");
  await app.waitFor("id:next-data-backup-eta-manual-now.db.zst");
  await app.press("id:next-data-reset-btn");
  await app.waitFor("id:next-data-maintain-modal");
  await app.press("label:Cancel");

  await app.press("label:Tools");
  await app.waitFor("id:next-diagnostics-tab-tools");
  await app.waitFor("id:next-diagnostics-picker-toggle");

  await app.press("id:next-diagnostics-export-bundle-btn");
  await app.waitFor("id:next-diagnostics-bundle-modal");
  await app.press("id:next-diagnostics-bundle-preview-btn");
  expect(app.texts().join("\n")).toContain("Eta 1.4.0-dev");
  await app.press("label:Close >> nth=0");

  // 3. SET-01 Models OAuth / Device-code & Provider auto-discovery
  await app.press("id:next-settings-nav-models");
  await app.waitFor("id:next-settings-models");
  await app.waitFor("id:next-models-subscriptions-section");
  expect(app.texts().join("\n")).toContain("dev@eta.example");

  await app.press("id:next-models-add-btn");
  await app.waitFor("id:next-model-modal");
  await app.press("id:next-model-preset-codex");
  await app.waitFor("id:next-model-device-login");
  expect(app.texts()).toContain("ETA-4291");
  await app.press("id:next-model-wizard-back");
  await app.press("id:next-model-preset-local");
  await app.press("id:next-model-wizard-connect");
  await app.waitFor("id:next-model-picker");
  expect(app.texts()).toContain("Llama 3.3 70B");
  await app.press("id:next-model-wizard-cancel");

  // 4. SET-02 Machines QR Pairing, Pending Status Fix + Approval, SSH Deploy, Tailscale HTTPS
  await app.press("id:next-settings-nav-machines");
  await app.waitFor("id:next-settings-machines");
  expect(app.texts()).toContain("Awaiting approval");

  await app.press("id:next-machines-connect-phone-btn");
  await app.waitFor("id:next-phone-pairing-modal");
  await app.waitFor("id:next-phone-qr-image");
  await app.press("label:Close >> nth=0");

  await app.press("id:next-machine-approve-linux-pending");
  await app.waitFor("id:next-machine-detail-modal");
  await app.waitFor("id:next-machine-pending-panel");
  await app.type(
    "id:next-machine-fingerprint-input",
    "SHA256:abc123fingerprint",
  );
  await app.press("id:next-machine-approve-submit");
  expect(app.texts()).not.toContain("Awaiting approval");

  await app.press("id:next-machines-add-btn");
  await app.waitFor("id:next-machine-modal");
  await app.press("label:Install over SSH");
  await app.waitFor("id:next-machine-ssh-form");
  await app.press("label:Close >> nth=0");

  await app.waitFor("id:next-machines-tailscale-section");
  await app.press("id:next-tailscale-toggle");
  await app.waitFor("id:next-tailscale-status-pill");
  expect(app.texts()).toContain("https://mac-studio.tail123.ts.net:443");

  // 5. SET-04 MCP OAuth Login, Complete Login, Auth Badges & Logout
  await app.press("id:next-settings-nav-mcp");
  await app.waitFor("id:next-settings-mcp");
  expect(app.texts()).toContain("Needs sign-in");

  await app.press("id:next-mcp-login-btn-linear-oauth");
  await app.waitFor("id:next-mcp-oauth-modal");
  await app.type(
    "id:next-mcp-callback-input",
    "http://localhost:19999/callback?code=auth-ok",
  );
  await app.press("id:next-mcp-complete-login-btn");
  await app.waitFor("id:next-mcp-signedin-pill-linear-oauth");

  await app.press("id:next-mcp-logout-btn-linear-oauth");
  await app.waitFor("id:next-mcp-logout-modal");
  await app.press("id:next-mcp-logout-confirm-btn");
  expect(app.texts()).toContain("Needs sign-in");
});
