---
name: eta-fast-ship
description: Tiered verification, model routing, worktree speed hygiene, and low-overhead shipping workflow for 0xfe-project/eta coordinators and task executors.
---

# Eta Fast Ship

Match verification depth, model selection, and visual proof to the actual blast radius of a change so tasks finish cleanly in half the time without context bloat or wasted CI/worktree work.

## 1. Three Verification Tiers

Coordinators should declare the tier explicitly in `draft_task` (and executors should follow it instead of defaulting to maximum-cost verification on every edit).

| Tier       | Scope & Examples                                                                                  | Required Checks                                                                                                                                                                                                 | Visual / Runtime Proof                                                                                                                                                                                                                                                                                                                             | Target Time       |
| ---------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| **Tier S** | <= 3 files; pure UI/copy/token/style tweak, icon, i18n string, or docs/skill edit                 | `bun install --frozen-lockfile --ignore-scripts`, `bun --bun dprint check`, **mandatory `bun run knip` (~3s)**, targeted `typecheck` & `lint`, and `turbo run test:changed` or targeted `nsh test` files (~10s) | Skip Playwright and `package:web` **only** for non-visual changes (docs, skills, pure logic/unit tests). Any visible UI change in `apps/client` MUST attach real inline PR screenshots via `bun run ui:snap -- ... --attach-pr <number>` (a task artifact alone does not replace PR body screenshots); still skip the full 1,781-test client suite | **3-6 min**       |
| **Tier M** | Multi-file UI feature, new component/panel, state refactor confined to client                     | Targeted tests while iterating; run full client suite (`bun run --cwd apps/client test`) **at most once** before push, plus `dprint`, `typecheck`, `lint`, and **mandatory `bun run knip` (~3s)**               | **After** screenshots via `bun run ui:snap -- ... --html --attach-pr <number>` (reuses fresh `apps/client/dist/Eta`; no bespoke Playwright scripts, no before-branch double rebuild unless proving a regression baseline, **no orphan `previews/` git branches**)                                                                                  | **10-15 min**     |
| **Tier L** | Host/runtime, wire/tRPC protocol, SQLite migration, auth/access, upgrade, or cross-package change | Full `bun run check:affected` (or `bun run check`), host + client + affected package tests, and full CI                                                                                                         | Full `eta-verify` workflow: isolated `HOME`, persisted SQLite/files/reload read-back, feature-map doc sync                                                                                                                                                                                                                                         | Full verification |

### Exact Commands by Tier

#### Tier S (3-6 min)

```bash
# 1. Fast worktree dependency install (~5s vs ~2m)
bun install --frozen-lockfile --ignore-scripts

# 2. Activate pinned nsh from .nsh_version (install first if missing: nshvm install "$(cat .nsh_version)")
eval "$(nshvm env)" && nshvm use

# 3. Targeted tests while iterating (e.g. ~10s for specific client test files)
bun run --cwd apps/client test test/<target>.test.tsx

# Or changed tests via Turbo/Vitest for non-client packages
bunx turbo run test:changed

# 4. Formatting, mandatory knip (~3s), and targeted typecheck & lint before push
bun --bun dprint check
bun run knip # Mandatory before pushing any PR (catches unused exports like //#knip in ~3s instead of failing a 20m 3-platform CI run)
bun run --cwd apps/client typecheck && bun run --cwd apps/client lint
# Or for root scripts/skills/docs:
bun run lint:repo

# 5. If the change touches visible UI in apps/client, attach inline PR screenshots:
bun run ui:snap -- \
  --out /tmp/eta-shots/task-<num> \
  --routes chat \
  --widths 1280x800,390x844 \
  --themes light,dark \
  --seed basic \
  --html \
  --attach-pr <pr-number>
```

Do **not** run the full 1,781-test client suite on a Tier S change unless the task explicitly asks for it. Skip `bun run ui:snap` / Playwright **only** for non-visual changes (docs, skills, pure logic/unit tests). Any PR modifying visible UI in `apps/client` must include inline PR body screenshots via `--attach-pr` (publishing a task artifact alone does not replace PR screenshots).

#### Tier M (10-15 min)

```bash
# 1. Activate pinned nsh from .nsh_version before ANY client command (install if missing: nshvm install "$(cat .nsh_version)")
eval "$(nshvm env)" && nshvm use

# 2. Iterate with targeted tests only
bun run --cwd apps/client test test/<target>.test.tsx

# 3. Before push: run full client suite AT MOST ONCE + mandatory static checks
bun run --cwd apps/client typecheck
bun run --cwd apps/client lint
bun run --cwd apps/client test
bun --bun dprint check
bun run knip # Mandatory before pushing any PR (~3s locally vs 20m 3-platform CI failure on unused exports like //#knip)

# 4. Build (incremental), capture After screenshots, and attach inline to the PR in one command
bun run ui:snap -- \
  --out /tmp/eta-shots/task-<num> \
  --routes chat,tasks \
  --widths 1280x800,390x844 \
  --themes light,dark \
  --seed rich \
  --html \
  --attach-pr <pr-number>
```

- `bun run ui:snap` auto-activates `.nsh_version` via `nshvm`, wires `NSH_HOME`, `sccache`, and Linux `llvm-ar`, skips `package:web` when `apps/client/dist/Eta` is fresh (`--rebuild` to force, `--no-build` to skip), and merges/uploads `## Screenshots` via native `gh pr edit --attach` (see `eta-pr`).
- Deliver task/group review images directly via `publish_artifact` on `/tmp/eta-shots/task-<num>` (never copy PNGs into the git worktree). Publishing a task artifact alone does **not** replace inline PR body screenshots.
- **Never** create `previews/*` orphan git branches or temp preview worktrees.
- **Never** write one-off Playwright scripts in `/tmp` or the repo — use `bun run ui:snap` / `capture-ui.ts` (or extend its flags if a preset is missing).

#### Tier L (Full `eta-verify`)

- Activate the pinned `nsh` version before any client command: `eval "$(nshvm env)" && nshvm use` (or `nshvm install "$(cat .nsh_version)" && nshvm use` if missing).
- Follow `.agents/skills/eta-verify/SKILL.md`: match affected areas in `.agents/skills/eta-verify/references/features/`, boot an isolated `HOME` instance, verify SQLite/file/reload persistence, and sync-update the feature reference docs.
- Run `bun run check:affected` (or `bun run check` when shared contracts, root config, or build tooling changed).

## 2. Coordinator `draft_task` Protocol

When drafting a task from a conversation (`draft_task`):

1. **Declare the Tier and exact verification list**:
   State `Tier: S | M | L` at the top of the description and name the exact checks expected (and what to skip, e.g., `Skip full client suite; skip ui:snap (non-visual docs edit)` — never exempt visible UI PRs from `bun run ui:snap -- ... --attach-pr <number>`), so the executor does not over-verify by habit.
2. **Route model by Tier**:
   - Dispatch **Tier S** and **small Tier M** UI/copy/style/localized tasks to lightweight, fast models (for example `hydrogen` or `neon`).
   - Reserve heavy orchestrator/reasoning models for **Tier L** and complex multi-file **Tier M** tasks. Sending small UI edits to heavy models adds 2-3x tool calls and repeated file reads for no quality gain.
3. **Include `merge: auto-on-green` when authorized**:
   - By default, executors open a PR and stop at `in_review` without merging.
   - When the user explicitly authorizes direct shipping in the conversation, include `merge: auto-on-green` in the `draft_task` brief.
   - With `merge: auto-on-green`, the executor opens the PR, checks status, and either enables GitHub auto-merge (`gh pr merge <number> -R 0xfe-project/eta --auto --squash --delete-branch`) or parks via `wait_external` on `github_pr` until checks settle (never block a slot with `gh run watch`, `gh pr checks --watch`, or `sleep` loops).

## 3. Worktree Speed & Context Hygiene

- **Fast dependency installs**: always run `bun install --frozen-lockfile --ignore-scripts` (~5s vs ~2m for full lifecycle hooks). Only run `bun run prepare` if `.git/hooks` / `lefthook` is missing on a fresh clone.
- **Keep warm `nsh` and Rust caches**:
  - **Never** set `NSH_HOME=/tmp/...`. Always preserve `export NSH_HOME="${NSH_HOME:-$HOME/.nsh}"` **before** overriding `HOME="$SHOT_HOME"` for an isolated host.
  - Activate the version pinned in `.nsh_version` via `eval "$(nshvm env)" && nshvm use` (or `nshvm install "$(cat .nsh_version)" && nshvm use` if missing). **Never** skip `typecheck`, `nsh test`, or UI PR screenshots as a GAP due to a stale default `nsh` binary.
  - Pass `RUSTC_WRAPPER="$(command -v sccache || true)"` and Linux `AR_wasm32_unknown_unknown="$AR_BIN"` when building `package:web`.
- **Avoid wasted search errors and repeated file reads**:
  - When `rg` is not installed in the environment, use `git grep -n` (fastest on tracked repo files) or `grep -rnE` directly instead of calling `rg`, hitting `command not found`, and retrying.
  - Read the needed line range in a single `read_file` call instead of making multiple overlapping partial reads of the same file.
- **Keep tool output concise (prevent context bloat)**:
  - Long build/test logs inflate session context (2.9MB+) and slow down every subsequent turn. Redirect noisy command output or inspect concise tails/summaries (`| tail -n 40`) when you only need pass/fail status and error lines.
  - Never dump lockfiles, bundled assets, or raw base64 payloads into stdout.
- **Clean branch & artifact hygiene**:
  - Never commit screenshots, `dist/`, or temp logs.
  - Never create `previews/*` orphan branches.
  - Clean up temporary `/tmp/eta-shots/*` and `/tmp/pr-body*.md` files once `publish_artifact` / `gh pr edit --attach` finishes.
