import { expect, open, test } from "nsh/test";
import { nextElevation, palette } from "../src/shared/theme";

const fixture = "./fixtures/task-stepper-timeline.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

const isTransparent = (color?: string | null) =>
  !color || color === "#00000000" || color === "transparent";

for (const scheme of ["light", "dark"] as const) {
  for (const ui of ["colorful", "minimalist"] as const) {
    test(`${ui} timeline groups consecutive activity into vertical stepper segments broken by comments (${scheme})`, async () => {
      const app = await open(fixture, {
        width: 400,
        height: 1200,
        locale: "en-US",
        colorScheme: scheme,
      });
      const pal = palette(scheme);
      const prefix = ui === "colorful" ? "next-task-" : "task-";

      if (ui === "minimalist") {
        await app.press("id:test-ui-minimalist");
        await app.waitFor("id:legacy-timeline");
      } else {
        await app.waitFor("id:next-task-timeline");
      }

      // 3 distinct stepper segments separated cleanly by user and agent comments
      const seg1 = `id:${prefix}stepper-u-e-status-1`;
      const seg2 = `id:${prefix}stepper-u-e-nudge`;
      const seg3 = `id:${prefix}stepper-e-failed`;
      const userComment = `id:${prefix}comment-c-user`;
      const agentComment = `id:${prefix}comment-c-agent`;

      for (const sel of [seg1, seg2, seg3, userComment, agentComment]) {
        await app.waitFor(sel);
      }
      const l1 = app.layout(seg1)!;
      const lc1 = app.layout(userComment)!;
      const l2 = app.layout(seg2)!;
      const lc2 = app.layout(agentComment)!;
      const l3 = app.layout(seg3)!;
      expect(lc1.y).toBeGreaterThanOrEqual(l1.y + l1.height - 0.5);
      expect(l2.y).toBeGreaterThanOrEqual(lc1.y + lc1.height - 0.5);
      expect(lc2.y).toBeGreaterThanOrEqual(l2.y + l2.height - 0.5);
      expect(l3.y).toBeGreaterThanOrEqual(lc2.y + lc2.height - 0.5);

      // Rail geometry (16px rail, 7x7 circular dots) and semantic colors
      const nodeIds = [
        "u-e-status-1",
        "e-art-1",
        "e-watch-parked",
        "e-watch-red",
        "e-dep-1",
        "u-e-nudge",
        "e-failed",
      ] as const;
      const baseRailX = app.layout(`id:${prefix}rail-u-e-status-1`)!.x;
      for (const id of nodeIds) {
        const rail = app.layout(`id:${prefix}rail-${id}`)!;
        const dot = app.layout(`id:${prefix}dot-${id}`)!;
        expect(Math.abs(rail.width - 16)).toBeLessThan(0.5);
        expect(Math.abs(rail.x - baseRailX)).toBeLessThan(0.5);
        expect(Math.abs(dot.width - 7)).toBeLessThan(0.5);
        expect(Math.abs(dot.height - 7)).toBeLessThan(0.5);
        const dotStyle = app.viewStyle(`id:${prefix}dot-${id}`);
        expect(dotStyle?.cornerRadii).toBeDefined();
        expect(dotStyle!.cornerRadii!.length).toBe(4);
        for (const r of dotStyle!.cornerRadii!) {
          expect(r).toBeGreaterThanOrEqual(3.5);
        }
      }

      // Hollow dots for collapsed groups; semantic dots for activity kinds
      for (const hollowId of ["u-e-status-1", "u-e-nudge"]) {
        const dotStyle = app.viewStyle(`id:${prefix}dot-${hollowId}`);
        expect(isTransparent(dotStyle?.backgroundColor)).toBe(true);
        // NSH 0.11 snaps CSS border widths to physical pixels: 1.5pt -> 1pt at 1x headless DPR.
        expect(dotStyle?.borderWidths).toEqual([1, 1, 1, 1]);
        expect(dotStyle?.borderColors).toEqual([
          rgbaHex(pal.muted),
          rgbaHex(pal.muted),
          rgbaHex(pal.muted),
          rgbaHex(pal.muted),
        ]);
      }
      expect(app.viewStyle(`id:${prefix}dot-e-art-1`)?.backgroundColor).toBe(
        rgbaHex(pal.blue),
      );
      expect(
        app.viewStyle(`id:${prefix}dot-e-watch-parked`)?.backgroundColor,
      ).toBe(rgbaHex(pal.warning));
      expect(
        app.viewStyle(`id:${prefix}dot-e-watch-red`)?.backgroundColor,
      ).toBe(rgbaHex(pal.red));
      expect(app.viewStyle(`id:${prefix}dot-e-dep-1`)?.backgroundColor).toBe(
        rgbaHex(pal.faint),
      );
      expect(app.viewStyle(`id:${prefix}dot-e-failed`)?.backgroundColor).toBe(
        rgbaHex(pal.red),
      );

      // Rail boundaries: transparent above first node and below last node of each segment
      expect(
        isTransparent(
          app.viewStyle(`id:${prefix}rail-top-u-e-status-1`)?.backgroundColor,
        ),
      ).toBe(true);
      expect(
        app.viewStyle(`id:${prefix}rail-bottom-u-e-status-1`)?.backgroundColor,
      ).toBe(rgbaHex(pal.border));
      expect(
        app.viewStyle(`id:${prefix}rail-top-e-art-1`)?.backgroundColor,
      ).toBe(rgbaHex(pal.border));
      expect(
        isTransparent(
          app.viewStyle(`id:${prefix}rail-bottom-e-dep-1`)?.backgroundColor,
        ),
      ).toBe(true);
      // Single-node Segment 3 has transparent top and bottom rails
      expect(
        isTransparent(
          app.viewStyle(`id:${prefix}rail-top-e-failed`)?.backgroundColor,
        ),
      ).toBe(true);
      expect(
        isTransparent(
          app.viewStyle(`id:${prefix}rail-bottom-e-failed`)?.backgroundColor,
        ),
      ).toBe(true);
      // Trailing collapsed group in Segment 2 starts with transparent top and ends transparent while collapsed
      expect(
        isTransparent(
          app.viewStyle(`id:${prefix}rail-top-u-e-nudge`)?.backgroundColor,
        ),
      ).toBe(true);
      expect(
        isTransparent(
          app.viewStyle(`id:${prefix}rail-bottom-u-e-nudge`)?.backgroundColor,
        ),
      ).toBe(true);

      // Single right-column alignment + quiet Execution log action underneath the watch line
      const watchRow = app.layout(`id:${prefix}event-e-watch-parked`)!;
      const logBtn = app.layout(`id:${prefix}event-log-e-watch-parked`)!;
      expect(logBtn.y).toBeGreaterThan(watchRow.y + 10);
      if (ui === "minimalist") {
        expect(Math.abs(logBtn.x - (baseRailX + 16 + 8))).toBeLessThan(0.5);
      } else {
        // Colorful button carries -4px horizontal hover padding so its label sits flush at baseRailX + 24
        expect(Math.abs(logBtn.x - (baseRailX + 16 + 8 - 4))).toBeLessThan(0.5);
      }

      // Zero gap between consecutive step rows in Segment 1
      const artRow = app.layout(`id:${prefix}event-e-art-1`)!;
      const depRow = app.layout(`id:${prefix}event-e-dep-1`)!;
      const watchRedRow = app.layout(`id:${prefix}event-e-watch-red`)!;
      expect(Math.abs(watchRow.y - (artRow.y + artRow.height))).toBeLessThan(
        0.5,
      );
      expect(
        Math.abs(watchRedRow.y - (watchRow.y + watchRow.height)),
      ).toBeLessThan(0.5);
      expect(
        Math.abs(depRow.y - (watchRedRow.y + watchRedRow.height)),
      ).toBeLessThan(0.5);

      // Expand Segment 1 leading collapsed group inline along the exact same rail
      await app.press(`id:${prefix}updates-toggle >> nth=0`);
      await app.waitFor(`id:${prefix}event-e-status-1`);
      await app.waitFor(`id:${prefix}event-e-title-1`);
      expect(
        Math.abs(app.layout(`id:${prefix}rail-e-status-1`)!.x - baseRailX),
      ).toBeLessThan(0.5);
      expect(
        Math.abs(app.layout(`id:${prefix}rail-e-title-1`)!.x - baseRailX),
      ).toBeLessThan(0.5);
      expect(
        app.viewStyle(`id:${prefix}rail-top-e-status-1`)?.backgroundColor,
      ).toBe(rgbaHex(pal.border));
      expect(
        app.viewStyle(`id:${prefix}rail-bottom-e-title-1`)?.backgroundColor,
      ).toBe(rgbaHex(pal.border));

      // Expand Segment 2 trailing collapsed group: toggle bottom rail activates, last expanded ends cleanly
      await app.press(`id:${prefix}updates-toggle >> nth=1`);
      await app.waitFor(`id:${prefix}event-e-nudge`);
      await app.waitFor(`id:${prefix}event-e-status-2`);
      await app.waitFor(`id:${prefix}event-e-done`);
      expect(
        app.viewStyle(`id:${prefix}rail-bottom-u-e-nudge`)?.backgroundColor,
      ).toBe(rgbaHex(pal.border));
      expect(
        app.viewStyle(`id:${prefix}rail-bottom-e-nudge`)?.backgroundColor,
      ).toBe(rgbaHex(pal.border));
      expect(
        isTransparent(
          app.viewStyle(`id:${prefix}rail-bottom-e-done`)?.backgroundColor,
        ),
      ).toBe(true);
      expect(
        Math.abs(app.layout(`id:${prefix}rail-e-done`)!.x - baseRailX),
      ).toBeLessThan(0.5);

      // Collapse Segment 2 again -> bottom rail returns transparent
      await app.press(`id:${prefix}updates-toggle >> nth=1`);
      await app.waitFor(`id:${prefix}event-e-done`, { state: "gone" });
      expect(
        isTransparent(
          app.viewStyle(`id:${prefix}rail-bottom-u-e-nudge`)?.backgroundColor,
        ),
      ).toBe(true);

      // Dual-UI token invariants
      if (ui === "colorful") {
        const el = nextElevation(pal);
        const bubble = "id:next-task-comment-bubble-c-user";
        expect(app.viewStyle(bubble)?.backgroundColor).toBe(
          rgbaHex(el.recessed),
        );
        await app.press("id:test-bubble-card");
        await app.waitUntil(
          () => app.viewStyle(bubble)?.backgroundColor === rgbaHex(el.card),
        );
        expect(app.viewStyle(bubble)?.backgroundColor).toBe(rgbaHex(el.card));
      } else {
        const toggleStyle = app.viewStyle("id:task-updates-toggle >> nth=0");
        const logStyle = app.viewStyle("id:task-event-log-e-watch-parked");
        expect(toggleStyle?.cornerRadii ?? null).toBeNull();
        expect(logStyle?.cornerRadii ?? null).toBeNull();
        expect(toggleStyle?.boxShadow ?? null).toBeNull();
        expect(logStyle?.boxShadow ?? null).toBeNull();
      }
    });
  }
}
