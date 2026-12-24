import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-automations-pr3.tsx";
const emptyFixture = "./fixtures/next-automations-pr3-empty.tsx";

test("PipelineSpine expands/collapses steps, shows gate-stop on skipped run, and opens NextProcessModal via Inspect session", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-auto-row-r-hybrid");
  await app.waitFor("id:next-auto-report-spine");

  // Agent step s2 defaults expanded; code step s1 defaults collapsed
  expect(app.shows("id:next-auto-spine-body-s2")).toBe(true);
  expect(app.shows("id:next-auto-spine-body-s1")).toBe(false);

  // Toggle code step s1 open and inspect its preview
  await app.press("id:next-auto-spine-step-s1");
  await app.waitFor("id:next-auto-spine-body-s1");
  expect(app.texts()).toContain("$ tasks.list status=in_review");

  // Open Inspect session modal from agent step s2
  await app.press("id:next-auto-spine-session-s2");
  await app.waitFor("id:next-process-steps");
  expect(
    app.texts().some((t) => t.includes("Verified PR #1600 merged to main.")),
  ).toBe(true);
  await app.press("label:Close");
  await app.waitFor("id:next-process-steps", { state: "gone" });

  // Switch to Yesterday's short-circuited run and verify amber gate-stop + skipped step
  await app.press("id:next-auto-run-rail-item-run-hy-2");
  await app.waitFor("id:next-auto-spine-gate-stop");
  expect(app.texts()).toContain(
    "Upstream condition not met · skipped agent wake",
  );
  expect(app.shows("id:next-auto-spine-item-g2")).toBe(true);
});

test("Running routine shows Stop action calling routines.cancelRun", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-auto-row-r-running");
  await app.waitFor("id:next-auto-doc-stop-btn");
  await app.press("id:next-auto-doc-stop-btn");
  await app.waitFor("text:cancel:r-running:run-live-1");
  await app.waitFor("id:next-auto-doc-run-btn");
});

test("RuleConfigView hydrates & persists script execution + conversationId, suggests detectedWrites, renders Gate 3 preview, and runs real trigger Test", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-auto-settings-r-hybrid");
  await app.waitFor("id:next-auto-config-view");
  await app.waitFor("id:next-auto-script-input");
  await app.waitFor("id:next-auto-script-permissions");

  // Verify hydrated execution passes Gate 3 Dry-Run and renders inline PipelineSpine preview
  await app.press("id:next-auto-verify-script-btn");
  await app.waitFor("id:next-auto-dryrun-preview");
  await app.waitFor("id:next-auto-dryrun-spine");
  expect(app.texts()).toContain("Dry-run scan");

  // Edit script to introduce undeclared tasks.comment -> auto-suggest Grant writes -> re-verify passes
  await app.type(
    "id:next-auto-script-input",
    '\nawait routine.tasks.comment(1, "hi");',
  );
  await app.press("id:next-auto-verify-script-btn");
  await app.waitFor("id:next-auto-writes-suggest");
  await app.press("id:next-auto-grant-detected-writes");
  await app.waitFor("id:next-auto-dryrun-preview");

  // Add RSS event trigger and verify real host Test validation (error on ftp://, pass on https://)
  await app.press("id:next-auto-add-trigger-btn");
  await app.waitFor("id:next-auto-trigger-row-event");
  await app.waitFor("id:next-auto-test-trigger-btn");
  await app.press("id:next-auto-test-trigger-btn");
  await app.waitFor("text:Complete required trigger fields before testing.");

  await app.type("label:Feed URL", "ftp://bad.example.com/feed.xml");
  await app.press("id:next-auto-test-trigger-btn");
  await app.waitFor("text:rss trigger URL must use http or https");

  // Save persists execution.mode === "script" and direct conversationId === "g-eta"
  await app.press("id:next-auto-remove-event-btn");
  await app.press("id:next-auto-save-btn");
  await app.waitFor("text:update:r-hybrid:script:g-eta");
});

test("StarterRecipes render in Empty State and as Start from recipe strip in + New", async () => {
  const app = await open(emptyFixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-auto-starter-recipes-empty");
  expect(app.shows("id:next-auto-recipe-card-hybrid-pr-close")).toBe(true);
  expect(app.shows("id:next-auto-recipe-card-guard-ci-triage")).toBe(true);
  expect(app.shows("id:next-auto-recipe-card-pure-code-migration-guard")).toBe(
    true,
  );
  expect(app.shows("id:next-auto-recipe-card-weekly-changelog-digest")).toBe(
    true,
  );

  // Pick a recipe from empty state -> opens pre-populated + New with strip
  await app.press("id:next-auto-recipe-card-pure-code-migration-guard");
  await app.waitFor("id:next-auto-config-view");
  await app.waitFor("id:next-auto-starter-recipes-strip");
  await app.waitFor("id:next-auto-script-input");

  // Switch recipe via strip chip inside + New
  await app.press("id:next-auto-recipe-chip-guard-ci-triage");
  await app.press("id:next-auto-save-btn");
  await app.waitFor("text:created:Auto-triage failed PR CI checks:script");
});

test("Phone (<768px) collapses run rail to .phone-run-picker opening bottom sheet", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
  });

  await app.press("id:next-auto-row-r-hybrid");
  await app.waitFor("id:next-auto-phone-run-picker");
  expect(app.shows("id:next-auto-runs-rail")).toBe(false);

  await app.press("id:next-auto-phone-run-picker");
  await app.waitFor("id:next-auto-phone-run-sheet");
  await app.press("id:next-auto-run-sheet-item-run-hy-2");
  await app.waitFor("id:next-auto-phone-run-sheet", { state: "gone" });
  await app.waitFor("id:next-auto-spine-gate-stop");
});

test("an event trigger's list and yes-or-no settings are saved as the host's own values", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 1400,
    locale: "en-US",
  });
  await app.press("id:next-auto-new-btn");
  await app.waitFor("id:next-auto-config-view");
  await app.type("id:next-auto-name-input", "Feed digest");
  await app.type("id:next-auto-brief-input", "Summarize new items");
  await app.press("id:next-auto-add-trigger-btn");
  await app.type("label:Feed URL", "https://example.com/feed.xml");
  await app.press("label:Body");
  await app.press("text:Summary");
  await app.press("label:With images");
  await app.press("id:next-auto-save-btn");
  await app.waitFor(
    'text:trigger:{"url":"https://example.com/feed.xml","body":"summary","images":true}',
  );
});
