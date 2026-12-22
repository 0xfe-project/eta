# Chat Composer

`EtaEditor`-backed message input (`next-chat-composer`): Markdown, mentions, attachments, queued deliveries, and drafts.

## Sub-features

- `rich-editor`: `EtaEditor` Markdown lists, code fences, paste blocks, and quote selection from stream text.
- `recipients-mentions`: sticky recipient bar plus `@` member/agent (always including `@Captain` in groups with lazy join on send, without adding Captain to sticky pills beforehand), skill, and project file mentions; `#` board task suggestions; and `/` start-of-line or inline session skill completion (`Skills` / `技能` header, inserting `/<skill-name> ` while excluding URLs like `https://...` and paths like `./foo`, `../bar`, `a/b`, or `/home/user`).
- `attachments`: `+` file/image picker and clipboard image paste (`MAX_ATTACHMENTS`).
- `held-outbox`: `NextHeldMessages` live queued-messages card and failed-outbox retry/discard controls.
- `blocked-and-drafts`: archived/empty blocked banner (`next-composer-blocked`) and per-conversation `Storage` drafts (`eta.composer.v2.*`).
- `ios-keyboard-toolbar`: iOS/iPadOS-only `InputAccessoryView` (`NextComposerAccessory`) wired via per-instance `inputAccessoryViewID` with smart-spaced `@`, `#`, `/`, attach, and dismiss-keyboard actions (`44px` touch targets, `reduceMotion()`-aware).
- `next-line`: after a reply finishes (`status === "done"`), a user-voice sentence can show on a strictly empty draft. Desktop Tab fills it and does not send. A phone uses the Fill button and does not take Tab. Both skins use `ChatInputField`.

## How to get to it (user POV)

Click the composer at the bottom of a conversation. Type `@` to mention, click `+` or paste an image to attach, select stream text to quote, or send while an agent is replying to queue.

## How to verify

```sh
bun run --cwd apps/client test test/next-composer-parity.test.tsx
bun run --cwd apps/client test test/composer.test.tsx
bun run --cwd apps/client test test/composer-skills.test.tsx
bun run --cwd apps/client test test/next-ios-input-accessory.test.tsx
bun run --cwd apps/client test test/next-line.test.tsx
bun run --cwd apps/eta test test/next-line.test.ts
```

- Type a draft, switch conversations, and reload; confirm restore from `eta.composer.v2.<origin>:<convId>` in `Storage`.
- Attach a file, send, and verify both the `attachment` row in `eta.sqlite` and the file under `$HOME/.eta/attachments/<convId>/`.
- Send a follow-up while streaming to observe `NextHeldMessages` queuing/coalescing, and test failed-outbox retry/discard plus archived restore.

## Gotchas

- Consecutive held messages coalesce on lane delivery (`apps/eta/src/conversations/`) inside an in-flow single-layer card.
- `Enter` inside a code block adds a newline and exits only after two trailing blank lines; unsent attachments expire after 24 hours.
- Archived conversations block input with `next-composer-blocked`; native OS file drag-and-drop stays manual outside `agent-browser`.
- On Android, desktop, and web, `createComposerAccessoryId` returns `undefined` and `NextComposerAccessory` renders nothing; native 120Hz UIKit keyboard tracking requires an iOS/iPadOS device or Simulator.
- Unmatched `/` queries close the popover cleanly (no empty `missed` state) so `Enter` sends normally; `/` also avoids false triggers after `:` or `.` or when the query contains another `/`.
- The next-line hint is host state on `conversations.<id>` (`nextLine.text`), not a timeline row, and it does not wake the agent. It shows only on a strictly empty draft (whitespace counts as typed), while not composing, and while the field can be typed in. An open `@` / `#` / `/` menu keeps Tab. Clearing the draft keeps the same sentence; sending it hides that sentence until a different one arrives. Switching chats does not carry it. A failed or stopped reply does not ask. The side completion is CPA `POST /v1/chat/completions` (non-streaming, the session's model) and is skipped when the gateway is down. The switch is `chat.nextLine` (absent means on).
