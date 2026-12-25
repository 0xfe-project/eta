---
name: eta-screenshot
description: Capture real nsh/eta UI screenshots and human-readable UI videos using bun run ui:snap (capture-ui.ts --build --attach-pr) and scripts/video-helpers.ts against an isolated host and incrementally built web bundle, with HTML artifact generation, H.264 transcoding, pre-upload keyframe checks, and gh --attach PR delivery.
---

# Capturing nsh / eta UI Screenshots

Use this skill whenever you need real screenshots of the `eta` client UI (for task/group review artifacts or PR descriptions). Always use `bun run ui:snap` (backed by [`scripts/capture-ui.ts`](scripts/capture-ui.ts) and `scripts/ui-snap.ts`) over writing ad-hoc Playwright scripts.

## Prerequisites & Automatic Warm Build Caches

- `bun` (repo package manager) and pinned `nsh` from `.nsh_version` via `nshvm` (override binary with `ETA_NSH`). **Never** skip `package:web` or UI PR screenshots as a GAP due to a stale default `nsh` binary.
- `bun run ui:snap` automatically:
  - Resolves the pinned `.nsh_version` binary via `nshvm` (failing fast with the exact `nshvm install` command if missing).
  - Preserves warm caches by defaulting `NSH_HOME="${NSH_HOME:-$HOME/.nsh}"` (never `/tmp/...`), enabling `RUSTC_WRAPPER=sccache` (+ shared `SCCACHE_DIR`) when installed, and auto-detecting Linux `llvm-ar` for `AR_wasm32_unknown_unknown`.
  - Checks whether `apps/client/dist/Eta` is fresh relative to `apps/client/src`, `apps/client/assets`, `packages/client-contracts/src`, `packages/client-wire-proto/src`, and `.nsh_version`, skipping redundant `package:web` builds when already up-to-date (`--rebuild` to force, `--no-build` to skip).
- If you ever run `package:web` manually on Linux, keep `NSH_HOME="${NSH_HOME:-$HOME/.nsh}"`, `RUSTC_WRAPPER="$(command -v sccache || true)"`, and version-suffixed `llvm-ar` for `AR_wasm32_unknown_unknown`.
- Output is written to `apps/client/dist/Eta` (`index.html` and `assets/`), **not** `apps/client/dist`.
- Always save screenshots outside the repository (e.g. `/tmp/eta-shots/...`) so images are never staged or committed to a code branch.

## 1. One-Command Capture (`bun run ui:snap` / `scripts/capture-ui.ts`)

`bun run ui:snap` invokes [`scripts/capture-ui.ts`](scripts/capture-ui.ts) with `--build`: it incrementally builds `apps/client/dist/Eta` when missing or stale, boots an isolated `HOME` host (`--no-llm --no-web` with preserved `NSH_HOME`), seeds sample agents/project/group/messages/tasks/routines over WS RPC (`op: "call"`), skips onboarding, captures screenshots in ~15-20s via Playwright Chromium, optionally builds a self-contained `index.html` gallery (`--html`) ready for `publish_artifact`, optionally merges and uploads inline PR screenshots (`--attach-pr <number>`), and cleans up all processes and temp directories on exit.

### Quickstart

```bash
# Build (only if missing/stale), capture, generate HTML gallery, and attach inline to a PR
bun run ui:snap -- \
  --out /tmp/eta-shots/my-feature \
  --routes chat,tasks \
  --widths 1280x800,390x844 \
  --themes light,dark \
  --seed rich \
  --html \
  --attach-pr <number>
```

If `playwright-core` is not resolvable from the repo root or local cache, run with `bunx`:

```bash
bunx -p playwright-core bun .agents/skills/eta-screenshot/scripts/capture-ui.ts \
  --build \
  --out /tmp/eta-shots/my-feature \
  --routes chat,tasks \
  --widths 1280x800,390x844 \
  --themes light,dark \
  --seed rich \
  --html
```

### CLI Options

| Flag                        | Default                       | Description                                                                                                                     |
| --------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `--web-dir <dir>`           | `apps/client/dist/Eta`        | Built web bundle directory containing `index.html` (use with `--no-build` for custom dirs).                                     |
| `--out <dir>`               | `/tmp/eta-shots/capture-<ts>` | Output folder for PNGs, `manifest.json`, and optional `index.html`.                                                             |
| `--build`                   | `false` (`true` in `ui:snap`) | Auto-activate `.nsh_version`, wire caches, and build `apps/client/dist/Eta` if missing or stale.                                |
| `--rebuild`                 | `false`                       | Force a clean `package:web` rebuild before capturing.                                                                           |
| `--no-build`                | `false`                       | Skip build/freshness check (overrides `--build`).                                                                               |
| `--routes <csv>`            | `chat`                        | Routes (`chat`, `tasks`, `routines`, `plugins`, `market`, `usage`, `settings`, `captain`, `pending`, `more`, or `/path?query`). |
| `--widths <csv>`            | `1280x800`                    | Viewports: `desktop` (`1280x800`), `wide` (`1440x900`), `tablet` (`1024x768`), `phone` (`390x844`), `WxH`, or bare width.       |
| `--themes <csv>`            | `light,dark`                  | Color schemes (`light`, `dark`, or `light,dark`).                                                                               |
| `--shots <csv>`             | —                             | Explicit shot list overriding `--routes`: `name:route[@WxH][@light\|dark][@legacy\|next]`.                                      |
| `--ui <legacy\|next>`       | `legacy`                      | Default client UI version (`legacy` Minimalist or `next` Colorful).                                                             |
| `--click, --clicks <spec>`  | —                             | Repeatable click selector before capture: `[shotName:]selector`.                                                                |
| `--storage <spec>`          | —                             | Repeatable `localStorage` init entry (`[shotName:]key=value`, auto-prefixed with `nsh:dev.eta.client:`).                        |
| `--scale <number>`          | `2`                           | Device pixel scale factor.                                                                                                      |
| `--seed <preset>`           | `basic`                       | WS RPC seed preset: `none`, `basic`, `rich`, `inbox`, `markdown-blocks`, `reply-watches`, `plugins`, or `typography`.           |
| `--html`                    | `false`                       | Generate a sandbox-safe single-page `<out>/index.html` gallery for `publish_artifact`.                                          |
| `--title <text>`            | `"Eta UI Captures"`           | Title rendered in `<out>/index.html`.                                                                                           |
| `--full-page`               | `false`                       | Capture the full scrollable page instead of only the viewport.                                                                  |
| `--wait-ms <ms>`            | `400`                         | Settle delay after render & font readiness checks.                                                                              |
| `--port <number>`           | `0`                           | Host port (`0` picks an ephemeral free port to avoid collisions).                                                               |
| `--timeout-ms <ms>`         | `30000`                       | Host startup and page readiness timeout.                                                                                        |
| `--keep-home`               | `false`                       | Keep the temporary isolated `SHOT_HOME` directory for debugging.                                                                |
| `--attach-pr <number>`      | —                             | Merge a `## Screenshots` Markdown table into the PR body and upload captured PNGs inline via `gh pr edit --attach`.             |
| `--pr-repo <owner/repo>`    | `"0xfe-project/eta"`          | Target GitHub repository for `--attach-pr`.                                                                                     |
| `--pr-section-title <text>` | `"Screenshots"`               | Heading title for the merged PR screenshot section.                                                                             |
| `--dry-run`                 | `false`                       | Preview the merged `--attach-pr` Markdown section and `gh pr edit` command without mutating the PR.                             |

### Custom `--shots` Examples

```bash
# Capture specific route/viewport/theme/UI combinations in one run
bun run ui:snap -- \
  --out /tmp/eta-shots/settings-audit \
  --seed basic \
  --html \
  --shots "chat-light:/chat@desktop@light@next,settings-dark:/settings@desktop@dark@next,tasks-phone:tasks@phone@light"
```

### Playwright / Chromium Discovery Order

`capture-ui.ts` checks `PLAYWRIGHT_MODULE`, standard `playwright-core`/`playwright` resolution, and local `~/.bun/install/cache` / `~/.npm/_npx` / `/tmp/bunx-*` caches automatically. For Chromium, it honors `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` and falls back to the newest installed browser under `~/.cache/ms-playwright` or system Chrome/Chromium if a cached `playwright-core` version points at a different revision.

## 2. Delivering Screenshots (No Orphan Preview Branches)

**Every PR modifying visible UI in `apps/client` MUST attach inline screenshots in the PR body under `## Screenshots`** (no Tier S visual skip, and publishing a task artifact alone does **not** replace PR body screenshots).

**Never commit PNG files to git and never create `previews/*` orphan branches.** Always use the two supported delivery channels:

1. **Pull request descriptions (`bun run ui:snap -- ... --attach-pr <number>`, preferred)**:
   Pass `--attach-pr <number>` (optionally `--dry-run` first to preview) to `ui:snap` so captured PNGs are formatted into a `## Screenshots` table, merged into the existing PR body without clobbering `## Summary` / `## Verification`, and uploaded inline via native `gh pr edit --attach` (up to 50 files per call). For custom captures or videos, invoke `gh pr edit --attach` directly:

   ```bash
   gh pr edit <number> -R 0xfe-project/eta \
     --body-file /tmp/pr-body.md \
     --attach '/tmp/eta-shots/my-feature/01-chat-1280x800-light.png#Desktop light (1280x800)' \
     --attach '/tmp/eta-shots/my-feature/02-chat-1280x800-dark.png#Desktop dark (1280x800)'
   ```

2. **Task & group review (`publish_artifact`)**:
   Run `ui:snap` with `--html` and pass `--out` directly to `publish_artifact` (`path: "/tmp/eta-shots/my-feature"`). The generated `index.html` uses relative image paths and zero forbidden APIs (`localStorage`, cookies, IndexedDB). Remember: `publish_artifact` complements, and does **not** replace, PR body screenshots.

Clean up `/tmp/eta-shots/my-feature` once `publish_artifact` and `gh pr edit --attach` complete.

## 3. Recording Human-Readable UI Videos (Mandatory Rules)

Whenever a PR changes interactive UI behavior, motion, drawers/sheets, toggles, or multi-step flows and needs a video clip, follow **all six rules below** and import the shared helper [`scripts/video-helpers.ts`](scripts/video-helpers.ts) instead of hand-rolling ad-hoc Playwright scripts. These rules codify failures seen across `#1146`, `#1166`, `#1167`, and `#1168`.

### The 6 Mandatory Rules

1. **Exact `nsh:dev.eta.client:` storage keys (no onboarding trap)**:
   Always pre-seed localStorage via `addEtaStorageInitScript(context, { ui, theme })` (or `buildEtaStorageInitEntries`) from `scripts/video-helpers.ts`. Never guess or omit the `nsh:dev.eta.client:` prefix — omitting it causes the Native Shell web runtime (`apps/client/nsh.json` -> `id: "dev.eta.client"`) to ignore the keys and trap the recording on the onboarding/welcome screen:
   - `nsh:dev.eta.client:eta.onboarding.steps` = `["appearance","model","agents"]`
   - `nsh:dev.eta.client:eta.appearance.uiVersion` = `"legacy"` (Minimalist) or `"next"` (Colorful)
   - `nsh:dev.eta.client:eta.appearance` = `"light"` | `"dark"` | `"system"` (when forcing a theme)

2. **Zero-empty-screen rule**:
   Always seed realistic data for the exact feature being recorded — use WS RPC (`op: "call"`) for standard entities (projects, agents, conversations, messages, tasks, routines) **and** direct temp-SQLite seeding inside the isolated `SHOT_HOME` when the feature requires persisted records not created by a basic RPC call (e.g. `routine_run` rows, reports, task comments, or stress/long-list data). **Never upload an empty-screen video** unless the PR explicitly tests an empty state.

3. **PR-specific interaction rule**:
   Every video MUST exercise the exact components, viewports (`390x844` phone / `1024x768` tablet / `1280x800` desktop), and motions changed in that PR (for example: opening/closing a `1024x768` tablet drawer, dragging/dismissing a `390x844` phone sheet, opening a context menu, or flipping a specific toggle). **Never reuse a generic route-tour script across different PRs.**

4. **Human-readable overlay & pacing rule**:
   Inject a visible cursor indicator, click ripples, and a bottom step caption bar stating what action is happening and what to watch, using `installVideoOverlay`, `setCaption`, `moveAndClick`, and `pause` from `scripts/video-helpers.ts`. Use deliberate pauses (`500-900ms`, e.g. `postPauseMs: 650`) between steps so a human reviewer immediately understands every clip without guessing where clicks occurred.

5. **Playback compatibility (H.264 `.mp4`)**:
   Raw Playwright `.webm` clips do not play inline in Safari. When `ffmpeg` is available, always transcode to H.264 `.mp4` (`-c:v libx264 -pix_fmt yuv420p -movflags +faststart`, even dimensions) using `transcodeWebmToMp4` before uploading to GitHub PR comments or descriptions so clips play inline across both Chrome and Safari.

6. **Mandatory pre-upload frame inspection gate**:
   Before running `gh pr comment --attach` or `gh pr edit --attach`, extract keyframes (start/mid/end or per-step) with `extractKeyframes(mp4Path, framesDir)` and visually inspect every extracted PNG with `read_file`. Verify:
   - No onboarding/welcome screen or loading spinner stuck on screen.
   - Real seeded data is visible (not an empty state).
   - The cursor, click ripple, and step captions are legible and unobscured.
   - The PR's actual changed component/motion is clearly demonstrated.
     **Never blind-upload an unverified video.**

### Reusable Helper Usage (`scripts/video-helpers.ts`)

```ts
import {
  addEtaStorageInitScript,
  extractKeyframes,
  installVideoOverlay,
  moveAndClick,
  pause,
  setCaption,
  transcodeWebmToMp4,
} from "./.agents/skills/eta-screenshot/scripts/video-helpers.ts";

// 1. Create Playwright context with video recording + exact nsh:dev.eta.client: keys
const context = await browser.newContext({
  viewport: { width: 1024, height: 768 },
  colorScheme: "dark",
  reducedMotion: "no-preference",
  recordVideo: {
    dir: "/tmp/eta-videos/raw",
    size: { width: 1024, height: 768 },
  },
});
await addEtaStorageInitScript(context, { ui: "next", theme: "dark" });

// 2. Navigate, wait for real seeded data, and install the cursor/ripple/caption overlay
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/?conversation=${conversationId}`);
await installVideoOverlay(page, {
  initialCaption: "Tablet (1024x768) — opening sidebar drawer",
});
await pause(page, 700);

// 3. Drive PR-specific interactions with smooth cursor glide + click ripple + pauses
await moveAndClick(page, 'button[aria-label="Open menu"]', {
  caption: "Click menu button — drawer slides open",
  postPauseMs: 800,
});
await setCaption(page, "Verify drawer content & backdrop contrast", 700);

// 4. Close context to flush .webm, transcode to H.264 .mp4, and extract keyframes
const rawWebm = await page.video()!.path();
await context.close();
const { path: finalVideo } = transcodeWebmToMp4(
  rawWebm,
  "/tmp/eta-videos/drawer.mp4",
);
const keyframes = extractKeyframes(finalVideo, "/tmp/eta-videos/frames", {
  count: 4,
});
// Inspect every path in `keyframes` with `read_file` BEFORE `gh pr comment --attach`!
```

## 4. Manual `agent-browser` Fallback (Interactive Flows Only)

When you must interactively drive multi-step dialogs or custom DOM interactions that `capture-ui.ts` does not cover, keep `NSH_HOME` pointed at `~/.nsh` and serve `apps/client/dist/Eta`:

```bash
eval "$(nshvm env)" && nshvm use
export NSH_HOME="${NSH_HOME:-$HOME/.nsh}"
SHOT_HOME="$(mktemp -d /tmp/eta-shot-home.XXXXXX)"
HOME="$SHOT_HOME" NSH_HOME="$NSH_HOME" bun apps/eta/src/main.ts \
  --port 18787 \
  --web-dir apps/client/dist/Eta \
  --no-llm \
  --no-web
```

Wait for `curl -fsS http://127.0.0.1:18787/up`, drive `bunx agent-browser --session eta-shot` against `http://127.0.0.1:18787/`, then always close the session, kill the host PID, and `rm -rf "$SHOT_HOME"`.

### Responsive Breakpoints (`apps/client/App.tsx`)

| Layout  | Breakpoint            | Recommended Viewport     |
| ------- | --------------------- | ------------------------ |
| Desktop | `width >= 1200`       | `1280x800` or `1440x900` |
| Tablet  | `600 <= width < 1200` | `1024x768`               |
| Phone   | `width < 600`         | `390x844`                |

## Checklist Before Sharing

- Isolated `HOME` used with `NSH_HOME` preserved to `$HOME/.nsh`.
- Exact `nsh:dev.eta.client:` storage keys pre-seeded (no onboarding trap).
- Realistic seeded or synthetic data only (no empty screens; no personal chats, API keys, hostnames, or tokens).
- For videos: PR-specific interactions recorded with cursor/ripple/caption overlay (`scripts/video-helpers.ts`), transcoded to H.264 `.mp4`, and keyframes inspected via `read_file` before upload.
- Media saved outside the git worktree, shared via `publish_artifact` or `gh pr edit --attach` / `gh pr comment --attach`, with zero `previews/*` orphan branches.
