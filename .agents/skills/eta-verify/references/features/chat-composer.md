# Chat Composer

`EtaEditor`-backed message input (`next-chat-composer`): Markdown, mentions, attachments, queued deliveries, and drafts.

## Sub-features

- `rich-editor`: `EtaEditor` Markdown lists, code fences, paste blocks, and quote selection from stream text.
- `recipients-mentions`: sticky recipient bar plus `@` regular group member (Captain is a singleton global brain and is never offered in group `@` autocomplete, recipient pills, or group create/invite/steward pickers; group agents coordinate across groups or with Captain via `coordinate_group`), skill (always including built-in `eta-platform` skills with silent non-disableable `project > user > installed plugin > builtin` override), and project file mentions; `#` board task suggestions; and `/` start-of-line or inline session skill completion (`Skills` / `技能` header, inserting `/<skill-name> ` while excluding URLs like `https://...` and paths like `./foo`, `../bar`, `a/b`, or `/home/user`).
- `attachments`: `+` opens the file picker on desktop/web, and on native mobile (iOS/iPadOS/Android) opens an attach menu with **Choose photos** (`Picker.pickImages({ multiple: true })`) and **Attach files**; also supports drop and paste. Pictures, videos and files share the 20 MiB per file and 10 attachments per message limits.
- `held-outbox`: `NextHeldMessages` live queued-messages card and failed-outbox retry/discard controls.
- `blocked-and-drafts`: archived/empty blocked banner (`next-composer-blocked`) and per-conversation `Storage` drafts (`eta.composer.v2.*`).
- `ios-keyboard-toolbar`: iOS/iPadOS-only `InputAccessoryView` (`NextComposerAccessory`) wired via per-instance `inputAccessoryViewID` with smart-spaced `@`, `#`, `/`, attach (opening the Photos/Files menu on iOS/iPadOS), and dismiss-keyboard actions (`44px` touch targets, `reduceMotion()`-aware).
- `touch-enter-newline`: on touch-IME platforms (native iOS/iPadOS, Android, HarmonyOS where `!platform.desktop`, and `web` matching `(pointer: coarse)`), `Enter` inserts a newline in chat, task comment, and steer/insert composers; `Mod-Enter` (`Cmd+Enter` / `Ctrl+Enter`) and the Send/Insert button still send, and `↵ Send` / `⏎` send hints are hidden (`insertHint` falls back to `to`). Desktop keeps `Enter` send and `Shift-Enter` newline.
- `next-line`: after a reply finishes (`status === "done"`), a user-voice sentence can show on a strictly empty draft. Desktop Tab fills it and does not send. A phone uses the Fill button and does not take Tab. Both skins use `ChatInputField`.

## How to get to it (user POV)

Click the composer at the bottom of a conversation. Type `@` to mention, click `+` (choosing Photos or Files from the menu on native mobile) or paste an image to attach, select stream text to quote, or send while an agent is replying to queue.

## How to verify

```sh
bun run --cwd packages/client-contracts test test/composer-target.test.ts
bun run --cwd apps/client test test/next-composer-recipients.test.tsx
bun run --cwd apps/client test test/next-composer-parity.test.tsx
bun run --cwd apps/client test test/composer.test.tsx
bun run --cwd apps/client test test/composer-skills.test.tsx
bun run --cwd apps/client test test/next-ios-input-accessory.test.tsx
bun run --cwd apps/client test test/touch-enter-newline.test.tsx
bun run --cwd apps/client test test/next-line.test.tsx
bun run --cwd apps/eta test test/next-line.test.ts
```

- In both skins, use a group with steward Ada and member Bob. Pick Bob after `请看：`, then compare with typing `请看：@Bob hello`, `@Bob：hello`, `@Bob.` and `请看；@Bob；好` by hand. Each should select only Bob even with a different sticky recipient. Check the sent `mentions`, persisted `woke` and reply author after reload. With no Bobby in the group, `@Bobby` must stay plain text and leave the recipient unchanged.
- Type a draft, switch conversations, and reload; confirm restore from `eta.composer.v2.<origin>:<convId>` in `Storage`.
- Pick an MP4 alone, then mix a video with text and a picture. Check the play icon, retry/removal and oversized file feedback. Send, then verify both the `attachment` row in `eta.sqlite` and the file under `$HOME/.eta/attachments/<convId>/`. Verify the agent gets a video path and only the picture counts as image input.
- Send a follow-up while streaming to observe `NextHeldMessages` queuing/coalescing, and test failed-outbox retry/discard plus archived restore.

## Gotchas

- Releasing the floating Quote button reaches JS as separate touch end, press up, and press events, and due timers can run between them. `createQuoteSelection` tells a click from a drag-off by their order, so a timer must not dismiss the button during a release.
- Consecutive held messages coalesce on lane delivery (`apps/eta/src/conversations/`) inside an in-flow single-layer card.
- `Enter` inside a code block adds a newline and exits only after two trailing blank lines; unsent attachments expire after 24 hours.
- `createChatInput`, `createTaskCommentInput`, and `createInsertInput` call `isTouchIme()` (`apps/client/src/shared/pointer.ts`) at editor creation time instead of reading the module-load `touchScreen` constant so `nsh/test` platform and `matchMedia` overrides apply cleanly; each controller exposes `enterSends` to gate send-shortcut hints in both skins.
- Archived conversations block input with `next-composer-blocked`; native OS file drag-and-drop stays manual outside `agent-browser`.
- On native iOS/iPadOS and Android composers, pressing `+` (and the iOS/iPadOS keyboard toolbar attach button) opens an attach menu with **Choose photos** (`Picker.pickImages({ multiple: true })`) and **Attach files**, keeping a single `+` trigger in the composer; every returned image goes through the same size/count refusal path as files. Cancel is a no-op, capability/picker errors show a localized toast, and unexpected non-image results are refused in the draft.
- On Android, desktop, and web, `createComposerAccessoryId` returns `undefined` and `NextComposerAccessory` renders nothing; native 120Hz UIKit keyboard tracking requires an iOS/iPadOS device or Simulator.
- Unmatched `/` queries close the popover cleanly (no empty `missed` state) so `Enter` sends normally; `/` also avoids false triggers after `:` or `.` or when the query contains another `/`.
- `@` project files are fetched via `projectsApi.queries.files` each time that menu opens, not on each keystroke and not once per composer. A new unignored file shows on the next open. Gitignored paths stay out, and the host still returns at most 2000 shallow-first paths. A failed refresh keeps the cached list already shown; with no project id yet, the open does not latch, so a later open still asks.
- Built-in `eta-platform` skills (such as `artifact-report`) are always present via `conversations.skills`, and same-named overrides cannot hide or disable them with `disable-model-invocation: true`.
- In Skills, open a personal skill installed as a directory symlink. Verify aliases appear once, `SKILL.md` and bundled resources are read-only, and replacing the link requires reopening the detail. Project links and links inside the bundle remain blocked in the file manager.
- Hidden tooling entries (dotfiles such as Finder's `.DS_Store`, and `node_modules`) stay out of the skills list and the skill file tree; deletion plans still cover the whole skill folder.
- Active conversation triggers (`conversations.<id>` section `watches`) render solely beneath their originating agent replies (`NextReplyWatches` / `ReplyWatches`), with no duplicate strip above the composer.
- The next-line hint is host state on `conversations.<id>` (`nextLine.text`), not a timeline row, and it does not wake the agent. It shows only on a strictly empty draft (whitespace counts as typed), while not composing, and while the field can be typed in. The sentence is the field's own placeholder, on the caret's line. Tab or Fill at the end of that line writes it in and does not send. An open `@` / `#` / `/` menu keeps Tab. Clearing the draft keeps the same sentence; sending it hides that sentence until a different one arrives. Switching chats does not carry it. A failed or stopped reply does not ask. The side completion is CPA `POST /v1/chat/completions` (non-streaming, the session's model) and is skipped when the gateway is down. The switch is `chat.nextLine` (absent means on).
