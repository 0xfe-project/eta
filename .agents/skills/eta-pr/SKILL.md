---
name: eta-pr
description: Open and update pull requests in 0xfe-project/eta with English titles and descriptions, stacked PR base handling, and inline UI screenshots without merging prematurely.
---

# Opening and Updating Pull Requests in `0xfe-project/eta`

Use this skill whenever opening or updating a pull request in `0xfe-project/eta`.

## Core Rules

1. **Always write PR titles and descriptions in English.**
2. **Always specify `-R 0xfe-project/eta`** on `gh pr` commands. Worktrees often have multiple remotes (forks + `origin`), and `gh` will fail with `No default remote repository has been set` if `-R` is omitted.
3. **Never merge a PR** (`gh pr merge`) unless the user explicitly instructs you to merge it.
4. **Never commit screenshots to the PR's code branch.** Keep the code diff clean and host preview images separately (see below).

## 1. Verify Branch, Base, and Checks

Before pushing:

```bash
git status -s
git log --oneline origin/main..HEAD
bun run check:affected
```

- Confirm the branch has only intended commits and passes `bun run check:affected` (or `bun --bun dprint check` plus the relevant test/lint/typecheck suites).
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

Capture clean screenshots first (see the `eta-screenshot` skill), saved outside the repo (e.g. `/tmp/eta-shots/`). Then attach them so they render inline on GitHub without polluting your PR diff:

### Method A: Dedicated orphan preview branch (CLI-friendly)

This repo uses orphan preview branches (`previews/pr-<number>` or `previews/<slug>`) so screenshots render via `raw.githubusercontent.com` without adding binary files to the PR branch.

Use a temporary git worktree so your code worktree is never disturbed:

```bash
PREVIEW_BRANCH="previews/pr-<number>"
PREVIEW_WT="$(mktemp -d /tmp/eta-preview-wt.XXXXXX)"

git worktree add --detach "$PREVIEW_WT" HEAD
(
  cd "$PREVIEW_WT"
  git checkout --orphan "$PREVIEW_BRANCH"
  git rm -rf --quiet .
  cp /tmp/eta-shots/*.png .
  git add *.png
  git commit --no-verify -m "chore(previews): visual captures for PR #<number>"
  git push -u origin "$PREVIEW_BRANCH"
  git rev-parse HEAD
)
git worktree remove --force "$PREVIEW_WT"
```

(Using `--no-verify` only on the image-only orphan branch is fine because there are no formatted source files.)

Pin the returned commit SHA in Markdown so images remain stable even if the preview branch is updated later:

```markdown
![Desktop light (1280x800)](https://raw.githubusercontent.com/0xfe-project/eta/<sha>/01-desktop-light.png)
![Desktop dark (1280x800)](https://raw.githubusercontent.com/0xfe-project/eta/<sha>/02-desktop-dark.png)
![Phone light (390x844)](https://raw.githubusercontent.com/0xfe-project/eta/<sha>/03-phone-light.png)
```

### Method B: GitHub web UI uploads

If you upload images in the GitHub web editor, GitHub hosts them at `https://github.com/user-attachments/assets/<uuid>` and inserts `![alt](https://github.com/user-attachments/assets/<uuid>)` automatically.

### Screenshot Hygiene

- For visual bug fixes, show **before and after** at matched viewport, scale, theme, and interaction state.
- For new UI, cover desktop + phone (and tablet when layout changes) in both light and dark themes.
- Redact any private data (conversations, API keys, hostnames, tokens).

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
