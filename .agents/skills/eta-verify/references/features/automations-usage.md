# Automations & Usage

Scheduled/triggered routines (`AutomationsPage`) and spend/token/quota analytics (`UsagePage`).

## Sub-features

- `automations-roster`: attention cards, active/paused duty roster with health strips, Run/Toggle/Mark-read, and `ReportReaderModal` (brief versions + feedback).
- `rule-and-triggers`: `RuleEditorModal` with cron/timezone schedules and triggers (Composio, webhook, RSS, web-monitor, file-watch, eta-events, watch).
- `webhook-panel`: `NextWebhookPanel` endpoint URL/curl copy, masked secret reveal, custom secret, and rotation.
- `usage-analytics`: `UsagePage` (`USAGE_WINDOWS` range, provider filter pill, cost/tokens toggle, KPI strip, daily trend, leaderboards, `SubscriptionsTray`).

## How to get to it (user POV)

Open Automations (`next-nav-routines`) or Usage (`next-nav-usage`) from the sidebar (under `More` by default) or `Cmd/Ctrl+K`.

## How to verify

```sh
bun run --cwd apps/client test test/next-automations-usage-stack6.test.tsx
bun run --cwd apps/eta test test/routines.test.ts test/watch-triggers.test.ts test/usage.test.ts
```

- Create a scheduled, webhook, or ESM `watch` routine, verify `routine` in `eta.sqlite`, toggle enable/disable, run once, and confirm `routine_run` + reload read-back.
- For webhook triggers, test `routines.webhookInfo`, secret set/rotate, and inbound HTTP trigger execution.
- For `watch` triggers, verify bad syntax / forbidden imports fail pre-save validation, 0-match ticks produce 0 runs, and matched payloads appear in `PromptTriggerBatch`.
- On Usage, switch time windows and provider filters, trigger Refresh, and confirm metrics match `usage` in `eta.sqlite`.

## Gotchas

- SQLite enforces at most one active `routine_run` per routine via unique index; rapid double-Run must not create duplicates.
- `watch` triggers run a read-only dry-run probe on save/enable; zero-match ticks update `lastCheckedAt` and persisted `vars` without creating `routine_run` rows.
- `NextWebhookPanel` resets stale state when switching away from `provider === "webhook"` and guards out-of-order responses.
- `usage.query` and `usage.subscriptions` run `unordered` so slow CLI checks do not block requests; unreported zero tokens render `—`, not `0`.
