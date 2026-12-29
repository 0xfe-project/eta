---
name: eta-pr
description: Open and update pull requests in 0xfe-project/eta with English titles and descriptions, stacked PR base handling, inline UI screenshots, post-push CI watching, and basic CI failure fixing without merging prematurely.
---

# Opening and Updating Pull Requests in `0xfe-project/eta`

Use this skill whenever opening or updating a pull request in `0xfe-project/eta`.

## Core Rules

1. **Always write PR titles and descriptions in English.**
2. **Always specify `-R 0xfe-project/eta`** on `gh pr` commands. Worktrees often have multiple remotes (forks + `origin`), and `gh` will fail with `No default remote repository has been set` if `-R` is omitted.
3. **Never merge a PR** (`gh pr merge`) unless the user explicitly instructs you to merge it (or `draft_task` explicitly sets `merge: auto-on-green`).
4. **Never commit screenshots to the PR's code branch and never create `previews/*` (or any other) orphan git branches.** Keep the code diff clean and upload images via `gh pr edit --attach` (for PR descriptions) or `publish_artifact` (for task/group review).
5. **Always watch CI after opening or updating a PR and fix basic CI failures before handing off for review.** Inside Eta (`wait_for` in conversations / `wait_external` in tasks), wait non-blockingly with Eta's wait tool (never hold a slot with `gh pr checks --watch`, `gh run watch`, or `sleep` polling loops). Outside Eta (neither tool available), start CI watching as a background job rather than ignoring CI or blocking foreground work.

## 1. Verify Branch, Base, and Checks

Before pushing:

```bash
eval "$(nshvm env)" && nshvm use # Before any apps/client check, test, or screenshot (if missing: nshvm install "$(cat .nsh_version)")
git status -s
git log --oneline origin/main..HEAD
```

- Run the verification scope matching the task's `eta-fast-ship` tier (`dprint` + targeted checks for Tier S; targeted + single client test pass + `knip` for Tier M; `bun run check:affected` for Tier L / cross-package changes).
- **Never** skip `typecheck`, `nsh test`, or UI PR screenshots as a GAP due to a stale default `nsh` binary when `nshvm` can switch to or install `.nsh_version`.
- Confirm the branch has only intended commits and no temporary files or PNGs.
- Push your branch to `origin`:
  ```bash
  git push -u origin "$(git branch --show-current)"
  ```

### Stacked PRs

If your branch is based on another unmerged PR branch (not `main`):

- Pass `--base <parent-branch>` to `gh pr create` (or update later with `gh pr edit -R 0xfe-project/eta <number> --base <parent-branch>`).
- Put a one-line notice at the top of the PR description:
  ```markdown
  Stacked on #<parent-pr> (`<parent-branch>`). Merge #<parent-pr> first, then retarget this PR to `main`.
  ```

## 2. PR Title and Body Structure

- **Title**: Conventional Commit style in English, e.g.:
  - `feat(client): add, edit and remove MCP servers from the settings page`
  - `fix(client): give an open thought room below its title line`
  - `chore(skills): add project skills for screenshots, commits, and PRs`
- **Body**: Write the body to a temporary file (e.g. `/tmp/pr-body.md`) and pass `--body-file` to avoid shell-quoting issues. Include:
  - `## Summary` / `## What`: concise bullets describing the behavior change and explicit out-of-scope items when relevant.
  - `## Screenshots` (required for **every** PR modifying visible UI in `apps/client`, including Tier S tweaks): setup details (web build + host, viewports, light/dark) and inline Markdown images (`![alt](url)`). Publishing a task artifact alone does not replace inline PR screenshots.
  - `## Verification` / `## Testing`: exact commands run and observed results (counts, checks passed, or anything not run locally and why).
  - Issue/task reference if applicable (`Refs #<number>` or `Closes #<number>`).

## 3. Attaching Real Screenshots for UI Changes

**Every PR modifying visible UI in `apps/client` MUST include inline screenshots in the PR body under `## Screenshots`** — there is no Tier S visual skip, and publishing a task artifact via `publish_artifact` alone does **not** replace PR body screenshots.

**Never create `previews/*` orphan git branches** or temporary preview worktrees — use the two sanctioned delivery channels below:

- **PR description images (default: one-command `bun run ui:snap -- ... --attach-pr <number>`)**: automatically activates `.nsh_version` via `nshvm`, wires `NSH_HOME` / `sccache` / Linux `llvm-ar`, skips `package:web` when `apps/client/dist/Eta` is fresh, merges a `## Screenshots` table without clobbering `## Summary` / `## Verification`, and uploads PNGs inline via native `gh pr edit --attach`.
- **Task & group acceptance**: add `--html` to `ui:snap` and publish the output directory directly with `publish_artifact`.

### Method A: One-command `bun run ui:snap -- ... --attach-pr` (recommended)

```bash
bun run ui:snap -- \
  --out /tmp/eta-shots/pr-<number> \
  --routes chat,tasks \
  --widths 1280x800,390x844 \
  --themes light,dark \
  --seed rich \
  --html \
  --attach-pr <number>
```

Pass `--dry-run` to preview the merged `## Screenshots` table and `gh pr edit` command before mutating the PR, `--rebuild` to force a clean `package:web` build, or `--no-build` to reuse an existing bundle as-is.

### Method B: Direct `gh pr edit --attach` (custom captures & videos)

`gh` natively supports uploading up to 50 images or videos per `--attach` command and hosts them as GitHub attachments (`user-attachments/assets`) without touching git branches:

- If `/tmp/pr-body.md` already contains `![alt](/tmp/eta-shots/01-desktop-dark.png)` (or relative paths from the `--body-file` directory), `gh` automatically rewrites those image references to the uploaded URLs.
- Otherwise, `gh` appends each attachment to the PR body using the alt text after `#`:

```bash
gh pr edit <number> -R 0xfe-project/eta \
  --body-file /tmp/pr-body.md \
  --attach '/tmp/eta-shots/01-desktop-dark.png#Desktop dark (1280x800)' \
  --attach '/tmp/eta-shots/02-desktop-light.png#Desktop light (1280x800)'
```

You can also pass `--attach` directly to `gh pr create` when opening a PR.

### Method C: GitHub web UI uploads

If you upload images in the GitHub web editor, GitHub hosts them at `https://github.com/user-attachments/assets/<uuid>` and inserts `![alt](https://github.com/user-attachments/assets/<uuid>)` automatically.

### Screenshot & Video Hygiene

- Follow `eta-fast-ship`: capture After screenshots with `bun run ui:snap` for **every** PR modifying visible UI (Tier S and Tier M alike; only capture a Before baseline when fixing a visual regression). Publishing a task artifact alone does not replace PR body screenshots.
- Cover desktop + phone (and tablet when layout changes) in both light and dark themes.
- **Video-bearing PRs**: follow the mandatory **Recording Human-Readable UI Videos** section in `.agents/skills/eta-screenshot/SKILL.md` and use `.agents/skills/eta-screenshot/scripts/video-helpers.ts` (exact `nsh:dev.eta.client:` keys, realistic seeded data, PR-specific interactions, cursor/ripple/caption overlay, H.264 `.mp4` transcode, and **mandatory pre-upload keyframe inspection via `read_file`** before running `gh pr comment --attach` / `gh pr edit --attach`).
- Redact any private data (conversations, API keys, hostnames, tokens).
- Never create any `previews/*` orphan branches or commit `.png`/`.mp4`/`.webm` files into the repository.

## 4. Create or Update the PR

Create a new PR:

```bash
gh pr create -R 0xfe-project/eta \
  --base main \
  --head "$(git branch --show-current)" \
  --title "<type>(<scope>): <summary>" \
  --body-file /tmp/pr-body.md
```

Update an existing PR's title, body, or base:

```bash
gh pr edit -R 0xfe-project/eta <number> \
  --title "<type>(<scope>): <summary>" \
  --body-file /tmp/pr-body.md
```

Post a follow-up screenshot comment on an existing PR:

```bash
gh pr comment -R 0xfe-project/eta <number> --body-file /tmp/pr-comment.md
```

Verify the PR state and URL:

```bash
gh pr view -R 0xfe-project/eta <number> --json url,title,baseRefName,headRefName,state
```

## 5. Watch CI and Fix Basic Failures

Do not stop immediately after pushing or creating a PR. Watch CI to completion and fix basic failures before handing the PR off for review.

### Mode A: When Running in Eta (`wait_for` or `wait_external` Available)

Use Eta's `wait_for` (conversations, possibly prefixed as `mcp__eta__wait_for`) or `wait_external` (tasks, possibly prefixed as `mcp__eta__wait_external`) to wait non-blockingly for CI. Do **not** hold an active slot with `gh pr checks --watch`, `gh run watch`, `sleep`, shell polling loops, or runtime-local timers.

Choose the call shape for your session type:

- **Conversation / coordinator sessions** (`wait_for`, `list_watches`, and `cancel_watch` available): pass a top-level `dedupeKey` such as `"pr:<number>"` alongside `summary` and `watch`. Calling `wait_for` again with the same `dedupeKey` after pushing a fix atomically replaces the previous active watch for that PR, and the call returns immediately without blocking the conversation.
- **Task sessions** (`wait_external` and `finish_task` available): pass `{ "summary", "watch" }` only (a task holds a single active watch and does not accept `dedupeKey`). Unless the initial probe already matches a `wake: true` state, end your turn right away without calling `finish_task` so your active slot is released until Eta wakes this same session and workspace.
- **Never place `dedupeKey` inside `watch`** — declarative watches only permit `mode`, `probe`, `initial`, `states`, `handoff`, `timeoutMs`, `onTimeout`, and `maxProbeFailures`.

Use `mode: "declarative"` with `probe: { "adapter": "github_pr", "repo": "0xfe-project/eta", "number": <number> }` for PR CI and mergeability (use `mode: "event"` with `condition: { "kind": "task_status" | "reply" | "subtasks_done" }` when waiting on Eta board or group state around a PR):

```json
{
  "summary": "CI of PR #<number>",
  "dedupeKey": "pr:<number>",
  "watch": {
    "mode": "declarative",
    "probe": {
      "adapter": "github_pr",
      "repo": "0xfe-project/eta",
      "number": 1234
    },
    "initial": "ci",
    "states": {
      "ci": {
        "label": "CI running",
        "intervalMs": 60000,
        "on": [
          {
            "when": { "ne": [{ "path": "data.state" }, "open"] },
            "to": "closed"
          },
          {
            "when": {
              "or": [
                { "eq": [{ "path": "data.mergeable" }, false] },
                { "eq": [{ "path": "data.mergeableState" }, "dirty"] }
              ]
            },
            "to": "conflict"
          },
          {
            "when": { "gt": [{ "path": "data.summary.fail" }, 0] },
            "to": "red"
          },
          {
            "when": {
              "and": [
                { "gt": [{ "path": "data.summary.total" }, 0] },
                { "eq": [{ "path": "data.summary.pending" }, 0] }
              ]
            },
            "to": "green"
          }
        ]
      },
      "closed": { "label": "PR closed or merged", "wake": true },
      "conflict": { "label": "Merge conflict", "wake": true },
      "red": { "label": "CI failed", "wake": true },
      "green": { "label": "CI passed", "wake": true }
    },
    "handoff": "If red or conflict, inspect failed logs, fix basic CI errors, push, and re-watch; once green, confirm the PR is open for review without merging.",
    "timeoutMs": 7200000,
    "onTimeout": "wake"
  }
}
```

_(Omit the top-level `dedupeKey` field in task sessions.)_

### Mode B: When Contributing Outside Eta (No `wait_for` / `wait_external` Tool)

When working in an environment without `wait_for` or `wait_external`, start CI watching as a **background job** right after pushing or opening the PR instead of ignoring CI or blocking foreground work synchronously:

- Launch `gh pr checks <number> -R 0xfe-project/eta --watch --fail-fast` (or `gh run watch <run-id> -R 0xfe-project/eta --exit-status`) via your agent runtime's background command/task runner so foreground work is not blocked.
- Wait for the background job to report back, then diagnose and fix any basic CI failures before leaving the PR for review.

### Diagnosing and Fixing Basic CI Failures

When woken by `wait_for` / `wait_external` or notified by the background watch job that checks failed (or hit a merge conflict), inspect the status and failed logs:

- **Partial failure (`summary.fail > 0` while `summary.pending > 0`)**: decide whether to **handle now** (clear lint/typecheck/unit-test errors or known transient runner cancellations worth rerunning immediately) or **wait for the full run** (to collect failures across remaining platforms and fix them in one push). If you choose to wait for the full run, start the follow-up watch waiting on `eq(data.summary.pending, 0)` — do **not** reuse `gt(data.summary.fail, 0)` alone or the new watch will wake immediately.

```bash
gh pr checks <number> -R 0xfe-project/eta
gh run list -R 0xfe-project/eta --branch "$(git branch --show-current)" --limit 5
gh run view <run-id> -R 0xfe-project/eta --log-failed
```

Fix basic CI errors locally before pushing:

- **Formatting (`dprint`)**: run `bun run format && bun --bun dprint check`.
- **Unused exports, files, or dependencies (`knip`)**: run `bun run knip` and remove or wire up reported items.
- **Lint & typecheck**: run `bun run lint:repo`, `bun run typecheck:scripts`, or the affected package's `typecheck` and `lint` scripts (run `eval "$(nshvm env)" && nshvm use` first for `apps/client`).
- **Test regressions**: run the failing Vitest or `nsh test` file locally, fix the regression, and re-verify.
- **Rebase / merge drift (`conflict` / `dirty`)**: run `git fetch origin main && git rebase origin/main` (or the parent branch for stacked PRs), resolve conflicts, re-run affected checks, and push with `git push --force-with-lease`.

Commit cleanly (following `eta-commit`; never use `--no-verify`), push, and re-watch (`wait_for` / `wait_external` inside Eta, or a fresh background `gh pr checks --watch` job outside Eta) until CI is green.

Once checks pass, leave the PR open for review. Per Core Rule #3, never run `gh pr merge` unless the user explicitly instructed you to merge it (or `merge: auto-on-green` was explicitly authorized).
