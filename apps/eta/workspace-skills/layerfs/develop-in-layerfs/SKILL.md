---
name: develop-in-layerfs
description: Use when working inside an Eta task workspace backed by LayerFS v2 (`layerfs` CLI). Covers `--caller`, build checks, host-mount vs direct Store edits (`layerfs file`), Sandbox builds/tests (`layerfs workspace exec`), write guards, conflict handling, delivery (`branch publish` or git PR), and safety rules.
---

# Develop a project inside LayerFS (Eta task session)

This skill is adapted from
`Ephemeral-AI-Lab/layerfs/skills/develop-in-layerfs/SKILL.md` for isolated Eta
task sessions running on the `layerfs` workspace adapter (LayerFS v2 CLI).

## How Eta sets up your task workspace

Eta has already forked your task Branch (`layerfs branch fork`) and mounted a
writable host workspace
(`layerfs workspace mount <project> <branch> --host --path <cwd> --name <ws>`).
Your session starts inside that host mount (`<cwd>`). Do not delete or unmount
Eta's task workspace mount yourself; Eta cleans it up when the task finishes,
archives, or is deleted (only when there are no uncommitted non-`.eta` changes).

## The caller (required on every call)

Pass `--caller <caller>` on every `layerfs` call except `help` and `--version`.
A call without a caller is refused before it runs. In an Eta task session, use
`--caller eta_task_<number>` (for example `--caller eta_task_1342`), or the
caller Eta specifies in your prompt.

## Build and CLI check

Before starting heavy work, check the installed CLI version and flags:

```bash
layerfs --version --json
```

- `layerfs help <family> <call>` wins over this guide whenever flags differ on
  the installed build.
- On exit 2 (`unknown option`), nothing was called: check
  `layerfs help <family> <call>` and switch to the older accepted flag (for
  example `--expected <head>` when `--unchanged-since` is unavailable). Never
  silently drop a write guard.

## Core concepts

| Word        | Meaning                                                                 |
| ----------- | ----------------------------------------------------------------------- |
| `<project>` | `<store>/<name>` (Store + project name in `~/.layerfs/home`)            |
| `<branch>`  | Your task Branch (lowercase letters, digits, `_`, `.`, `-`; no `/`)     |
| `<ws>`      | Mounted Workspace handle (`host:<name>` or `<sandbox>:<name>`)          |
| `main`      | Read-only published Branch; advances only via `layerfs branch publish`  |
| Commit      | Saved tree snapshot created by every `file` write or `workspace commit` |
| Overlay     | Uncommitted changes in a Workspace mount until committed or unmounted   |

## Dual editing workflow

### 1. Editing inside the mounted host workspace (`<cwd>`)

Ordinary file tools and Git work inside `<cwd>`. Uncommitted edits live only in
the mount overlay until saved:

```bash
layerfs workspace status --caller eta_task_<number> <ws> --json
layerfs workspace commit --caller eta_task_<number> <ws> -m '<why>' || exit
```

### 2. Direct Store edits (`layerfs file`)

Direct `file` calls operate on committed Branch state with no mount required.
Each write creates a Commit immediately:

```bash
layerfs file read --caller eta_task_<number> <project> <branch> /src/app.ts --line 1 --limit 80
layerfs file grep --caller eta_task_<number> <project> <branch> 'pattern' /src --include '*.ts'
layerfs file glob --caller eta_task_<number> <project> <branch> '*.ts' /src
layerfs file list --caller eta_task_<number> <project> <branch> /src
layerfs file edit --caller eta_task_<number> <project> <branch> /src/app.ts \
  --old-string '<old>' --new-string '<new>' -m '<why>' || exit
layerfs file write --caller eta_task_<number> <project> <branch> /src/new.ts \
  --create -m '<why>' <<'EOF' || exit
<content>
EOF
layerfs file apply --caller eta_task_<number> <project> <branch> \
  --patch - --unchanged-since <commit> -m '<why>' <<'EOF' || exit
<unified diff>
EOF
```

- A mount does **not** see direct `file` writes or merges automatically. Run
  `layerfs workspace commit --caller <caller> <ws> -m sync` (never during a
  build) or remount before running commands in a mount that must see them.
- `file read --json` returns paged windows (~46 KB); check `next_line` and
  `commit` (for `--unchanged-since`).

## Builds and tests: host mount vs Sandbox

Host mounts are intended primarily for editing, Git operations, and pull
requests:

- On macOS, host mounts run over loopback NFS (`--writeback` is refused, and
  parallel builds inside a host mount fail).
- On Linux, host mounts use FUSE and are refused as root.
- For heavy or parallel builds/tests, mount your task Branch in a Sandbox:

```bash
layerfs workspace mount --caller eta_task_<number> <project> <branch> \
  --sandbox <sandbox> --name <task-build> || exit
layerfs workspace exec --caller eta_task_<number> <sandbox>:<task-build> \
  '<build and test> > $HOME/task.log 2>&1; rc=$?; tail -40 $HOME/task.log; exit $rc'
rc=$?
layerfs workspace unmount --caller eta_task_<number> <sandbox>:<task-build> --discard
exit $rc
```

- Check `workspace list --caller <caller> --by <caller>` before finishing to
  ensure temporary Sandbox mounts you opened are unmounted.

## Write guards and exit codes

- **Create**: always pass `--create` to `file write` for new files (refuses
  `Conflict` if the path exists).
- **Replace / patch**: always pass `--unchanged-since <commit>` (or
  `--expected <head>` on older builds) to `file write` / `file apply`.
- **Check every write**: end each write with `|| exit` or inspect `$?`. Never
  chain writes with `;`.
- **Exit codes**:
  - `0`: succeeded (`workspace exec` passes through the command's own exit code)
  - `2`: invalid CLI invocation; nothing was executed
  - `3`: **unknown outcome** — inspect `branch get` / `workspace status` before
    retrying
  - `125`: refused or failed (read stderr for details and `fix` hint)
  - `130`: interrupted at checkpoint

## Delivery before `finish_task`

Before calling `finish_task` with `status: "in_review"`:

1. Inspect and commit all overlay edits in your host workspace:

   ```bash
   layerfs workspace status --caller eta_task_<number> <ws> --json
   layerfs workspace commit --caller eta_task_<number> <ws> -m '<summary>' || exit
   ```

2. Verify changed paths relative to `main`:

   ```bash
   layerfs commit diff --caller eta_task_<number> <project> <branch> --from main
   ```

3. Deliver according to the repository setup:
   - **No Git upstream**: merge latest `main` if needed, then publish to `main`
     with a head guard:

     ```bash
     MAIN_HEAD=$(layerfs branch get --caller eta_task_<number> <project> main --json | jq -r .commit)
     test -n "$MAIN_HEAD" || exit 1
     layerfs branch publish --caller eta_task_<number> <project> <branch> --expected "$MAIN_HEAD" || exit
     ```

   - **Git upstream**: commit, push your branch, and open a pull request (do not
     force-push or merge unless requested). Leave `main` to sync from upstream.

## Safety rules

- **Never remove a Store, its database, or its volume.**
- **Never remove a Branch, compact, or upgrade a Store** unless the user
  explicitly asks. Every Branch is a durable record.
- **Never unmount another agent's Workspace or remove a Sandbox you did not
  create.**
- **Never pass `--force`** to `branch publish`, `workspace commit`,
  `workspace mount` in a shared Sandbox, or `sandbox remove`.
- **Never put passwords on a command line.** Use `--password-stdin`.
- **On `Conflict`**, re-read the affected file/Branch state and redo the edit;
  do not overwrite blindly.
- **Branch names** must be 1–63 lowercase characters (`a-z`, `0-9`, `_`, `.`,
  `-`), start and end with a letter or digit, and never equal `main` or Windows
  device names (`con`, `nul`, `aux`, `prn`, `com1`–`com9`, `lpt1`–`lpt9`).
