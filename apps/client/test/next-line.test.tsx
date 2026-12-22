import { expect, open, test } from "nsh/test";

const input = "id:eta-editor";
const ghost = "id:next-line-ghost";
const sentence = "Ship the notes tonight.";
const fixture = (
  options: { platform?: "macos" | "ios"; width?: number } = {},
) =>
  open("./composer-fixture.tsx", {
    platform: options.platform ?? "macos",
    width: options.width ?? 720,
    height: 700,
    clock: { time: 1000 },
  });
type App = Awaited<ReturnType<typeof fixture>>;
const screen = (app: App) => app.texts().join("\n");
/** The placeholder is the sentence. The empty line also carries a zero-width space, so match by inclusion. */
const waitLine = (app: App, line: string) =>
  app.waitUntil(() => app.texts().some((text) => text.includes(line)));
/** A fixture button takes the focus. Typing nothing puts it back on the field. */
const focusField = (app: App) => app.type(input, "");

test("an empty draft shows the injected sentence, and Tab fills it without sending", async () => {
  const app = await fixture();
  await app.press("label:Show next line");
  await waitLine(app, sentence);
  expect(app.shows(ghost)).toBe(true);
  await focusField(app);
  await app.keyboard.press("tab");
  expect(screen(app)).not.toContain("sent [");
  expect(app.shows(ghost)).toBe(false);
  await app.keyboard.press("enter");
  await app.waitFor(
    `text:sent ${JSON.stringify(["alpha", sentence, "queue", []])}`,
  );
  expect(app.shows(ghost)).toBe(false);
});

test("Tab does not fill the sentence into a draft that already has text", async () => {
  const app = await fixture();
  await app.type(input, "hello");
  await app.press("label:Show next line");
  expect(app.shows(ghost)).toBe(false);
  await focusField(app);
  await app.keyboard.press("tab");
  expect(screen(app)).not.toContain("sent [");
  expect(screen(app)).toContain("hello");
  expect(screen(app)).not.toContain(sentence);
  // Tab was not taken, so it moved the focus. Put it back, then send the draft.
  await focusField(app);
  await app.keyboard.press("enter");
  await app.waitFor(
    `text:sent ${JSON.stringify(["alpha", "hello", "queue", []])}`,
  );
});

test("Tab does not fill the sentence while an input method is composing", async () => {
  const app = await fixture();
  await app.press("label:Show next line");
  await waitLine(app, sentence);
  await app.compose(input, "a");
  expect(app.shows(ghost)).toBe(false);
  await app.keyboard.press("tab");
  await app.compose(input, "");
  expect(screen(app)).not.toContain("sent [");
  if (!app.shows(ghost)) {
    await app.keyboard.press("enter");
    expect(screen(app)).not.toContain(sentence);
  }
});

test("an open @ menu keeps Tab", async () => {
  const app = await fixture();
  await app.press("label:Show next line");
  await app.type(input, "@");
  await app.waitFor("role:listbox");
  expect(app.shows(ghost)).toBe(false);
  await app.keyboard.press("tab");
  expect(app.shows("role:listbox")).toBe(false);
  expect(screen(app)).not.toContain(sentence);
  expect(screen(app)).not.toContain("sent [");
});

test("clearing the draft keeps the sentence, sending hides it until a different one arrives", async () => {
  const app = await fixture();
  await app.press("label:Show next line");
  await waitLine(app, sentence);
  await focusField(app);
  await app.keyboard.press("tab");
  expect(app.shows(ghost)).toBe(false);
  await app.keyboard.press("mod+a");
  await app.keyboard.press("backspace");
  await waitLine(app, sentence);

  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  await app.waitFor(
    `text:sent ${JSON.stringify(["alpha", sentence, "queue", []])}`,
  );
  expect(app.shows(ghost)).toBe(false);
  await app.press("label:Show next line");
  expect(app.shows(ghost)).toBe(false);
  await app.press("label:Show another line");
  await waitLine(app, "Ask about the title.");
});

test("sending other words keeps the sentence, and sending it hides that sentence", async () => {
  const app = await fixture();
  const other = "File the notes tomorrow.";
  await app.press("label:Show next line");
  await waitLine(app, sentence);
  await focusField(app);
  await app.type(input, other);
  expect(app.shows(ghost)).toBe(false);
  await app.keyboard.press("enter");
  await app.waitFor(
    `text:sent ${JSON.stringify(["alpha", other, "queue", []])}`,
  );
  expect(screen(app)).not.toContain(
    `sent ${JSON.stringify(["alpha", sentence, "queue", []])}`,
  );
  await waitLine(app, sentence);

  await focusField(app);
  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  await app.waitFor(
    `text:sent ${JSON.stringify(["alpha", sentence, "queue", []])}`,
  );
  expect(app.shows(ghost)).toBe(false);
  await app.press("label:Show next line");
  expect(app.shows(ghost)).toBe(false);
  await app.press("label:Show another line");
  await waitLine(app, "Ask about the title.");
});

test("switching chats does not carry the sentence", async () => {
  const app = await fixture();
  await app.press("label:Show next line");
  await waitLine(app, sentence);
  await app.press("label:Switch");
  expect(app.shows(ghost)).toBe(false);
  expect(screen(app)).not.toContain(sentence);
  await app.press("label:Switch");
  await waitLine(app, sentence);
});

test("a phone fills from the button and does not take Tab", async () => {
  const app = await fixture({ platform: "ios", width: 390 });
  await app.press("label:Show next line");
  await waitLine(app, sentence);
  expect(screen(app)).not.toContain(`Tab ${sentence}`);
  await app.keyboard.press("tab");
  expect(screen(app)).not.toContain("sent [");
  expect(app.shows(ghost)).toBe(true);
  await app.press("id:next-line-fill");
  expect(screen(app)).not.toContain("sent [");
  expect(app.shows(ghost)).toBe(false);
  await app.keyboard.press("enter");
  await app.waitFor(
    `text:sent ${JSON.stringify(["alpha", sentence, "queue", []])}`,
  );
});
