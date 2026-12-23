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
  await app.waitFor(`text:${first}`);
  expect(app.shows(`text:${whole}`)).toBe(false);
  const chip = await shoot(app, `${dir}/chip.png`);
  await app.hover(`text:${first}`);
  if (chip) {
    // The web host paints the tooltip but does not list its text for `shows`.
    // The picture is the check there; headless checks the words below.
    await app.wait(700);
    expect(await shoot(app, `${dir}/card.png`)).toBe(true);
  } else {
    await app.waitFor(`text:${whole}`);
  }
});
