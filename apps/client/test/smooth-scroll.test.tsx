import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/smooth-scroll.tsx";

function parseMetrics(texts: string[]) {
  const line = texts.find((t) => t.startsWith("outerY:")) ?? "";
  const match =
    /^outerY:(-?\d+) innerX:(-?\d+) innerY:(-?\d+) wheel:(-?\d+)$/.exec(line);
  return {
    outerY: match ? Number(match[1]) : -1,
    innerX: match ? Number(match[2]) : -1,
    innerY: match ? Number(match[3]) : -1,
    wheel: match ? Number(match[4]) : -1,
  };
}

for (const mode of ["smooth-scroll", "next-scroll", "list"] as const) {
  test(`Windows native smoothWheel keeps nested horizontal & vertical scroll isolated (${mode})`, async () => {
    const app = await open(fixture, {
      platform: "windows",
      width: 600,
      height: 500,
    });
    if (mode !== "smooth-scroll") {
      await app.press(`text:mode:${mode}`);
    }
    await app.waitFor("id:inner-h-scroll");

    // contentStyle padding is applied directly to the Scroll content container
    // without an extra Windows-only <View onWheel> wrapper.
    if (mode !== "list") {
      const outer = app.layout("id:outer-container")!;
      const child = app.layout("id:direct-content-child")!;
      expect(Math.round(child.x - outer.x)).toBe(10);
      expect(Math.round(child.y - outer.y)).toBe(12);
    }

    // Shift + horizontal wheel delta over an inner horizontal Scroll (as Windows
    // translates Shift + vertical mouse wheel in nsh-platform-windows) scrolls the
    // inner horizontal view and does NOT vertically scroll the outer container.
    await app.keyboard.down("shift");
    await app.wheel("id:inner-h-scroll", { x: 120, y: 0 });
    await app.keyboard.up("shift");
    const afterHoriz = parseMetrics(app.texts());
    expect(afterHoriz.innerX).toBeGreaterThan(0);
    expect(afterHoriz.outerY).toBe(0);

    // Vertical wheel over an inner nested Scroll scrolls only the inner Scroll
    // and must NOT bleed to the outer container via an observe-mode onWheel wrapper.
    await app.wheel("id:inner-v-scroll", { y: 120 });
    await app.wait(50);
    const afterInnerV = parseMetrics(app.texts());
    expect(afterInnerV.innerY).toBeGreaterThan(0);
    expect(afterInnerV.outerY).toBe(0);

    // Normal vertical wheel over the outer container still scrolls it vertically
    // (and forwards caller onWheel when provided).
    await app.wheel("id:outer-plain-area", { y: 120 });
    await app.wait(50);
    const afterOuterV = parseMetrics(app.texts());
    expect(afterOuterV.outerY).toBeGreaterThan(0);
    if (mode !== "list") {
      expect(afterOuterV.wheel).toBeGreaterThan(0);
    }
  });
}
