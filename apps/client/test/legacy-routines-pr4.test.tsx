import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/legacy-routines-pr4.tsx";
const emptyFixture = "./fixtures/legacy-routines-pr4-empty.tsx";

test("PipelineSpine expands/collapses steps, shows gate-stop on skipped run, and opens RunPanel + MemberRun via Inspect session", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:legacy-routine-row-r-hybrid");
  await app.waitFor("id:legacy-routine-report-spine");

  // Agent step s2 defaults expanded; code step s1 defaults collapsed
  expect(app.shows("id:legacy-routine-spine-body-s2")).toBe(true);
  expect(app.shows("id:legacy-routine-spine-body-s1")).toBe(false);

  // Toggle code step s1 open and inspect its preview
  await app.press("id:legacy-routine-spine-step-s1");
  await app.waitFor("id:legacy-routine-spine-body-s1");
  expect(app.texts()).toContain("$ tasks.list status=in_review");

  // Open Inspect session modal from agent step s2 (Legacy RunPanel + MemberRun)
  await app.press("id:legacy-routine-spine-session-s2");
  await app.waitFor("text:Verified PR #1600 merged to main.");
  await app.press("label:Close");
  await app.waitUntil(
    () => !app.shows("text:Verified PR #1600 merged to main."),
  );

  // Switch to Yesterday's short-circuited run and verify gate-stop + skipped step
  await app.press("id:legacy-routine-run-rail-item-run-hy-2");
  await app.waitFor("id:legacy-routine-spine-gate-stop");
  expect(app.texts()).toContain(
    "Upstream condition not met · skipped agent wake",
  );
  expect(app.shows("id:legacy-routine-spine-item-g2")).toBe(true);
});

test("Running routine unified header shows Stop action calling routines.cancelRun", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:legacy-routine-row-r-running");
  await app.waitFor("id:legacy-routine-header");
  await app.waitFor("id:legacy-routine-stop-btn");
  await app.press("id:legacy-routine-stop-btn");
  await app.waitFor("text:cancel:r-running:run-live-1");
  await app.waitFor("id:legacy-routine-run-btn");
});

test("RoutineEditor hydrates & persists script execution + conversationId, suggests detectedWrites, renders Gate 3 preview, and runs real trigger Test", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:legacy-routine-row-r-hybrid");
  await app.waitFor("id:legacy-routine-tab-config");
  await app.press("id:legacy-routine-tab-config");
  await app.waitFor("id:legacy-routine-editor");
  await app.waitFor("id:legacy-routine-script-input");
  await app.waitFor("id:legacy-routine-script-permissions");

  // Verify hydrated execution passes Gate 3 Dry-Run and renders inline PipelineSpine preview
  await app.press("id:legacy-routine-verify-script-btn");
  await app.waitFor("id:legacy-routine-dryrun-preview");
  await app.waitFor("id:legacy-routine-dryrun-spine");
  expect(app.texts()).toContain("Dry-run scan");

  // Edit script to introduce undeclared tasks.comment -> auto-suggest Grant writes -> re-verify passes
  await app.type(
    "id:legacy-routine-script-input",
    '\nawait routine.tasks.comment(1, "hi");',
  );
  await app.press("id:legacy-routine-verify-script-btn");
  await app.waitFor("id:legacy-routine-writes-suggest");
  await app.press("id:legacy-routine-grant-detected-writes");
  await app.waitFor("id:legacy-routine-dryrun-preview");

  // Switch to event + schedule and verify real host Test validation (incomplete & bad scheme)
  await app.press("label:Event + schedule");
  await app.waitFor("id:legacy-routine-test-trigger-btn");
  await app.press("id:legacy-routine-test-trigger-btn");
  await app.waitFor("text:Complete required trigger fields before testing.");

  await app.waitFor("label:Feed URL");
  await app.type("label:Feed URL", "ftp://bad.example.com/feed.xml");
  await app.press("id:legacy-routine-test-trigger-btn");
  await app.waitFor("text:rss trigger URL must use http or https");

  // Switch back to Schedule only and save -> persists execution.mode === "script" and conversationId === "g-eta"
  await app.press("label:Schedule only");
  await app.press("label:Save");
  await app.waitFor("text:update:r-hybrid:script:g-eta");
});

test("StarterRecipes render in Empty State and as Start from recipe strip in + New", async () => {
  const app = await open(emptyFixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:legacy-routine-starter-recipes-empty");
  expect(app.shows("id:legacy-routine-recipe-card-hybrid-pr-close")).toBe(true);
  expect(app.shows("id:legacy-routine-recipe-card-guard-ci-triage")).toBe(true);
  expect(
    app.shows("id:legacy-routine-recipe-card-pure-code-migration-guard"),
  ).toBe(true);
  expect(
    app.shows("id:legacy-routine-recipe-card-weekly-changelog-digest"),
  ).toBe(true);

  // Pick a recipe from empty state -> opens pre-populated + New with strip
  await app.press("id:legacy-routine-recipe-card-pure-code-migration-guard");
  await app.waitFor("id:legacy-routine-editor");
  await app.waitFor("id:legacy-routine-starter-recipes-strip");
  await app.waitFor("id:legacy-routine-script-input");

  // Switch recipe via strip chip inside + New
  await app.press("id:legacy-routine-recipe-chip-guard-ci-triage");
  await app.press("label:Create");
  await app.waitFor("text:created:Auto-triage failed PR CI checks:script");
});

test("Phone (<768px) collapses run rail to .phone-run-picker opening bottom sheet", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
  });

  await app.press("id:legacy-routine-row-r-hybrid");
  await app.waitFor("id:legacy-routine-phone-run-picker");
  expect(app.shows("id:legacy-routine-runs-rail")).toBe(false);

  await app.press("id:legacy-routine-phone-run-picker");
  await app.waitFor("id:legacy-routine-phone-run-sheet");
  await app.press("id:legacy-routine-run-sheet-item-run-hy-2");
  await app.waitFor("id:legacy-routine-phone-run-sheet", { state: "gone" });
  await app.waitFor("id:legacy-routine-spine-gate-stop");
});

test("on a narrow phone the three trigger choices stay on the screen", async () => {
  const app = await open(emptyFixture, {
    width: 360,
    height: 800,
    locale: "en-US",
  });
  await app.press("label:New routine >> nth=0");
  await app.waitFor("label:Event + schedule");
  const choice = app.layout("label:Event + schedule")!;
  expect(choice.x + choice.width).toBeLessThanOrEqual(360 - 16);
});
