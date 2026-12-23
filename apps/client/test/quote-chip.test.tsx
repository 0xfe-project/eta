import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/quote-chip.tsx";
const dir = "/tmp/eta-quote-chip";
const first = "Ship the notes tonight. The notes are long enough to truncate.";
const whole = `${first}\nThe rest of the note stays in the card.`;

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
  await app.press("label:Quote");
  // The web target lists visible text, not the chip's accessibility name.
  await app.waitFor(`text:${first}`);
  expect(app.shows(`text:${whole}`)).toBe(false);
  await shoot(app, `${dir}/chip.png`);
  // A press here would move the pointer off the chip and dismiss the card.
  await app.hover(`text:${first}`);
  await app.waitFor(`text:${whole}`);
  await shoot(app, `${dir}/card.png`);
});
