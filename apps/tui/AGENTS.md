# Terminal interface (apps/tui)

The `eta` command: a host client drawn on the terminal's alternate screen with pi-tui. Its parts, connection, settings files, screens and extension interface are in [`docs/architecture/tui.md`](../../docs/architecture/tui.md); the commands are in [`docs/tui/commands.md`](../../docs/tui/commands.md).

Guideline: **do not copy the desktop app**. Show one thing at a time; bring up anything else on demand and put it away when done. Completeness is the desktop app's job. Be no more intrusive than the desktop app: no automatic layers, and no bell or terminal notification unless the user turns `notify` on.

## Conventions

- Data goes only over the wire, like the web UI: the one WebSocket in `src/connection/wire.ts`, subscribing to targets and calling `target.action`. Types come from `@eta/client-contracts`. **Before starting, read `docs/architecture/`**, and do not invent ops. When the host lacks an interface, change the host instead of working around it in the TUI.
- Do not touch `~/.eta`. Finding a host, starting and stopping processes and writing settings all live in `src/connection/`, which hands over only structured results and produces no text for people; the UI only reads the controller's state and calls its actions.
- Add a feature by adding files only: a module under `src/ext/` default-exports an `Extension`, and `scripts/gen-extensions.ts` generates the registry, with no changes to existing files.
- Command and argument names are English only, with no aliases. After adding or changing a command, run `bun run --cwd apps/tui docs` to regenerate the command docs, or the tests fail.
- UI text uses `defineMessages({ en, zh })`, with the English and Chinese keys in one-to-one correspondence and the same placeholders; the `catalog-parity` test guards this. Product names, command names and code stay as they are.
- Screens are pi-tui components: a `View` opened by `ctx.openLayer` or a tab's `create`, built from `src/ui/components/` and `src/ext/kit/` (see "Extensions" in the architecture doc). A view registers what it must release with `own` or `watch`, and keys are matched with pi-tui's `matchesKey` or `matchesAction` (`src/ui/keys.ts`), so keybindings can be changed in the settings.
- Wrap async actions started from layer callbacks, key handlers and screens in `ctx.reportFailure(promise)`, so a failure is reported in the status area instead of an unhandled rejection crashing the program.
- Colours come only from the theme (`ctx.styles`); no hard-coded colour codes.
- Text from the host or from `eta-host` is cleaned in `src/connection/clean.ts` as it comes in; nothing further in cleans it again. Terminal widths of drawn lines are measured, cut and wrapped with pi-tui's functions.

## Tests

- Test the connection layer and commands against a **real host**: `test/support/host.ts` starts an in-process host on a free port in a temporary directory. Core paths are not tested against stand-ins.
- Test the UI on screen text, host calls and terminal bytes: a single view with `viewScreen` (`test/ui-support/view.ts`), the whole interface with `renderApp` (`test/ui-support/app.ts`), which runs the real screen on a stand-in terminal; helpers are in `test/ui-support/`.
- Always use temporary directories (`test/support/temp.ts`) and never touch the real `~/.eta`; tests make no requests to the outside network, and anything needing a model or a sign-in endpoint points at a local address.

## Commands

```sh
bun run --cwd apps/tui dev             # run from source
bun run --cwd apps/tui test
bun run --cwd apps/tui typecheck
bun run --cwd apps/tui docs            # regenerate docs/tui/commands*.md
bun run --cwd apps/tui build:binaries  # cross-compile into apps/tui/out/, each also as <file>.gz
```
