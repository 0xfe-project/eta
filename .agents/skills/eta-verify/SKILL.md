---
name: eta-verify
description: Verify Eta UI, wire/tRPC, and host behavior against real persisted state and user paths using the feature map under references/features/.
---

# Verify Eta

Verify changes in `0xfe-project/eta` against real user paths, backend persistence, and reload/restart read-back. Never rely on "look, it opens" screenshots or UI-text-only checks.

## Workflow

1. After changing any Eta feature, match the change to one or more areas in [`references/features/README.md`](references/features/README.md). If the change spans surfaces, shortcuts, or host/client boundaries, also include [`multi-surface-journeys.md`](references/features/multi-surface-journeys.md).
2. Read the matching `references/features/<area>.md` before designing checks.
3. Run its verification checks against a fresh, isolated instance (`HOME="$VERIFY_HOME"`).
4. Sync-update `references/features/<area>.md` (and `README.md` if adding or splitting an area) in the same PR whenever behavior, entry points, selectors, or gotchas changed.
5. Report evidence to the user: exact paths exercised, observed side effects (DB/files/reload), and any unreachable path with its concrete blocker.

## Launch an isolated instance

Always activate the pinned `nsh` version from `.nsh_version` first before any `apps/client` command (`dev`, `package:web`, `typecheck`, `nsh test`, or screenshots):

```bash
eval "$(nshvm env)" && nshvm use
# If missing: nshvm install "$(cat .nsh_version)" && nshvm use
```

**Never** skip `typecheck`, `nsh test`, or UI verification/screenshots as a GAP due to a stale default `nsh` binary when `nshvm` can switch to or install `.nsh_version`.

Always use a temporary `HOME` and non-default ports so verification never reads or mutates `~/.eta` or collides with a running host on `8787` / dev server on `3000`.

### Option A: Live dev server (fast iteration)

```bash
VERIFY_HOME="$(mktemp -d /tmp/eta-verify-home.XXXXXX)"
HOME="$VERIFY_HOME" ETA_PORT=18787 ETA_WEB_PORT=13000 bun run dev
curl -fsS http://127.0.0.1:18787/up
curl -fsS -o /dev/null http://127.0.0.1:13000/
# Open http://127.0.0.1:13000/?host=http%3A%2F%2F127.0.0.1%3A18787
```

### Option B: Built web bundle served same-origin (reproducible)

`bun run --cwd apps/client package:web` writes `index.html` under `apps/client/dist/Eta` (not `apps/client/dist`). Omit `--no-llm` or `--no-web` when verifying model gateways or web search.

```bash
eval "$(nshvm env)" && nshvm use
export NSH_HOME="${NSH_HOME:-$HOME/.nsh}"
bun run --cwd apps/client package:web
VERIFY_HOME="$(mktemp -d /tmp/eta-verify-home.XXXXXX)"
HOME="$VERIFY_HOME" bun apps/eta/src/main.ts \
  --port 18787 \
  --web-dir apps/client/dist/Eta \
  --no-llm --no-web
curl -fsS http://127.0.0.1:18787/up
# Open http://127.0.0.1:18787/
```

## Driving and automated checks

- **Web UI**: drive with `agent-browser --session eta-verify` (or `bunx agent-browser`) using `snapshot -i`, `click`, `fill`, `press`, `wait --text`, `wait --fn`, and `reload`. See `.agents/skills/eta-screenshot/SKILL.md` for viewport (`1280 800`, `1024 768`, `390 844`), light/dark media, and screenshot hygiene.
- **Client headless `nsh test`**: after `eval "$(nshvm env)" && nshvm use`, run `bun run --cwd apps/client test test/<file>.test.tsx` (or `bun run --cwd apps/client test`).
- **Host Vitest suite**: `bun run --cwd apps/eta test test/<file>.test.ts` (or `bun run --cwd apps/eta test`).
- **Repo checks**: `bun run check:affected` and `bun --bun dprint check`.

## Proof bar

Do not submit "look, it opens" captures or surface-level DOM text checks. A proof must exercise the production user path and show an observable side effect a skeptical reviewer accepts.

- Confirm build and host freshness first via `GET /up` and `GET /version`. Testing against a stale bundle or old host process is invalid.
- Exercise every reachable entry point, mode, and success, cancel, error, empty, and persistence path the change can affect.
- For broad regression sweeps, walk `references/features/README.md` top to bottom and finish with `multi-surface-journeys.md`.
- Verify persisted side effects and reload/restart read-back, not just pixels:
  - **SQLite** in `$VERIFY_HOME/.eta/eta.sqlite` (inspect read-only via `bun -e 'import { Database } from "bun:sqlite"; const db = new Database(process.env.VERIFY_HOME + "/.eta/eta.sqlite", { readonly: true }); ...'`), plus `logs.sqlite` and `search.sqlite`.
  - **Host files**: `$VERIFY_HOME/.eta/config.json`, `$VERIFY_HOME/.eta/mcp.json` (or `<project>/.mcp.json`), `$VERIFY_HOME/.eta/sessions/<sessionId>/{meta.json,journal.jsonl}`, `$VERIFY_HOME/.eta/attachments/`, `$VERIFY_HOME/.eta/artifacts/`, `$VERIFY_HOME/.eta/worktrees/`, `$VERIFY_HOME/.eta/backups/`.
  - **Client `Storage`** (`localStorage` on web): `eta.appearance*`, `eta.next.*`, `eta.sidebar.width`, `eta.next.panel.width`, `eta.panel.open`, `eta.hosts.v1`, `eta.composer.v2.*`.
  - **Round trips**: run `agent-browser reload` after UI mutations, and restart the host when testing host-side persistence or crash recovery.
- Use `eval` only to inspect state after the user path ran — never invoke internal wire, tRPC, or store handlers as primary proof.
- Mocks count only behind the same production boundary an unavailable external dependency would use; they never count when skipping client UI, wire/tRPC, or persistence under test.
- When a path is unreachable (native OS file drop, macOS/desktop native menus, live paid LLM APIs, OAuth callbacks, Tailscale, or physical daemon machines), name the exact blocker and cover the closest real path that remains.

## Driving and cleanup conventions

- Prefer `testID`, ARIA roles/labels, and registered keyboard shortcuts over fragile layout coordinates.
- `eta.appearance.uiVersion` defaults to `"legacy"` (Minimalist). Switch to Colorful (`"next"`) in Settings → Appearance when verifying Next UI surfaces (desktop/tablet `width >= 600` on non-mobile OS).
- Streaming, runs, and terminal PTYs are asynchronous: wait on observable end states (`wait --text`, `wait --fn`), never fixed sleeps.
- Always clean up after verification: close `agent-browser` sessions, terminate host/dev PIDs, and `rm -rf "$VERIFY_HOME"` (never commit temp artifacts or screenshots).

## Feature map

The behavior inventory lives in [`references/features/README.md`](references/features/README.md). Each feature file uses the same four H2 headings: `Sub-features`, `How to get to it (user POV)`, `How to verify`, and `Gotchas`.
