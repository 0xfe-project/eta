---
name: eta-screenshot
description: Capture real nsh/eta UI screenshots in one command using scripts/capture-ui.ts (or agent-browser fallback) against an isolated host and built web bundle, with HTML artifact generation and gh --attach PR delivery.
---

# Capturing nsh / eta UI Screenshots

Use this skill whenever you need real screenshots of the `eta` client UI (for task/group review artifacts or PR descriptions). Always prefer the reusable [`scripts/capture-ui.ts`](scripts/capture-ui.ts) CLI over writing ad-hoc Playwright scripts.

## Prerequisites & Warm Build Caches

- `bun` (repo package manager) and pinned `nsh` from `.nsh_version` via `nshvm` (install first with `nshvm install "$(cat .nsh_version)"` if missing; override binary with `ETA_NSH`). **Never** skip `package:web` or UI PR screenshots as a GAP due to a stale default `nsh` binary.
- **Always preserve warm caches** (`NSH_HOME` and `sccache`) before running `package:web` or isolating `HOME`:
  - **Never** set `NSH_HOME=/tmp/...` — doing so forces cold Rust/Cargo/nshm rebuilds (2+ minutes).
  - Preserve `export NSH_HOME="${NSH_HOME:-$HOME/.nsh}"` before overriding `HOME`.
  - Enable `RUSTC_WRAPPER="$(command -v sccache || true)"` when `sccache` is installed.
- On Linux, `package:web` compiles `wasm32-unknown-unknown` and needs `llvm-ar` (often version-suffixed):

```bash
eval "$(nshvm env)" && nshvm use
export NSH_HOME="${NSH_HOME:-$HOME/.nsh}"
AR_BIN="$(command -v llvm-ar || { ls /usr/bin/llvm-ar-[0-9]* /usr/lib/llvm-*/bin/llvm-ar 2>/dev/null || true; } | sort -V | tail -n1)"
RUSTC_WRAPPER="$(command -v sccache || true)" AR_wasm32_unknown_unknown="$AR_BIN" \
  bun run --cwd apps/client package:web
```

- Output is written to `apps/client/dist/Eta` (`index.html` and `assets/`), **not** `apps/client/dist`.
- Always save screenshots outside the repository (e.g. `/tmp/eta-shots/...`) so images are never staged or committed to a code branch.

## 1. One-Command Capture (`scripts/capture-ui.ts`)

[`scripts/capture-ui.ts`](scripts/capture-ui.ts) boots an isolated `HOME` host (`--no-llm --no-web` with preserved `NSH_HOME`), seeds sample agents/project/group/messages/tasks/routines over WS RPC (`op: "call"`), skips onboarding, captures screenshots in ~15-20s via Playwright Chromium, optionally builds a self-contained `index.html` gallery (`--html`) ready for `publish_artifact`, and cleans up all processes and temp directories on exit.

### Quickstart

```bash
bun .agents/skills/eta-screenshot/scripts/capture-ui.ts \
  --out /tmp/eta-shots/my-feature \
  --routes chat,tasks \
  --widths 1280x800,390x844 \
  --themes light,dark \
  --seed rich \
  --html
```

If `playwright-core` is not resolvable from the repo root or local cache, run with `bunx`:

```bash
bunx -p playwright-core bun .agents/skills/eta-screenshot/scripts/capture-ui.ts \
  --out /tmp/eta-shots/my-feature \
  --routes chat,tasks \
  --widths 1280x800,390x844 \
  --themes light,dark \
  --seed rich \
  --html
```

### CLI Options

| Flag                  | Default                       | Description                                                                                                                     |
| --------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `--web-dir <dir>`     | `apps/client/dist/Eta`        | Built web bundle directory containing `index.html`.                                                                             |
| `--out <dir>`         | `/tmp/eta-shots/capture-<ts>` | Output folder for PNGs, `manifest.json`, and optional `index.html`.                                                             |
| `--routes <csv>`      | `chat`                        | Routes (`chat`, `tasks`, `routines`, `plugins`, `market`, `usage`, `settings`, `captain`, `pending`, `more`, or `/path?query`). |
| `--widths <csv>`      | `1280x800`                    | Viewports: `desktop` (`1280x800`), `wide` (`1440x900`), `tablet` (`1024x768`), `phone` (`390x844`), `WxH`, or bare width.       |
| `--themes <csv>`      | `light,dark`                  | Color schemes (`light`, `dark`, or `light,dark`).                                                                               |
| `--shots <csv>`       | —                             | Explicit shot list overriding `--routes`: `name:route[@WxH][@light\|dark][@legacy\|next]`.                                      |
| `--ui <legacy\|next>` | `legacy`                      | Default client UI version (`legacy` Minimalist or `next` Colorful).                                                             |
| `--scale <number>`    | `2`                           | Device pixel scale factor.                                                                                                      |
| `--seed <preset>`     | `basic`                       | WS RPC seed preset: `none`, `basic` (project + 2 agents + group + messages), or `rich` (+ tasks + routine).                     |
| `--html`              | `false`                       | Generate a sandbox-safe single-page `<out>/index.html` gallery for `publish_artifact`.                                          |
| `--title <text>`      | `"Eta UI Captures"`           | Title rendered in `<out>/index.html`.                                                                                           |
| `--full-page`         | `false`                       | Capture the full scrollable page instead of only the viewport.                                                                  |
| `--wait-ms <ms>`      | `400`                         | Settle delay after render & font readiness checks.                                                                              |
| `--port <number>`     | `0`                           | Host port (`0` picks an ephemeral free port to avoid collisions).                                                               |
| `--timeout-ms <ms>`   | `30000`                       | Host startup and page readiness timeout.                                                                                        |
| `--keep-home`         | `false`                       | Keep the temporary isolated `SHOT_HOME` directory for debugging.                                                                |

### Custom `--shots` Examples

```bash
# Capture specific route/viewport/theme/UI combinations in one run
bun .agents/skills/eta-screenshot/scripts/capture-ui.ts \
  --out /tmp/eta-shots/settings-audit \
  --seed basic \
  --html \
  --shots "chat-light:/chat@desktop@light@next,settings-dark:/settings@desktop@dark@next,tasks-phone:tasks@phone@light"
```

### Playwright / Chromium Discovery Order

`capture-ui.ts` checks `PLAYWRIGHT_MODULE`, standard `playwright-core`/`playwright` resolution, and local `~/.bun/install/cache` / `~/.npm/_npx` / `/tmp/bunx-*` caches automatically. For Chromium, it honors `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` and falls back to the newest installed browser under `~/.cache/ms-playwright` or system Chrome/Chromium if a cached `playwright-core` version points at a different revision.

## 2. Delivering Screenshots (No Orphan Preview Branches)

**Never commit PNG files to git and never create `previews/*` orphan branches.** Always use the two supported delivery channels:

1. **Task & group review (`publish_artifact`)**:
   Run `capture-ui.ts` with `--html` and pass `--out` directly to `publish_artifact` (`path: "/tmp/eta-shots/my-feature"`). The generated `index.html` uses relative image paths and zero forbidden APIs (`localStorage`, cookies, IndexedDB).
2. **Pull request descriptions (`gh pr edit --attach`)**:
   Attach PNGs directly to the PR using `gh pr edit` (up to 50 files per call; `gh` uploads them and rewrites matching Markdown references in `--body-file` or appends them with `#<alt text>`):

   ```bash
   gh pr edit <number> -R 0xfe-project/eta \
     --body-file /tmp/pr-body.md \
     --attach '/tmp/eta-shots/my-feature/01-chat-1280x800-light.png#Desktop light (1280x800)' \
     --attach '/tmp/eta-shots/my-feature/02-chat-1280x800-dark.png#Desktop dark (1280x800)'
   ```

Clean up `/tmp/eta-shots/my-feature` once `publish_artifact` and `gh pr edit --attach` complete.

## 3. Manual `agent-browser` Fallback (Interactive Flows Only)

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
- Seeded or synthetic data only (no personal chats, API keys, hostnames, or tokens).
- Images saved outside the git worktree, shared via `publish_artifact` or `gh pr edit --attach`, with zero `previews/*` orphan branches.
