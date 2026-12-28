# Automations & Usage

Scheduled/triggered routines (`AutomationsPage`) and spend/token/quota analytics (`UsagePage`).

## Sub-features

- `automations-roster`: Rules | Runs tabs, attention cards, active/paused rows, Run/Stop (`routines.cancelRun`), Toggle/Mark-read, and Empty State `<StarterRecipes />` 2-col grid (1-col on Phone) + compact `"Start from recipe"` strip in `+ New`.
- `minimalist-legacy-parity`: Legacy UI (`apps/client/src/pages/routines/{routines,routine-detail,pipeline-spine,starter-recipes,list-row,editor,mono-kubai-icon}.tsx`) shares `shared/routines/{spine,recipes,automations}.ts` with strict Minimalist styling (`0px` sharp corners except `8px` status dots, `1px` borders, zero shadows, weights `400`/`600`, monochrome `kubai-icons`), unified `40px` header, `204px` Left Run Rail (collapsing to `.phone-run-picker` sheet below `768px`), `<PipelineSpine />` (`RunPanel` + `MemberRun` inspect modal), `<StarterRecipes />`, and `Prompt | ESM Script` editor with `writes` permissions, `Test`, and inline Gate 3 preview.
- `pipeline-spine`: Borderless tonal `<PipelineSpine />` (`apps/client/src/next/pages/automations/pipeline-spine.tsx` backed by `shared/routines/spine.ts`) inside a 204px Left Run Rail (180px Tablet, `.phone-run-picker` bottom-sheet bar below 768px) + 680px Editorial Column; solid/dashed 1px connectors, amber `.gate-stop` banner, and `"Inspect session"` modal (`NextProcessModal` + `followSession`).
- `rule-and-triggers`: In-page `RuleConfigView` hydrating & persisting `execution` (`mode`, `script`, `writes`, `budgets`) and first-class `conversationId` (falling back to legacy brief suffix via `resolveRoutineConversationId`), clickable `HH : MM` select dropdowns for daily/weekly trigger times (shared with Minimalist `TimeField`), auto-suggesting missing Gate 2 `detectedWrites` (`Grant writes`), wiring `Test` to real `routines.verifyScript` + `TriggerProvider.validate()`, and rendering live Gate 3 Dry-Run `<PipelineSpine />` preview inline below the editor.
- `script-mode`: Code-First `execution.mode = "script"` running ESM `check(ctx)` / `run(ctx)` inside `@eta/harness` `Realm` (`"eta:routine"` exporting `routine`, `"eta:ai"` exporting `ai`, `"eta:watch"` exporting `github`/`http`/`board`, never `eta`), with `routine.step` (`setTitle`, `log`, `kind`, `when`, `skipReason`, `idempotencyKey`), `routine.skip`, implicit single-step fallback, and capability-scoped `ai.agent` child sessions (`routine:<runId>:step:<idx>`). Verified by real Gate 2 AST auditing (`hasCheck`, `hasRun`, `detectedWrites`, `detectedAiCalls`, `detectedLoops`, `check()` purity, forbidden `"eta"` imports), opt-in Gate 1 TLA+/TLC (when `tlaSpec` or `workflowGraph` is provided), engine-level causal-chain cycle protection, and Gate 3 read-only dry-run `steps[]` preview.
- `live-steps-and-cancel`: Two-tier wire streaming (`wire.pushNow("routines.<id>")` + paced `wire.push("routines")` on step boundaries; paced `wire.push("routines.<id>")` on intra-step logs/tools/tokens/preview), live `activeStepTitle` on `RunListing`, real `routines.cancelRun` cancellation via per-routine `AbortController`, and 1-row `agent` Spine synthesis (`Captain · <routine.name>`) for prompt-mode runs with a `sessionId`. Running Agent-mode and Script-mode `ai.agent` steps format scrubbed, bounded single-line `step.commands` via `apps/eta/src/routines/tool-summary.ts` (`esmrun`/`esmrunAndKeep` labels, leading comments, or first non-boilerplate statement; key arguments for ordinary tools; private `handoff`/`search_runs` redaction; `tool:end` `details.effects` in-place refinement) and stream scrubbed assistant `message:end` text into `step.preview` while in progress (including `onStepProgress` forwarding `preview`).
- `trigger-validation`: All built-in trigger providers (`watch`, `webhook`, `rss`, `web-monitor`, `file-watch`) implement pre-save `TriggerProvider.validate()` (`rss` and `web-monitor` validate statically without network fetches so temporarily unreachable hosts can still save in `status: "error"` during `provision()`).
- `chat-draft-and-delivery`: Unified `draft_routine` / `edit_draft_routine` tools (`apps/eta/src/routines/cards.ts`, migration `0085-message-routine-rows.sql`) run Gate 1–3 (`RoutineService.check` + `validateTrigger` + `verifyScript`) before emitting `kind: "routine_draft"` (retyping in-place to `kind: "routine_card"` on `routines.confirmDraft`, synced live on update/delete). Use `wait_for` for one-shot non-blocking conversation waits and `draft_routine` for recurring scheduled or persistent trigger-driven Automations. Group agents default `conversationId` to the current group; Captain's `propose_routine` aliases to `draft_routine` (`conversationId: null` default) while keeping backward read/decide compat for historical `captain_proposal` `create_routine` rows. Finished `status === "sent"` reports with `conversationId` route to that group conversation (Captain DM only for global `conversationId === null`).
- `webhook-panel`: `NextWebhookPanel` endpoint URL/curl copy, masked secret reveal, custom secret, and rotation.
- `usage-analytics`: `UsagePage` (`USAGE_WINDOWS` range, provider filter pill, cost/tokens toggle, KPI strip, daily trend, leaderboards, `SubscriptionsTray`).

## How to get to it (user POV)

Open Automations (`next-nav-routines`) or Usage (`next-nav-usage`) from the sidebar (under `More` by default) or `Cmd/Ctrl+K`, or jump from a group Chat's active routines header pill, inline `routine_card`, or clickable `routine_report` delivery row (`/automations/<routineId>?run=<runId>`).

## How to verify

```sh
bun run --cwd apps/client test test/routines-spine-recipes.test.ts test/next-automations.test.tsx test/next-automations-pr3.test.tsx test/next-automations-usage-stack6.test.tsx
bun run --cwd apps/client test test/legacy-routines-pr4.test.tsx test/next-chat-automations-presence.test.tsx test/legacy-chat-automations-presence.test.tsx
bun run --cwd apps/eta test test/migrations-message-routine-rows.test.ts test/routine-cards.test.ts test/routines.test.ts test/watch-triggers.test.ts test/routine-script-mode.test.ts test/routine-runtime-steps.test.ts test/routine-step-tool-summaries.test.ts test/usage.test.ts
```

- Create a scheduled, webhook, or ESM `watch` routine, verify `routine` in `eta.sqlite`, toggle enable/disable, run once, and confirm `routine_run` + reload read-back.
- Draft a routine via `draft_routine` or Captain `propose_routine`, confirm invalid scripts fail back for self-repair with zero cards, confirm `routine_draft` -> `routine_card` in-place retype and `routine` creation in `eta.sqlite`, discard another draft, and verify group-routed `routine_report` deep-linking to `/automations/<routineId>?run=<runId>`.
- For `execution.mode = "script"` routines, test `routines.verifyScript` (confirming real Gate 2 AST audit, opt-in Gate 1 TLA+/TLC when `tlaSpec`/`workflowGraph` is passed, and dry-run recorder populating `summary.steps` with 0 side effects), create via `routines.create` or `propose_routine`, trigger a run, verify `routine_run` / `routine_run_step`, and exercise mid-run `routines.cancelRun`.
- For webhook triggers, test `routines.webhookInfo`, secret set/rotate, and inbound HTTP trigger execution.
- For `watch` triggers, verify bad syntax / forbidden imports fail pre-save validation, 0-match ticks produce 0 runs, and matched payloads appear in `PromptTriggerBatch`.
- On Usage, switch time windows and provider filters, trigger Refresh, and confirm metrics match `usage` in `eta.sqlite`.

## Gotchas

- SQLite enforces at most one active `routine_run` per routine via unique index; rapid double-Run must not create duplicates.
- `watch` triggers run a read-only dry-run probe on save/enable; zero-match ticks update `lastCheckedAt` and persisted `vars` without creating `routine_run` rows.
- `NextWebhookPanel` resets stale state when switching away from `provider === "webhook"` and guards out-of-order responses.
- Gate 1 TLA+/TLC verification is opt-in on script save: scripts without `tlaSpec` or `workflowGraph` skip TLA+ and rely on Gate 2 real AST checks, `Realm` hard caps (`maxWrites`, `maxAiCalls`, `maxDurationMs`, max 50 steps), `idempotencyKey`, and engine-level causal-chain cycle protection (max depth 3).
- `ai.agent()` child sessions (`routine:<runId>:step:<idx>`) are always archived on exit and receive read-only investigation tools by default; mutating Eta tools (`comment_task`, `update_task`, `post_conversation`, `publish_artifact`, `delegate_task`) are unlocked only when declared in `execution.writes` and count against `budgets.maxWrites`.
- `routines.cancelRun` only cancels runs actively executing in `RoutineRunner`; synthetic DB-only `routine_run` rows return `cancelled: false`.
- `rss` and `web-monitor` `validate()` perform static config/URL/selector/JSONPath checks only (no live HTTP fetch), preserving post-save `provision()` error state for temporarily unreachable or private-network URLs.
- `usage.query` and `usage.subscriptions` run `unordered` so slow CLI checks do not block requests; unreported zero tokens render `—`, not `0`.
- Both Usage pages tell usage that is still loading and usage that could not be read (with Retry) apart from a window without usage.
- With the connection down and nothing read before, Usage says there is no connection instead of zeros, and a window chosen offline does not keep the last one's totals.
- A trigger's list setting is stored as the option's `raw` value, never its place in the list (`opt:1`): check the saved `trigger.config`, since a task event filter with a wrong value is accepted and never matches.
