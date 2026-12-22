---
name: eta-ios-simulator
description: Verify real UIKit / iOS 26 UI behavior and capture iOS Simulator screenshots with nsh test --target ios, either locally on macOS or via an on-demand temporary GitHub Actions macos-26 workflow removed before merging.
---

# Verifying Eta Client on Real iOS Simulator

Use this skill whenever a change touches native iOS / UIKit behavior that headless `nsh test` and Chromium Playwright cannot render:

- iOS 26 Liquid Glass `UITabBar` (`apps/client/src/next/navigation/phone-tab-bar.tsx`)
- Native `<NavStack>` / `<NavPage>` (`UINavigationController` swipe-back, `hidesBottomBarWhenPushed`, safe-area layout) in `apps/client/src/next/ui/push-stack.tsx`
- Native `<Sheet>` detents, grabber behavior, scroll handoff, and keyboard auto-expansion (`apps/client/src/next/ui/bottom-sheet.tsx`)
- Safe-area insets, SF Symbols, or system dark/light appearance transitions on iOS

**Do not keep a permanent iOS Simulator workflow in `.github/workflows/` or permanent screenshot-only test/fixture files in `apps/client/test/`.** Keep the reusable template at [`references/ios-simulator-workflow.yml`](references/ios-simulator-workflow.yml), drop it into `.github/workflows/` only while capturing screenshots on a PR branch, and remove it (plus any temporary screenshot-only test/fixture files) before merging so `main` never accumulates brittle showcase fixtures in 3-platform CI.

## 1. Writing Dual-Mode `nsh/test` Screenshot Tests

Temporarily instrument the target feature's `nsh/test` file (or add a temporary `test/<feature>-ios-screenshots.test.tsx` and remove it before merge) using an existing shared fixture such as [`apps/client/test/fixtures/next-workspace.tsx`](../../../apps/client/test/fixtures/next-workspace.tsx).

Rules so the same test passes in headless Linux/Windows/macOS CI **and** captures PNGs on a real iOS Simulator:

1. **Write to a relative path under `.nsh/`**: use `const shotDir = ".nsh/ios-screenshots"` (`apps/client/.nsh/` is gitignored). Do **not** read `process.env` inside `nsh/test` files — NSH executes tests in its own JS runtime without inheriting outer shell environment variables.
2. **Never call `console.log`**: `@eta/client:lint` enforces `no-console` (only `warn` and `error` are permitted).
3. **Gracefully skip captures on headless runners** and short-circuit after the first rejection so CI avoids redundant `app.wait(600)` delays:

   ```tsx
   let canCaptureScreenshots = true;

   async function capture(app: App, name: string): Promise<void> {
     if (!canCaptureScreenshots) return;
     try {
       await app.wait(600);
       await app.screenshot(`${shotDir}/${name}`);
     } catch {
       // Headless runs do not render pixels and reject app.screenshot().
       canCaptureScreenshots = false;
     }
   }
   ```

4. **Give the test a `120_000` ms timeout**: `test("...", async () => { ... }, 120_000)` leaves headroom for Simulator launch, UIKit animations, and `app.setColorScheme("dark")`.
5. **Pop with the app's custom back button when `headerVisible={false}`**: because UIKit's navigation bar back button is hidden, press the visible custom back button (for example `id:next-chat-back-btn`).
6. **Reuse shared fixtures or seed contract-valid data**: prefer existing shared fixtures (such as `apps/client/test/fixtures/next-workspace.tsx`) or construct complete objects matching contract types instead of partial `as InteractionView` / `as MessageView` type assertions so the screen renders realistically without breaking CI.

## 2. Mode A — Local macOS Simulator Verification

Use this mode on macOS with Xcode and the iOS Simulator runtime installed:

```bash
# 1. Activate pinned nsh from .nsh_version (install first if missing)
eval "$(nshvm env)" && nshvm use

# 2. Ensure the Rust iOS Simulator target is installed
rustup target add aarch64-apple-ios-sim

# 3. Pick the newest available iPhone Simulator (preferring 17/16/15 Pro)
SIM_UDID=$(xcrun simctl list devices available -j | bun -e '
  const data = JSON.parse(await Bun.stdin.text());
  const iosRuntimes = Object.keys(data.devices)
    .filter((r) => r.includes("iOS"))
    .sort()
    .reverse();
  for (const runtime of iosRuntimes) {
    const iphones = (data.devices[runtime] || []).filter(
      (d) => d.isAvailable && d.name.startsWith("iPhone"),
    );
    const preferred =
      iphones.find((d) => /iPhone (17|16|15) Pro$/.test(d.name)) ||
      iphones.find((d) => /iPhone (17|16|15)$/.test(d.name)) ||
      iphones.at(-1);
    if (preferred) {
      console.log(preferred.udid);
      process.exit(0);
    }
  }
  process.exit(1);
')

# 4. Boot the simulator and normalize the status bar to 9:41
xcrun simctl boot "$SIM_UDID" || true
xcrun simctl bootstatus "$SIM_UDID" -b
xcrun simctl status_bar "$SIM_UDID" override \
  --time "9:41" \
  --batteryState charged \
  --batteryLevel 100 \
  --wifiBars 3 \
  --cellularMode active \
  --cellularBars 4 || true

# 5. Run the test and capture PNGs into apps/client/.nsh/ios-screenshots/
rm -rf apps/client/.nsh/ios-screenshots
mkdir -p apps/client/.nsh/ios-screenshots
bun scripts/nsh-client.ts test -v --target ios --device "$SIM_UDID" \
  test/<your-ios-test>.test.tsx
ls -lh apps/client/.nsh/ios-screenshots
```

Inspect every PNG with `read_file`, then deliver via `gh pr edit -R 0xfe-project/eta <pr> --attach ...` or `publish_artifact`. Never commit PNGs to git.

## 3. Mode B — On-Demand GitHub Actions `macos-26` Workflow (Linux / Windows)

When working without a local Mac, use [`references/ios-simulator-workflow.yml`](references/ios-simulator-workflow.yml) temporarily on your PR branch to capture real iOS 26 Simulator screenshots on GitHub-hosted `macos-26` runners.

### Step 1: Temporarily Add the Workflow on Your PR Branch

```bash
cp .agents/skills/eta-ios-simulator/references/ios-simulator-workflow.yml \
  .github/workflows/ios-simulator-screenshots.yml
git add .github/workflows/ios-simulator-screenshots.yml
git commit -m "chore(ci): temporarily capture iOS Simulator screenshots"
git push
```

- Because `.github/workflows/ios-simulator-screenshots.yml` is listed in `pull_request.paths`, pushing to an open PR triggers the `macos-26` run automatically — it does **not** need to exist on `main`.
- To run your screenshot test, set `test_path` / `TEST_PATH` in the copied `.github/workflows/ios-simulator-screenshots.yml` (and `pull_request.paths` if needed) to the target `nsh/test` file that writes PNGs into `.nsh/ios-screenshots/` before pushing.
- Expected duration: **~35–38 min cold** (`timeout-minutes: 60`) while building the iOS Simulator dev host, and **~7–8 min warm** once `actions/cache@v4` populates `~/.nsh`, `~/.cargo/registry`, `~/.cargo/git`, and `apps/client/.nsh`.

### Step 2: Wait Non-Blockingly for the Run

- **Inside Eta**: use `wait_external` (never hold a slot with `gh run watch`, `gh pr checks --watch`, or `sleep` loops).
- **Outside Eta**: watch in the background via `gh run watch <run-id> -R 0xfe-project/eta --exit-status`.

Find the run ID when needed:

```bash
gh run list -R 0xfe-project/eta \
  --workflow "iOS Simulator Screenshots" \
  --branch "$(git branch --show-current)" \
  --limit 5
```

### Step 3: Download, Inspect, and Attach Screenshots

```bash
rm -rf /tmp/eta-shots/ios-sim
gh run download <run-id> -R 0xfe-project/eta \
  -n ios-simulator-screenshots \
  -D /tmp/eta-shots/ios-sim
ls -lh /tmp/eta-shots/ios-sim
```

- Open **every** downloaded PNG with `read_file` to catch real UIKit issues that headless tests miss (for example, a flex-slot bottom gap when `hidesBottomBarWhenPushed` hides `UITabBar`, fixed by positioning the native `<TabBar>` with `position: "absolute", left: 0, right: 0, bottom: 0`).
- Attach verified images via `gh pr edit -R 0xfe-project/eta <pr> --body-file /tmp/pr-body.md --attach ...` (or `gh pr comment -R 0xfe-project/eta <pr> --attach ...`) or publish them with `publish_artifact`.
- Clean up `/tmp/eta-shots/ios-sim` once attached or published.

### Step 4: Mandatory Cleanup Before Merging

Delete the temporary workflow (and any temporary screenshot-only test or fixture files) from your PR branch **before** merging so `main` never accumulates a permanent iOS Simulator Action or brittle showcase fixtures:

```bash
git rm .github/workflows/ios-simulator-screenshots.yml
# Also remove any temporary screenshot-only test/fixture files added for the capture:
# git rm apps/client/test/<feature>-ios-screenshots.test.tsx
git commit -m "chore(ci): remove temporary iOS Simulator screenshot workflow"
git push
```

Confirm `ls .github/workflows/` contains no `ios-simulator*` file and wait for regular PR CI to pass before merging.
