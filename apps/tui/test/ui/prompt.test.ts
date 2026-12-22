import type { PromptOptions } from "../../src/ui/components/prompt";
import { describe, expect, it } from "vitest";
import { Prompt } from "../../src/ui/components/prompt";
import { viewScreen } from "../ui-support/view";

const ENTER = "\r";
const ESC = "\u001B";
const LEFT = "\u001B[D";
const BACKSPACE = "\u007F";
const paste = (text: string) => `\u001B[200~${text}\u001B[201~`;

function mount(options: Partial<PromptOptions> = {}) {
  const screen = viewScreen({ columns: 40, rows: 12 });
  const sent: string[] = [];
  let cancelled = 0;
  const prompt = new Prompt(screen.look, {
    label: () => "Token",
    onSubmit: (value) => sent.push(value),
    onCancel: () => {
      cancelled += 1;
    },
    ...options,
  });
  screen.show(prompt);
  return { screen, sent, cancelled: () => cancelled, press: screen.press };
}

describe("prompt", () => {
  it("sends the value without the space around it, and not a blank one", async () => {
    const { sent, press } = mount();
    await press(ENTER);
    await press("   ");
    await press(ENTER);
    expect(sent).toEqual([]);
    await press("ab  ");
    await press(ENTER);
    expect(sent).toEqual(["ab"]);
  });

  it("cancels on a lone Esc", async () => {
    const { cancelled, press } = mount();
    await press(ESC);
    expect(cancelled()).toBe(1);
  });

  it("shows the label, help, error and busy states, and takes only the cancel key while busy", async () => {
    let busy: string | undefined;
    let error: string | undefined;
    const { screen, sent, cancelled, press } = mount({
      help: () => "from the settings page",
      error: () => error,
      busy: () => busy,
    });
    const redraw = () => {
      screen.look.tui.requestRender();
      screen.draw();
    };
    expect(screen.text()).toContain("Token");
    expect(screen.text()).toContain("from the settings page");
    await press("abc");
    error = "rejected";
    redraw();
    expect(screen.text()).toContain("rejected");
    expect(screen.text()).toContain("abc");
    busy = "Checking";
    redraw();
    expect(screen.text()).toContain("Checking");
    expect(screen.text()).not.toContain("from the settings page");
    await press("zz");
    await press(ENTER);
    expect(cancelled()).toBe(0);
    await press(ESC);
    expect(cancelled()).toBe(1);
    expect(sent).toEqual([]);
    busy = undefined;
    redraw();
    await press(ENTER);
    expect(sent).toEqual(["abc"]);
  });

  it("never draws a masked value, and still sends it", async () => {
    const { screen, sent, press } = mount({ masked: true });
    await press("sk-secret");
    await press(LEFT + LEFT);
    await press("Z");
    await press(paste("PASTED\nMORE"));
    await press(BACKSPACE);
    expect(screen.raw().join("\n")).not.toMatch(/secret|PASTED|MOR|sk-/);
    expect(screen.text()).toContain("*".repeat(19));
    expect(screen.text()).not.toContain("*".repeat(20));
    await press(ENTER);
    expect(sent).toEqual(["sk-secretZPASTEDMOR"]);
  });

  it("puts the terminal cursor after what was typed", async () => {
    const { screen, press } = mount();
    await press("ab");
    const row = screen.lines().findIndex((line) => line.includes("ab"));
    const col = screen.lines()[row]!.indexOf("ab") + 2;
    expect(screen.cursor()).toEqual({ row, col });
    await press("中文");
    expect(screen.cursor()).toEqual({ row, col: col + 4 });
  });

  it("takes a paste of 10,000 lines as one edit", async () => {
    const { sent, press } = mount();
    await press(paste(Array.from({ length: 10_000 }).fill("x").join("\n")));
    await press(ENTER);
    expect(sent).toEqual(["x".repeat(10_000)]);
  });

  it("starts from the initial value", async () => {
    const { sent, press } = mount({ initialValue: "old" });
    await press(ENTER);
    expect(sent).toEqual(["old"]);
  });
});
