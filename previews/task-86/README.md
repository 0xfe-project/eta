# Task #86 previews: a queued message shows its files, and keeps them when pulled back

| File | What it shows |
| --- | --- |
| `base-queue.png` / `head-queue.png` | A message waiting in the queue, sent with `shot.png` and `notes.pdf`. Base draws only its words; head draws the files under them. |
| `base-pulled.png` / `head-pulled.png` | After "Pull back to edit" on that card. Base puts the words back and drops the files; head puts the words and the files back in the box. |
| `detail/*.png` | The same four images cropped to the queue cards and the box (1024 wide, from y 410 pt), so the two lines of files are readable. |

All six are the same window at the same size, from the same fixture data.

## How they were taken

`nsh test --target macos` (nsh 0.7.1) drives the real app: a macOS window with the real
`Conversation`, the real queue card and the real composer, at 1024×768 pt, captured at @2×
(2048×1536 px).

- Fixture: `capture/held-files.tsx`, a scripted host (no model, no network) whose group has Ada
  answering and two messages already held: `嗯` with a picture and notes, and `and then?` with
  words alone. It is the same file on both sides; base ignores `data.attachments` on the card and
  hands only the text to `onPullBack`, which is the bug.
- Steps: `capture/steps-head.txt` and `capture/steps-base.txt`. They differ in one selector: the
  card's spoken name says which files it carries on head, and cannot on base.
- Base is `14bc0565` (main), head is the tip of `eta/task-86`.
- The fixture is a capture patch: it is not part of the PR (the PR changes the client only).

```
cd apps/client && printf "$(cat capture/steps-head.txt)" | nsh test --target macos test/fixtures/held-files.tsx
```
