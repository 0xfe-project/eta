---
name: eta-screenshot
description: Capture real nsh/eta UI screenshots in a headless browser using the web client, a local eta host, and agent-browser across desktop, tablet, and phone viewports in light and dark themes.
---

# Capturing nsh / eta UI Screenshots

Use this skill whenever you need real screenshots of the `eta` client UI (for PR evidence, visual bug reports, or before/after comparisons) using the `nsh` web target and `agent-browser`.

## Prerequisites

- `bun` (repo package manager) and `nsh` (`0.8.0` pinned; override binary path with `ETA_NSH`).
- `agent-browser` CLI: invoke directly if installed globally (`agent-browser`), or via `bunx agent-browser`. On a fresh machine, run `agent-browser install` (or `bunx agent-browser install`) once to download Chromium.
- Always save screenshots outside the repository (for example `/tmp/eta-shots/`) so image files are never accidentally staged or committed to a code branch.

## 1. Launch the Host and Web Client

Always use an isolated `HOME` (because `apps/eta/src/main.ts` reads and writes `$HOME/.eta`) and non-default ports so you never touch the user's real `~/.eta` data or collide with an already-running host on `8787` / dev server on `3000`.

### Option A: Live dev server (fastest for iterating)

`scripts/dev.ts` starts both the host (`apps/eta/src/main.ts`) and the `nsh` web dev server (`apps/client`, `--target web`):

```bash
SHOT_HOME="$(mktemp -d /tmp/eta-shot-home.XXXXXX)"
HOME="$SHOT_HOME" ETA_PORT=18787 ETA_WEB_PORT=13000 bun run dev
```

Wait until both listeners are ready:

```bash
curl -fsS http://127.0.0.1:18787/up
curl -fsS -o /dev/null http://127.0.0.1:13000/
```

Open this URL in `agent-browser`:

```text
http://127.0.0.1:13000/?host=http%3A%2F%2F127.0.0.1%3A18787
```

### Option B: Built web bundle served by the host (same-origin, reproducible)

Build the `nsh` web bundle once (`apps/client/dist`), then serve it directly from `apps/eta/src/main.ts`:

```bash
bun run --cwd apps/client package:web
SHOT_HOME="$(mktemp -d /tmp/eta-shot-home.XXXXXX)"
HOME="$SHOT_HOME" bun apps/eta/src/main.ts \
  --port 18787 \
  --web-dir apps/client/dist \
  --no-llm \
  --no-web
```

Wait for `curl -fsS http://127.0.0.1:18787/up`, then open:

```text
http://127.0.0.1:18787/
```

Because the web bundle and host share the same origin, the client connects automatically without a `?host=` query parameter. Omit `--no-llm` or `--no-web` only if the scenario under test needs them.

## 2. Capture Screenshots with `agent-browser`

Use a dedicated `--session <name>` so concurrent runs do not share browser state. Substitute `bunx agent-browser` if `agent-browser` is not on `PATH`.

### Responsive Viewports

`apps/client/App.tsx` switches layouts by window width:

| Layout  | Breakpoint            | Recommended viewport (`set viewport <w> <h> [scale]`) |
| ------- | --------------------- | ----------------------------------------------------- |
| Desktop | `width >= 1200`       | `1280 800 2` or `1440 900 2`                          |
| Tablet  | `600 <= width < 1200` | `1024 768 2` (or `< 960` for narrow tablet list)      |
| Phone   | `width < 600`         | `390 844 2` (or `set device "iPhone 12"`)             |

### Light and Dark Themes

The client's default `eta.appearance` preference is `"system"`, which follows `prefers-color-scheme`:

```bash
# Light theme (with reduced motion for stable captures)
agent-browser --session eta-shot set media light reduced-motion

# Dark theme
agent-browser --session eta-shot set media dark reduced-motion
```

You can also pass `--color-scheme dark` on initial launch.

### Waiting for State and Interacting

Avoid blind sleeps when a deterministic condition is available:

```bash
AB="bunx agent-browser --session eta-shot"
mkdir -p /tmp/eta-shots

$AB set viewport 1280 800 2
$AB set media light reduced-motion
$AB open "http://127.0.0.1:18787/"

# Wait for initial render (prefer selector/text/fn over networkidle when
# WebSockets or SSE streams stay open)
$AB wait --fn "document.body.innerText.trim().length > 0"
$AB wait 500

# Inspect interactive elements and navigate to the target state
$AB snapshot -i
# Example interactions using refs from `snapshot -i`:
# $AB click @e3
# $AB fill @e5 "Search query"
# $AB press Enter
# $AB wait --text "Expected text"
# $AB wait "#spinner" --state hidden

# Capture desktop light & dark
$AB screenshot /tmp/eta-shots/01-desktop-light.png
$AB set media dark reduced-motion
$AB wait 250
$AB screenshot /tmp/eta-shots/02-desktop-dark.png

# Capture tablet
$AB set media light reduced-motion
$AB set viewport 1024 768 2
$AB wait 250
$AB screenshot /tmp/eta-shots/03-tablet-light.png

# Capture phone
$AB set viewport 390 844 2
$AB wait 250
$AB screenshot /tmp/eta-shots/04-phone-light.png
```

Useful `screenshot` flags:

- `--full` (`-f`): capture the full scrollable page instead of only the viewport.
- `--annotate`: overlay numbered `[N]` labels matching `@eN` refs from `snapshot -i` (helpful while scripting interactions, not for final PR images).
- `--screenshot-dir <path>`: set a default output directory.

Useful `wait` modes:

- `wait <selector> --state visible|hidden|attached|detached`
- `wait --text "<substring>"`
- `wait --fn "<js expression>"`
- `wait --load load|domcontentloaded|networkidle` (use `networkidle` only on pages without open WebSocket/SSE connections)
- `wait <ms>` (short settle delay after theme/viewport switches)

## 3. Clean Up

Always close the `agent-browser` session, stop the background host/dev processes, and remove temporary home directories when done:

```bash
bunx agent-browser --session eta-shot close
rm -rf "$SHOT_HOME"
```

## Checklist Before Sharing Screenshots

- Isolated `HOME` used (no personal chats, API keys, hostnames, or tokens visible).
- Matched viewport, scale, theme, and interaction state when making before/after comparisons.
- Images saved outside the git worktree (e.g. `/tmp/eta-shots/`), never committed to the PR's code branch.
