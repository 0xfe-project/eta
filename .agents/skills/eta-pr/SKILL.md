---
name: eta-pr
description: Open and update pull requests in 0xfe-project/eta with English titles and descriptions, stacked PR base handling, and inline UI screenshots without merging prematurely.
---

# Opening and Updating Pull Requests in `0xfe-project/eta`

Use this skill whenever opening or updating a pull request in `0xfe-project/eta`.

## Core Rules

1. **Always write PR titles and descriptions in English.**
2. **Always specify `-R 0xfe-project/eta`** on `gh pr` commands. Worktrees often have multiple remotes (forks + `origin`), and `gh` will fail with `No default remote repository has been set` if `-R` is omitted.
3. **Never merge a PR** (`gh pr merge`) unless the user explicitly instructs you to merge it (or `draft_task` explicitly sets `merge: auto-on-green`).
4. **Never commit screenshots to the PR's code branch and never create `previews/*` (or any other) orphan git branches.** Keep the code diff clean and upload images via `gh pr edit --attach` (for PR descriptions) or `publish_artifact` (for task/group review).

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
  - `## Screenshots` (required for UI changes): setup details (web build + host, viewports, light/dark) and inline Markdown images (`![alt](url)`).
  - `## Verification` / `## Testing`: exact commands run and observed results (counts, checks passed, or anything not run locally and why).
  - Issue/task reference if applicable (`Refs #<number>` or `Closes #<number>`).

## 3. Attaching Real Screenshots for UI Changes

Capture clean screenshots first using `.agents/skills/eta-screenshot/scripts/capture-ui.ts` (saved outside the repo, e.g. `/tmp/eta-shots/`). **Never create `previews/*` orphan git branches** or temporary preview worktrees — use the two sanctioned delivery channels below:

- **Task & group acceptance**: pass `--html` to `capture-ui.ts` and publish the output directory directly with `publish_artifact`.
- **PR description images**: upload directly with `gh pr edit --attach` (or `gh pr create --attach`).

### Method A: Native `gh pr edit --attach` (CLI-friendly, recommended)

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

### Method B: GitHub web UI uploads

If you upload images in the GitHub web editor, GitHub hosts them at `https://github.com/user-attachments/assets/<uuid>` and inserts `![alt](https://github.com/user-attachments/assets/<uuid>)` automatically.

### Screenshot & Video Hygiene

- Follow `eta-fast-ship`: capture After screenshots with `capture-ui.ts` for Tier M UI changes (only capture a Before baseline when fixing a visual regression).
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
