---
name: develop-in-layerfs
description: Use inside Eta's mounted LayerFS task branch to reuse saved dependencies, verify the saved tree and deliver the result.
---

# Work in the task mount

Use the task's `export` line in each shell. `LAYERFS_CALLER` supplies the caller
for every CLI call. Edit in the given working directory. Eta owns `$ws`, which
already includes `host:`. Never import, fork, remount, discard or unmount it.

1. Read the mounted project's `AGENTS.md` or `CLAUDE.md`, especially `## LayerFS`.
   Follow its tooling, dependency, build output and Sandbox rules. Reuse committed
   dependencies such as `node_modules`. Reinstall only when the project requires
   it, for example after a lockfile change, in the specified environment.
2. Run `layerfs workspace status "$ws"` before editing and again before saving.
   A commit includes the entire mount, even ignored files. Keep scratch output
   outside it. Stop if unrelated edits would be included.
3. Save and review the task branch. Check each result. On conflict, inspect the
   current state and reconcile without forcing.

   ```sh
   layerfs workspace commit "$ws" -m 'Describe the change' || exit
   layerfs workspace status "$ws" || exit
   layerfs commit diff "$project" "$branch" --with patch
   ```

4. Test the saved commit. If the project uses a Sandbox, set `box` to its
   recorded name and `check` to the test command. Run this block in one shell
   only when all writes are disposable build or test output such as `dist/` or
   `coverage/`. Discard only the temporary mount you just created. If unsure,
   keep it and report its handle.

   ```sh
   layerfs workspace mount "$project" "$branch" --sandbox "$box" --name "$branch" || exit
   test_error=
   layerfs workspace exec "$box:$branch" "$check" || test_error=$?
   layerfs workspace unmount "$box:$branch" --discard || exit "${test_error:-$?}"
   exit "${test_error:-0}"
   ```

   For host checks, run them in a fresh export. Repeat after fixes.

   ```sh
   out=$(mktemp -d) || exit
   layerfs project export "$project" "$out" --branch "$branch" || exit
   cd "$out" || exit
   ```

5. Follow the task and project delivery rules. Report the project, branch,
   commit and checks with the authorized PR or a reviewed patch artifact.
   Publish to `main` only with explicit permission.
