import { existsSync, writeFileSync } from "node:fs";
import process from "node:process";
import { createDraftStore, type Draft } from "../../../src/config/drafts";

const [directory, mode, text, go, ready] = process.argv.slice(2) as [
  string,
  "write" | "close" | "open",
  string,
  string?,
  string?,
];

const store = createDraftStore(directory, { idleMs: 5 });

if (go !== undefined && ready !== undefined) {
  writeFileSync(ready, "");
  while (!existsSync(go)) await new Promise((done) => setTimeout(done, 1));
}

let now: Draft | undefined =
  mode === "open"
    ? undefined
    : { box: { text, pastes: new Map(), files: [] }, waiting: [] };
const slot = store.open("c1", () => now);
if (mode === "open") now = slot.saved;
else slot.changed();
store.flush();
if (mode === "close") store.close();
process.stdout.write(`${JSON.stringify(slot.saved?.box.text ?? null)}\n`);
setInterval(() => {}, 1_000);
