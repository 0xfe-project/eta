import { afterEach, describe, expect, it, vi } from "vitest";
import { LayerView } from "../../src/ui/components/layer-view";
import { Lines } from "../../src/ui/components/lines";
import { Spinner } from "../../src/ui/components/spinner";
import { realDelay } from "../ui-support/render";
import { viewScreen } from "../ui-support/view";

afterEach(() => vi.restoreAllMocks());

/** Intervals running now that were started after the call. */
function countIntervals(): () => number {
  const live = new Set<unknown>();
  const set = globalThis.setInterval;
  const clear = globalThis.clearInterval;
  vi.spyOn(globalThis, "setInterval").mockImplementation(((
    ...args: Parameters<typeof setInterval>
  ) => {
    const id = set(...args);
    live.add(id);
    return id;
  }) as typeof setInterval);
  vi.spyOn(globalThis, "clearInterval").mockImplementation((id) => {
    live.delete(id);
    clear(id);
  });
  return () => live.size;
}

describe("spinner", () => {
  it("turns only while there is something to wait for", async () => {
    const running = countIntervals();
    const screen = viewScreen({ columns: 40, rows: 8 });
    let waiting: string | undefined;
    const spinner = new Spinner(screen.look, () => waiting);
    screen.show(spinner);
    expect(running()).toBe(0);
    expect(screen.text().trim()).toBe("");

    waiting = "Saving";
    screen.look.tui.requestRender();
    screen.draw();
    expect(running()).toBe(1);
    const first = screen.text();
    expect(first).toContain("Saving");
    await realDelay(250);
    expect(screen.text()).not.toBe(first);

    waiting = undefined;
    screen.look.tui.requestRender();
    screen.draw();
    expect(running()).toBe(0);
    spinner.dispose();
  });

  it("stops turning when it is no longer on screen, and leaves no timer once disposed", async () => {
    const running = countIntervals();
    const screen = viewScreen({ columns: 40, rows: 8 });
    const spinner = new Spinner(screen.look, () => "Saving");
    const view = new LayerView(screen.look, {
      title: () => "t",
      footer: () => "f",
      body: () => [spinner],
    });
    view.own(() => spinner.dispose());
    screen.show(view);
    expect(running()).toBe(1);
    screen.show(new Lines(() => ["other"]));
    await realDelay(300);
    expect(running()).toBe(0);
    screen.show(view);
    expect(running()).toBe(1);
    view.dispose();
    expect(running()).toBe(0);
    screen.look.tui.requestRender();
    screen.draw();
    expect(running()).toBe(0);
  });
});
