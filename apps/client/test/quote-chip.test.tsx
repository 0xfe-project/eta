import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/quote-chip.tsx";
const dir = "/tmp/eta-quote-chip";
const first = "Ship the notes tonight. The notes are long enough to truncate.";
const rest = "The rest of the note stays in the card.";
const whole = `${first}\n${rest}`;

/**
 * Writes a picture when this run has a real window (`--target`). Headless has
 * nothing to draw, and says so; that is not a failure of the chip.
 */
async function shoot(
  app: Awaited<ReturnType<typeof open>>,
  path: string,
): Promise<boolean> {
  try {
    await app.screenshot(path);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("real platform")) return false;
    throw error;
  }
}

test("a quote chip shows its first line, and the card shows the rest", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 480,
    height: 640,
    locale: "en-US",
  });
  await app.waitFor(`text:${first}`);
  expect(app.shows("text:Quote")).toBe(false);
  expect(app.shows(`text:${whole}`)).toBe(false);
  expect(app.shows(`text:${rest}`)).toBe(false);
  const chip = await shoot(app, `${dir}/chip.png`);
  await app.hover(`text:${first}`);
  await app.waitFor(`text:${whole}`);
  const card = await shoot(app, `${dir}/card.png`);
  // A window that drew the chip must also draw the open card. Missing both is
  // headless, which already failed above if the second line never appeared.
  if (chip) expect(card).toBe(true);
});
