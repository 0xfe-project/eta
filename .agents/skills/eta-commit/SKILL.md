---
name: eta-commit
description: Commit changes in the eta repository cleanly while passing lefthook and dprint git hooks, following repo commit conventions and running targeted checks.
---

# Committing Safely in the eta Repository

Use this skill whenever preparing, formatting, verifying, and committing changes in `0xfe-project/eta`.

## How Git Hooks Work Here

- `lefthook.yml` configures a single `pre-commit` job (`format`):
  ```yaml
  run: bunx --bun dprint fmt --allow-no-files {staged_files}
  stage_fixed: true
  ```
- `lefthook.yml` sets `assert_lefthook_installed: true` and `rc: ./scripts/lefthook-rc.sh`.
- `scripts/lefthook-rc.sh` resolves `LEFTHOOK_BIN` from the **current worktree's** `node_modules/lefthook/bin/index.js` (or the platform-specific Windows binary under `node_modules/`) so shared `.git/hooks` never invoke another worktree's binary.
- `dprint.json` formats JS/TS (Biome plugin), JSON, Markdown, TOML, Dockerfile, and YAML. Generated/lock/vendor paths (such as `AGENTS.md`, `bun.lock`, `**/dist`, `**/.turbo`) are excluded.
- **Never bypass hooks** with `git commit --no-verify` (`-n`) or `LEFTHOOK=0` unless the user explicitly asks for it.

## Commit Message Conventions

Use Conventional Commits in English:

```text
<type>(<scope>): <concise imperative summary>
```

- Common types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`.
- Common scopes: `client`, `tasks`, `harness`, `daemon`, `runtimes`, `search`, `channels`, `skills`. Omit the scope when a change spans the whole repo.
- Keep the subject concise, lowercase after the colon, and without a trailing period.
- Reference related issues or tasks when helpful (e.g. `Refs #123` in the body or `(#123)` in the subject).

## Pre-Commit Workflow

1. **Inspect what will be committed**:

   ```bash
   git status -s
   git diff --stat
   ```

   Make sure no temporary files, screenshots, or unrelated changes are staged.

2. **Format and run targeted checks before committing**:

   ```bash
   # Format all supported files with dprint
   bun run format

   # Check formatting without modifying files
   bun --bun dprint check

   # Fast affected-only check (dprint + affected build, typecheck, lint, test, knip)
   bun run check:affected
   ```

   For rapid iteration on specific areas:
   - Root/config lint: `bun run lint:repo`
   - Scripts typecheck & tests: `bun run typecheck:scripts && bun run test:scripts`
   - Client checks: `bun run --cwd apps/client typecheck && bun run --cwd apps/client lint && bun run --cwd apps/client test`
   - Full repo check: `bun run check`

3. **Stage and commit**:

   ```bash
   git add <files>
   git diff --cached --stat
   git commit -m "<type>(<scope>): <summary>"
   ```

## Common Hook Pitfalls and Fixes

| Symptom                                                                | Cause                                                                                 | Fix                                                                                                        |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `AXP: lefthook is missing in this worktree; commit checks cannot run.` | `node_modules` is missing in this git worktree so `scripts/lefthook-rc.sh` failed.    | Run `bun install` at the worktree root (runs `prepare` -> `lefthook install`), then retry `git commit`.    |
| `error: Cannot run ".../dprint.json"`                                  | `node_modules/.bin/dprint` is missing so `bun --bun dprint` resolves `./dprint.json`. | Run `bun install` at the worktree root first.                                                              |
| `dprint fmt` fails during pre-commit                                   | Syntax error in a staged TS/JSON/YAML/TOML/MD file.                                   | Run `bun --bun dprint check` to see the exact file and line, fix the syntax error, re-stage, and commit.   |
| Partial staging (`git add -p`) stages unintended hunks                 | `stage_fixed: true` re-stages the entire file if `dprint fmt` rewrites it.            | Run `bun --bun dprint fmt <file>` before using `git add -p`, so the pre-commit hook makes no edits.        |
| Markdown files fail `dprint check` in CI                               | `dprint-plugin-markdown` enforces 80-col wrapping, tables, and list spacing.          | Always run `bun run format` or `bun --bun dprint fmt <file.md>` on edited Markdown (including `SKILL.md`). |
| Uncommitted `AGENTS.md` change appears                                 | `turbo` maintains its managed rule block in `AGENTS.md`.                              | Do not revert or strip the managed block; keep `AGENTS.md` untouched unless intentionally updating it.     |
