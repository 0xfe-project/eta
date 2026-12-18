# Automations & Usage

Scheduled/triggered routines (`AutomationsPage`) and spend/token/quota analytics (`UsagePage`).

## Sub-features

- `automations-roster`: attention cards, active/paused duty roster with health strips, Run/Toggle/Mark-read, and `ReportReaderModal` (brief versions + feedback).
- `automations-week-calendar`: desktop (`width >= NEXT_PHONE_WIDTH`) defaults to a full-page day/week calendar (`CalendarView`) — status rail with counts that double as block filters, month toolbar with today/step buttons and the viewer's local clock, an events band, and an hour grid scrolled to near the current time. Trigger-only routines and schedules firing more than 4 times a day stay in the band; paused routines still occupy their slots in gray. Block press opens `ReportReaderModal` and a selection strip (toggle/run/settings). The phone keeps the roster; 列表 (List) shows the roster on the desktop.
- `rule-and-triggers`: `RuleEditorModal` with cron/timezone schedules and triggers (Composio, webhook, RSS, web-monitor, file-watch, eta-events, watch).
- `script-mode`: Code-First `execution.mode = "script"` running ESM `check(ctx)` / `run(ctx)` inside `@eta/harness` `Realm` (`"eta:routine"` exporting `routine`, `"eta:ai"` exporting `ai`, `"eta:watch"` exporting `github`/`http`/`board`, never `eta`), enforced by a 3-gate Pre-Creation Verification Gate (`routines.verifyScript`: AST/import/budget audit + TLA+/TLC model check + read-only dry-run).
- `webhook-panel`: `NextWebhookPanel` endpoint URL/curl copy, masked secret reveal, custom secret, and rotation.
- `usage-analytics`: `UsagePage` (`USAGE_WINDOWS` range, provider filter pill, cost/tokens toggle, KPI strip, daily trend, leaderboards, `SubscriptionsTray`).

## How to get to it (user POV)

Open Automations (`next-nav-routines`) or Usage (`next-nav-usage`) from the sidebar (under `More` by default) or `Cmd/Ctrl+K`.

## How to verify

```sh
bun run --cwd apps/client test test/next-automations-usage-stack6.test.tsx
bun run --cwd apps/client test test/next-automations-week-calendar.test.tsx
bun run --cwd apps/eta test test/routines.test.ts test/watch-triggers.test.ts test/routine-script-mode.test.ts test/usage.test.ts
```

- Create a scheduled, webhook, or ESM `watch` routine, verify `routine` in `eta.sqlite`, toggle enable/disable, run once, and confirm `routine_run` + reload read-back.
- For `execution.mode = "script"` routines, test `routines.verifyScript` (confirming AST whitelist, TLA+/TLC verification, and dry-run recorder with 0 side effects), create via `routines.create` or `propose_routine`, trigger a run, and verify `routine_run` and expected side effects.
- For webhook triggers, test `routines.webhookInfo`, secret set/rotate, and inbound HTTP trigger execution.
- For `watch` triggers, verify bad syntax / forbidden imports fail pre-save validation, 0-match ticks produce 0 runs, and matched payloads appear in `PromptTriggerBatch`.
- On Usage, switch time windows and provider filters, trigger Refresh, and confirm metrics match `usage` in `eta.sqlite`.
- On the week calendar, confirm a daily routine draws one block per day, a `*/30` cron and a trigger-only routine stay in the events band, a paused routine occupies its slot in gray, and 列表 switches back to the roster. Desktop roster tests must press 列表/List first.

## Gotchas

- SQLite enforces at most one active `routine_run` per routine via unique index; rapid double-Run must not create duplicates.
- `watch` triggers run a read-only dry-run probe on save/enable; zero-match ticks update `lastCheckedAt` and persisted `vars` without creating `routine_run` rows.
- `NextWebhookPanel` resets stale state when switching away from `provider === "webhook"` and guards out-of-order responses.
- Scripted routines (`execution.mode = "script"`) that perform writes, loops, or AI calls require a companion `tlaSpec` or `workflowGraph` verified by Gate 1 (`tlc` or embedded TLA+ checker) before saving/enabling; pure read-only `check(ctx)` scripts skip TLA+.
- `usage.query` and `usage.subscriptions` run `unordered` so slow CLI checks do not block requests; unreported zero tokens render `—`, not `0`.
- The calendar's grid times come from `nextRunAfter` in `@eta/client-contracts` (`routine-clock`, croner) — the same arithmetic the host clock uses; do not reimplement parsing in the client.
- The client runtime accepts fewer `Intl` time zones than the host: a zone the client cannot format still must not crash the calendar. If `nextRunAfter` throws (unknown zone, or a cron the library rejects), the routine is listed in the events band instead of disappearing. A foreign zone the client can schedule but not label draws its grid times with no second clock.
- Sample rows (`demo-cal-*`) exist only while this page's address is `127.0.0.1`, `localhost`, or `[::1]` on port `18790`. They are paint-only: open, pause, run, and edit never call the host. A query string cannot turn them on at any other address, and the Samples button is absent everywhere else, including the desktop app.
