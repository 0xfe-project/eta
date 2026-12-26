/** A frame in which nothing changed writes nothing to the terminal. */
import { describe, expect, it } from "vitest";
import { EtaScreen } from "../../src/ui/screen";
import { realDelay } from "../ui-support/render";
import { FakeTerminal } from "../ui-support/screen";

describe("a frame that changes nothing", () => {
  async function shown() {
    let line = "first words";
    const terminal = new FakeTerminal(40, 6);
    const screen = new EtaScreen(terminal, false);
    screen.addChild({ render: () => [line], invalidate: () => {} });
    screen.take();
    await realDelay(80);
    const draw = async () => {
      terminal.written = "";
      screen.requestRender();
      await realDelay(80);
      return terminal.written;
    };
    return {
      draw,
      say: (next: string) => {
        line = next;
      },
      screen,
      terminal,
    };
  }

  it("is not written, and the next change still is", async () => {
    const { draw, say, screen } = await shown();
    await draw();
    expect(await draw()).toBe("");
    say("second words");
    expect(await draw()).toContain("second words");
    expect(await draw()).toBe("");
    screen.end();
  });

  it("is written again after the screen was handed over", async () => {
    const { draw, screen, terminal } = await shown();
    await draw();
    terminal.written = "";
    await screen.handOver(async () => {});
    await realDelay(80);
    expect(terminal.written).toContain("first words");
    expect(await draw()).toBe("");
    screen.end();
  });
});
