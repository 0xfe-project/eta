# Settings Models & Agents

Settings search, model services/CPA connectors, agents, external ACP agents, runtimes, plugins, and chat channels.

## Sub-features

- `settings-search`: live sidebar filtering (`next-settings-search-input`) across all 17 sections and individual rows.
- `model-services`: `ModelServicesSection` + `NextAddSourceModal` (API-key providers, `providers.discover`, checks, Codex/Grok/Gemini CPA connectors, enable toggles).
- `agents-crud`: `AgentsSection` (3-tab Basic/Prompt/Plugins modal, `eta` vs ACP runtime, machine pin, model/thinking, templates) and `ExternalAgentsSection`.
- `runtimes-plugins-channels`: `RuntimesSection`, `PluginsPage`/`PluginsSettingsSection`, and `ChannelsSection` (Telegram/Discord/Weixin/Feishu/KOOK/QQ/WeCom/Slack/DingTalk/Matrix/LINE/WhatsApp Business/Microsoft Teams).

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

- In Minimalist and Colorful, open Chat channels → Add channel. Check the thirteen platforms above, switch platforms and verify that credentials and sender IDs clear. Feishu uses an App ID (`cli_…`), App Secret and sender Open IDs (`ou_…`). KOOK uses a numeric Bot ID, Bot Token and numeric sender IDs. Select Captain or a group. Check invalid IDs, save, edit with an empty secret, toggle and restart. Verify `channel.account_id` and `enabled` survive. Editing keeps the account fixed.
- QQ uses a numeric App ID, App Secret and C2C user_openid (C2C and interaction intents 1 << 25 and 1 << 26). WeCom AI bots use long connection mode with Bot ID, Secret and member userid. Slack uses an App ID, App Token (connections:write), Bot Token (users:read, im:history, chat:write), Socket Mode and message.im. Check both Slack fields are masked. Leaving both blank preserves the pair. Replacing only one must fail. No token belongs in account_id, errors or channel views.
- Use two fixture accounts per platform. Check a private text and a typed /help, the reply reference (QQ msg_id and msg_seq, WeCom req_id, Slack DM and thread), denial counts and the absence of bot or group messages. Replay on reconnect, re-enable and restart. In Slack, send !help as plain text when the client intercepts /help. Only Slack acknowledges every envelope, including a duplicate. Check the last 128 event IDs in channel.cursor. Each direct reader restores the last 256 references per sender plus up to 256 older live task or decision references from sealed credential rows. Interleave 256 more messages in another Matrix room or switch Slack threads. Check discarded and timed-out drafts lose their channel-origin credential. Reconnect, restart, finish an older task and verify its original room/thread and single delivery. Remove and re-add a sender, rotate credentials, change target or disable to invalidate references. QQ reserves each passive sequence before sending, up to four per message within one hour. WeCom switches to active delivery after 24 hours. Never substitute a more recent room for a missing reference.
- DingTalk uses an internal Stream app and AppKey:CorpId. Check staff IDs, callback acknowledgments and rejection of messages from other organizations. Matrix uses a client access token for @bot:host. Check joined members, invite-only join rules and m.direct on receipt and again on reply. Encrypted rooms must show a warning without a plaintext reply. Check the actual outbound room path and in_reply_to event for delayed replies in two rooms. Restart or force a transient disconnect and check next_batch is used as since. Disable, queue text and /help, change the target, then re-enable. The first sync must omit since, skip both events and preserve recent IDs in channel.cursor. With two accounts per platform on one host, reuse event IDs and verify each original recipient and account independently. Disable one and repeat on the other.
- With ETA_CHANNEL_CALLBACK_PORT unset, LINE, WhatsApp Business and Microsoft Teams must report that callbacks are disabled. Set a dedicated loopback port and check only enabled /im/{platform}/{account} paths. Verify HMAC over raw bytes and bot destination (LINE), GET verification, POST HMAC, WABA and phone IDs and 24-hour expiry (WhatsApp), and a signed Bot Connector JWT, endpoint, app, tenant and personal scope (Teams). Verify 404 on management paths and removal after disable. Check that both UIs mask each credential and require rotating all fields together.
- Check proactive sends separately. They must omit the previous message reference and thread. Slack can start a direct chat using a member ID. Opening one for the first file requires im:write. WeCom uses aibot_send_msg for an existing contact. Matrix must decline ambiguous sends if the same user has multiple private rooms.
- Send /accept, /discard and /answer with valid codes as WeCom voice or DingTalk recognition. Check they reach the conversation as text and leave drafts and questions pending. Repeat as typed commands to settle them.
- Exercise a real ask_user on each button transport. Send denied, wrong room/thread or other account, allowed and replayed actions in that order. Verify one model answer. Force a rich text rejection and check routing again. WeCom has Markdown but no plain frame, so retry with literal delimiters. Matrix sends typing=false. Other indicators stop refreshing and expire on the client.
- Read profiles through channels.senderAvatar for authorized users. Check avatar downloads, event names and typed sender overrides. Verify DingTalk audio content.recognition and WeCom voice.content appear as text. Use /menu on button-capable accounts. For Feishu configure command:pending and subscribe to application.bot.menu_v6. Slack can register /eta with the commands scope. Test both with private recipients and repeat with group events.
- Verify text commands alongside native choices on Feishu, KOOK, QQ, WeCom, Slack, LINE, WhatsApp and Teams. Check authorization, duplicate clicks and fallback after a rejected card. For Matrix, check that escaped formatted_body has a plain body and typing=false follows typing=true. QQ uses at most one passive sequence for typing. LINE, Teams and WhatsApp indicators expire or clear on delivery.
- Run `bun run --cwd apps/eta test test/channels test/migrations-channel` for native readers, migrations, and real adapters using local HTTP and WebSocket fixtures. Distinguish these from live account tests.

## Gotchas

- For Feishu enable bot capabilities, subscribe to `im.message.receive_v1` over a long connection, grant private message read and bot send permissions, and publish the app to its intended users. For KOOK use WebSocket mode with private messaging enabled. Neither requires an inbound webhook. Both support direct text and typed commands such as `/help`. Group events are ignored. Test authorized private images and documents on all ten direct readers. Inspect attachment bytes and metadata, the agent's file path, send_file and mirror suppression. Check unsupported deliveries retain the original and report it in chat. LINE requires externally hosted images and has no arbitrary file message. Teams personal chats need supportsFiles and file consent. Validate the signed fileConsent/invoke, SharePoint audience, tenant, PUT byte range and FileInfoCard. Decline, replay or a different sender must never upload. File.ReadWriteSelected.User is mandatory starting 2027-01-15. Client secrets cease working for file tokens on 2027-03-01 (Microsoft Learn bots-filesv4). Pending offers expire in 10 minutes or on disconnect. Slack file transfers require files:read and files:write. Feishu requires resource permissions. Test missing permissions, expired links and denied senders without logging signed URLs. Only use authorized accounts.

- Model providers live in `$HOME/.eta/config.json`, while agents, channels, and plugins live in `eta.sqlite`; never leak raw keys in evidence.
- External ACP model lists load asynchronously per runtime and must keep the agent modal's model picker aligned and still.
- `RuntimesSection` must not re-probe continuously in an effect loop.
