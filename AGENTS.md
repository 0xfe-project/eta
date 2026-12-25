<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

## NSH Version (`nshvm`)

Before running ANY `apps/client` or `nsh` command (`typecheck`, `test`, `package:web`, `nsh check`, screenshots, etc.), activate the version pinned in `.nsh_version`:

```bash
eval "$(nshvm env)" && nshvm use
```

If that version is not installed yet, install it first:

```bash
nshvm install "$(cat .nsh_version)" && nshvm use
```

Never skip `typecheck`, `nsh test`, verification, or PR screenshots as a GAP due to a stale or mismatched default `nsh` binary when `nshvm` can switch to or install `.nsh_version`.

## UI Screenshots on Pull Requests

Every PR that modifies visible UI in `apps/client` MUST include real inline screenshots in the PR body (`## Screenshots`), regardless of diff size or verification tier. There is no Tier S exemption for visible UI changes, and publishing a task artifact alone does not replace inline PR body screenshots.

Use the single-command wrapper as the default path:

```bash
bun run ui:snap -- --routes chat,tasks --widths 1280x800,390x844 --themes light,dark --seed rich --html --attach-pr <number>
```

`bun run ui:snap` auto-activates `.nsh_version` via `nshvm`, wires `NSH_HOME`, `sccache`, and Linux `llvm-ar`, skips `package:web` when `apps/client/dist/Eta` is already fresh (`--rebuild` to force, `--no-build` to skip), and merges/uploads inline PNGs via native `gh pr edit --attach` without committing screenshots or creating `previews/*` branches.

## Feature Verification

After modifying any Eta feature, follow [`.agents/skills/eta-verify/SKILL.md`](.agents/skills/eta-verify/SKILL.md): read the matching surface doc under `.agents/skills/eta-verify/references/features/`, verify real user paths and persisted side effects, and sync-update the feature doc if behavior or gotchas changed.

## UI Taste Canvases

Before UI work in `apps/client`, read the matching interactive taste canvas first — its `:root` values, header rules, Avoid list, and the element pieces of the kinds the work needs:

- **Minimalist (Legacy UI — `src/ui/`, `src/components/`, `src/pages/`)**: `taste/eta-minimalist/index.html`
- **Colorful (Next UI — `src/next/`)**: `taste/eta-colorful/index.html`
