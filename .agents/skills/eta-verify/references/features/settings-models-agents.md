# Settings Models & Agents

Settings search, model services/CPA connectors, agents, external ACP agents, runtimes, plugins, and chat channels.

## Sub-features

- `settings-search`: live sidebar filtering (`next-settings-search-input`) across all 17 sections and individual rows.
- `model-services`: `ModelServicesSection` + `NextAddSourceModal` (API-key providers, `providers.discover`, checks, Codex/Grok/Gemini CPA connectors, enable toggles).
- `agents-crud`: `AgentsSection` (3-tab Basic/Prompt/Plugins modal, `eta` vs ACP runtime, machine pin, model/thinking, templates) and `ExternalAgentsSection`.
- `runtimes-plugins-channels`: `RuntimesSection`, `PluginsPage`/`PluginsSettingsSection`, and `ChannelsSection` (Telegram/Discord/Weixin).

## How to get to it (user POV)

Open Settings (`next-nav-settings`) or `Cmd/Ctrl+K`, then pick Model services, Agents, External agents, Runtimes, Plugins, or Chat channels.

## How to verify

```sh
bun run --cwd apps/client test test/next-settings-stack5.test.tsx
bun run --cwd apps/client test test/next-agent-modal-layout.test.tsx
```

- Add/edit/remove a model provider, confirm `$HOME/.eta/config.json` writes (and stale revision rejection), then restart host to verify reload read-back.
- Create/edit/delete an agent, verify `agent` in `eta.sqlite` across reload, test invalid field validation, and add/test/remove an external ACP agent.
- Jump from New Agent to Plugins Market and confirm returning preserves the unsaved draft.

## Gotchas

- Model providers live in `$HOME/.eta/config.json`, while agents, channels, and plugins live in `eta.sqlite`; never leak raw keys in evidence.
- External ACP model lists load asynchronously per runtime and must keep the agent modal's model picker aligned and still.
- `RuntimesSection` must not re-probe continuously in an effect loop.
