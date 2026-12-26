import { describe, expect, it } from "vitest";
import { Prompt } from "../../src/ui/components/prompt";
import { viewScreen } from "../ui-support/view";

const ENTER = "\r";
const paste = (text: string) => `\u001B[200~${text}\u001B[201~`;
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u001F\u007F-\u009F]/;

const HOSTILE =
  "alpha \u001B]52;c;c2VjcmV0\u0007bravo\u0007 \u009B2Jcharlie\u0085 " +
  "\u001B]0;title\u001B\\delta \u001Becho";

describe("a paste into pi-tui", () => {
  it("carries no control character to the screen or into the input's value", async () => {
    const screen = viewScreen({ columns: 120, rows: 8 });
    const sent: string[] = [];
    screen.show(
      new Prompt(screen.look, {
        label: () => "Value",
        onSubmit: (value) => sent.push(value),
        onCancel: () => {},
      }),
    );
    await screen.press(paste(HOSTILE));
    const written = screen.raw().join("\n");
    expect(written).not.toContain("\u001B]52");
    expect(written).not.toContain("\u001B]0;");
    expect(written).not.toContain("\u001B[2J");
    expect(written).not.toMatch(/[\u0080-\u009F]/);
    await screen.press(ENTER);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toMatch(CONTROLS);
    for (const word of ["alpha", "bravo", "charlie", "delta", "cho"]) {
      expect(sent[0]).toContain(word);
      expect(screen.text()).toContain(word);
    }
  });

  it("keeps every line of a paste that breaks them with a carriage return", async () => {
    const screen = viewScreen({ columns: 80, rows: 8 });
    const sent: string[] = [];
    screen.show(
      new Prompt(screen.look, {
        label: () => "Value",
        onSubmit: (value) => sent.push(value),
        onCancel: () => {},
      }),
    );
    await screen.press(paste("one\rtwo\r\nthree\u0007\rfour"));
    await screen.press(ENTER);
    expect(sent).toEqual(["onetwothree\u2407four"]);
  });
});
