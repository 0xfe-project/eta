/**
 * A waiting question taller than its layer: the answers stay on screen under it, ↑ ↓ move the
 * answer cursor and nothing else, and the question scrolls on its own.
 */
import { describe, expect, it } from "vitest";
import { until } from "../support/temp";
import { KEYS, plain } from "../ui-support/render";
import { askedFor, PENDING_KEYS, screenShows, twoRooms } from "./world";

/** The row the answer cursor is on, past its marker; undefined when it is out of view. */
function cursorRow(screen: string): string | undefined {
  return screen
    .split("\n")
    .map((line) => line.replace(/^│ ?/, "").replace(/ ?│$/, "").trim())
    .find((line) => line.startsWith("❯ "))
    ?.slice(2)
    .trim();
}

/** The question's lines on screen, each with its screen row, so a scroll shows as a change. */
function questionRows(screen: string): string[] {
  return screen
    .split("\n")
    .map(
      (line, row) =>
        `${row}:${line.replace(/^│ ?/, "").replace(/ ?│$/, "").trim()}`,
    )
    .filter((line) => /^\d+:Line \d+$/.test(line));
}

const firstLine = (screen: string) => questionRows(screen)[0]?.split(":")[1];

const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n");

async function open(size: { columns: number; rows: number }) {
  const w = await twoRooms();
  const q = await w.askIn("Ben", w.ben.group.id, LONG, {
    choices: ["red", "blue"],
  });
  const r = await w.show(undefined, size);
  await r.press(KEYS.left);
  await screenShows(r, "Waiting and conversations");
  await r.press(KEYS.enter);
  await screenShows(r, "Ben · Ben room");
  await screenShows(r, () => cursorRow(plain(r)) !== undefined);
  return { w, q, r };
}

const answered = (w: Awaited<ReturnType<typeof open>>["w"]) =>
  until(() => askedFor(w.wire, "inbox.answer").length > 0, 10_000, "answer");

describe("a waiting question taller than its layer", () => {
  const ANSWERS = ["red", "blue", "Type an answer…", "Decline"];

  it("keeps every answer on screen at 80×24, and ↓ moves only the cursor", async () => {
    const { w, q, r } = await open({ columns: 80, rows: 24 });
    for (const answer of ANSWERS) expect(plain(r)).toContain(answer);
    expect(cursorRow(plain(r))).toBe("red");
    const question = questionRows(plain(r));
    expect(question.length).toBeGreaterThan(0);
    await r.press(KEYS.down);
    expect(cursorRow(plain(r))).toBe("blue");
    expect(questionRows(plain(r))).toEqual(question);
    await r.press(KEYS.enter);
    await answered(w);
    expect(askedFor(w.wire, "inbox.answer")).toEqual([
      { id: q.id, response: { kind: "selection", selections: ["blue"] } },
    ]);
  });

  it("shows the answer under the cursor at 40×10 while the question keeps a line", async () => {
    const { r } = await open({ columns: 40, rows: 10 });
    const question = questionRows(plain(r));
    expect(question.length).toBeGreaterThan(0);
    for (const answer of ANSWERS) {
      expect(cursorRow(plain(r))).toContain(answer);
      expect(questionRows(plain(r))).toEqual(question);
      await r.press(KEYS.down);
    }
  });

  it("scrolls the question with PageDown, keeps the answers, and Enter still sends", async () => {
    const { w, q, r } = await open({ columns: 80, rows: 16 });
    expect(firstLine(plain(r))).toBe("Line 1");
    await r.press(PENDING_KEYS.pageDown);
    expect(firstLine(plain(r))).not.toBe("Line 1");
    expect(plain(r)).toContain("Decline");
    expect(cursorRow(plain(r))).toBe("red");
    await r.press(KEYS.enter);
    await answered(w);
    expect(askedFor(w.wire, "inbox.answer")).toEqual([
      { id: q.id, response: { kind: "selection", selections: ["red"] } },
    ]);
  });
});
