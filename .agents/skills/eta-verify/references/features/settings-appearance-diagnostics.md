# Settings Appearance & Diagnostics

Appearance preferences (`uiVersion`, theme, fonts, widths), Diagnostics tabs, SQLite backups/restore, Updates, Memory, Notifications, Tasks, Archived.

## Sub-features

- `appearance`: theme, Colorful (`colorful`) and Minimalist (`minimalist`) `uiVersion`, desktop window transparency, `iconVariant`, palette/flavor, `chatWidth`, virtualized `NextFontPicker`, language, picture/process detail, browser/element picker, and the next-line switch (`chat.nextLine`, on when absent).
- `diagnostics`: 6 tabs (Overview, Runs, Logs, Data, Tools, Telemetry), diagnostics bundle export, DB check, manual/daily backups, copyable `eta-host restore`/`reset`.
- `workflow-and-app`: `Updates`, `Memory`, `Notifications`, `Tasks`, and `Archived` restore sections.

## How to get to it (user POV)

Open Settings → Appearance (default), Diagnostics, Updates, Memory, Notifications, Tasks, or Archived, or jump via settings row search.

## How to verify

```sh
bun run --cwd apps/client test test/memory-settings.test.tsx test/next-settings.test.tsx
bun run --cwd apps/client test test/desktop-window.test.tsx
bun run --cwd apps/client test test/next-font-picker.test.tsx
bun run --cwd apps/client test test/diagnostics-settings.test.tsx
bun run --cwd apps/client test test/desktop-settings-page.test.tsx
bun run --cwd apps/client test test/next-colorful-typography.test.tsx
bun run --cwd apps/client test test/host-update.test.tsx
bun run --cwd apps/client test test/next-settings-updates.test.tsx
```

- In Settings → Memory (both skins), select an agent with a v2 file. Check prompt characters and omitted notes against the rendered block, not the raw file. Change the agent budget from `3000` to `6000` without editing the file. Verify `memory.agentHotCap` in SQLite `setting` after restart and the soft cap change from `4000` to `8000`. Reject non-integers and values outside `3000..12000`. Project limits remain `8000/10000`. Older hosts omit the input. Active chats keep their frozen prefix until the next snapshot rebuild.
- Delay the first budget save and submit another edit before it completes. Check that the last value survives reload, including a change back to the original value. With two 500-character pinned lines and three 400-character index lines, verify one pinned and two index omissions separately from the note count.
- Toggle theme, `chatWidth`, `iconVariant`, `eta.messages.pictures` (`Expanded` default vs `Compact`), and `uiVersion` (Colorful ↔ Minimalist), reload, and confirm `Storage` keys and active shell persist.
- Exercise `NextFontPicker` and Minimalist `FontRow` list/manual fallback, confirming each font option and selected trigger previews its resolved `fontFamily`; in Diagnostics → Data, run DB check + manual backup and verify `.sqlite`/`.json`/`.config.json` files under `$HOME/.eta/backups/`.
- Export a diagnostics bundle and verify `config.json` values are scrubbed.
- In Settings → Tasks → Task follow-up, switch from creator review (on by default) to Captain acceptance and back in both shells. Reload and restart the host. Verify `tasks.captainAcceptance` and `tasks.reactToResults` in `setting` are never both true. Both can be off. Older hosts omit the Captain switch.
- In Settings → Tasks → Task follow-up, verify `Cross-group coordination` (`Steward` default / `Captain`) persists as `tasks.crossGroupMode` in `setting` across both shells without affecting open tickets or session tool pins.
- In Settings → Tasks → Automatic wake limit (both Minimalist and Colorful UIs), confirm `Maximum automatic wake-ups` defaults to `10`, rejects values outside `10..100`, persists valid upward edits to `tasks.maxAutoWakeLimit` in SQLite `setting` across reload/restart, and syncs with `captain.settings.maxAutoWakeLimit`.
- In Settings → Updates of a Windows Host started by hand (`blocked: "no-windows-service"`), both shells offer `Run in the background` (`upgrade.runInBackground`). It names running work before it restarts the Host. Press it, wait for the page to reconnect, and confirm `Update to …` is enabled, `~/.eta/background-status.json` says `done`, and `schtasks /Query` lists `io.eta.host-<SID>`. Sign out of Windows and in again and confirm the Host is up. `eta-host uninstall-service` removes the tasks.
- When the switch fails, the page says why, the Host runs as before, and the button is there to try again.
- Captain acceptance covers approval and automatic rework together. Turning it off during inspection must prevent both actions.

## Gotchas

- `eta.appearance.uiVersion` retains `"legacy"` for Minimalist (default) and `"next"` for Colorful on disk. The style selection is independent of viewport. `eta.messages.pictures` defaults to `"expanded"`.
- Check Window transparency in both desktop styles and reload. `eta.appearance.windowTransparency` stores `"true"` or `"false"`. Defaults are on for Windows/macOS and off for Linux, where blur depends on the compositor. Turning it off restores solid fills. On macOS, put a colorful window behind Eta and focus Eta: both sidebars pick up its colors. They turn solid while another app has focus, as system sidebars do. In Settings the section list shows them too, up to the top of the window, and the bar above the section stays solid. A window-only capture (`screencapture -l`, a ScreenCaptureKit window filter) leaves out what is behind, so capture the display.
- Both shells lay out the Settings column from `SETTINGS_GROUPS` in `src/shared/settings-sections.ts`: Back and search at the top, three groups, short counts on the right. In Minimalist a row search result opens its section without scrolling to or highlighting the row; Colorful does both.
- `NextFontPicker` switches to manual input if native or browser Local Font Access enumeration is denied or unsupported.
- `eta-host restore` and `eta-host reset` require the host stopped; diagnostics bundles omit `eta.sqlite` and `config.json` values.
- Next-line prediction is Settings → Appearance in both shells (`settings-next-line` / search `appearance-next-line`). Off stops new requests and clears hints. The value is the host setting `chat.nextLine`, not client `Storage`.
- Colorful `SetSection` / `SetRow` cards omit intra-group `1px` row dividers in favor of proximity spacing (`2px` label-to-description, `14px` row-to-row), apply `-0.02em` tight tracking on `>= 18px` headings (`next-settings-title`, `SetSectionIntro` title), and enforce `tabular-nums` on timestamps, counts, latencies, and version badges.
- The background task runs only while its user is signed in to Windows; `install-service` is what starts a Host at boot. The Task Scheduler's own "End" closes the task's console and leaves the Host running: stop it with `eta-host uninstall-service`.
