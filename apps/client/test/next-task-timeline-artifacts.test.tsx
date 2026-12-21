import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { nextElevation, palette } from "../src/shared/theme";

const fixture = "./fixtures/next-task-timeline-artifacts.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

function browserModules(openedWith: Array<[string, string]>) {
  return {
    "nsh-browsers": {
      listBrowsers: [
        {
          id: "safari-stable",
          name: "Safari",
          channel: "stable",
          isDefault: true,
        },
        { id: "zen-stable", name: "Zen", channel: "stable", isDefault: false },
      ],
      openUrlWith: (url: string, id: string) => {
        openedWith.push([url, id]);
      },
    },
  };
}

const inside = (inner: ViewLayout, outer: ViewLayout) =>
  inner.x >= outer.x - 0.5 &&
  inner.y >= outer.y - 0.5 &&
  inner.x + inner.width <= outer.x + outer.width + 0.5 &&
  inner.y + inner.height <= outer.y + outer.height + 0.5;

const artifactRows = [
  "id:next-task-event-ev-art-spec",
  "id:next-task-event-ev-art-notes",
  "id:next-task-event-ev-art-gone",
] as const;

for (const scheme of ["light", "dark"] as const) {
  for (const mode of ["compact", "pane"] as const) {
    test(`artifact events read as plain activity lines, not boxed cards (${mode}, ${scheme})`, async () => {
      const app = await open(fixture, {
        platform: "macos",
        width: 640,
        height: 900,
        locale: "en-US",
        colorScheme: scheme,
      });
      await app.press(`id:test-mode-${mode}`);
      await app.waitFor("id:next-task-event-ev-dep");
      for (const row of artifactRows) await app.waitFor(row);

      // Each artifact event is the same row as a dependency event: same style, no fill, no box.
      const lineStyle = app.viewStyle("id:next-task-event-ev-dep");
      for (const row of artifactRows) {
        expect(app.viewStyle(row)).toEqual(lineStyle);
        expect(app.viewStyle(row)?.backgroundColor ?? null).toBeNull();
      }
      const dep = app.layout("id:next-task-event-ev-dep")!;
      for (const row of artifactRows)
        expect(Math.abs(app.layout(row)!.x - dep.x)).toBeLessThan(0.5);
      if (mode === "pane") {
        // With room for one line, every activity line is one caption line tall.
        for (const row of artifactRows)
          expect(Math.abs(app.layout(row)!.height - dep.height)).toBeLessThan(
            0.5,
          );
      }

      // The clickable artifact title sits inline in its line, unfilled at rest.
      for (const id of ["art-spec", "art-notes"]) {
        const link = `id:next-task-artifact-${id}`;
        expect(app.shows(link)).toBe(true);
        expect(
          inside(app.layout(link)!, app.layout(`id:next-task-event-ev-${id}`)!),
        ).toBe(true);
        expect(app.viewStyle(link)?.backgroundColor ?? null).toBeNull();
      }
      const joined = app.texts().join("\n");
      for (const shown of ["Ada", "v2", "v3", "v1"])
        expect(joined).toContain(shown);
      expect(app.shows("label:Open artifact “Design spec”")).toBe(true);

      // A deleted artifact keeps its line and its note, and is not clickable.
      await app.waitFor("id:next-task-artifact-deleted-ev-art-gone");
      expect(app.shows("id:next-task-artifact-art-gone")).toBe(false);
      expect(joined).toContain("published artifact “Old draft”");

      // User comment bubble switches cleanly between default "surface" (pane) and "card" (compact rail).
      const pal = palette(scheme);
      const el = nextElevation(pal);
      const bubble = app.viewStyle(
        "id:next-task-comment-bubble-ev-comment-user",
      );
      if (mode === "pane") {
        expect(bubble?.backgroundColor).toBe(rgbaHex(el.recessed));
        expect(bubble?.backgroundColor).not.toBe(rgbaHex(pal.canvas));
      } else {
        expect(bubble?.backgroundColor).toBe(rgbaHex(el.card));
        expect(bubble?.backgroundColor).not.toBe(rgbaHex(el.recessed));
      }
    });
  }

  test(`artifact title opens the preview at its version, calm hover (${scheme})`, async () => {
    const pal = palette(scheme);
    const app = await open(fixture, {
      platform: "macos",
      width: 640,
      height: 900,
      locale: "en-US",
      colorScheme: scheme,
    });
    const link = "id:next-task-artifact-art-spec";
    await app.waitFor(link);

    const tracked = [
      link,
      "id:next-task-event-ev-art-spec",
      "id:next-task-event-ev-art-notes",
      "id:next-task-event-ev-dep",
    ];
    const before = Object.fromEntries(tracked.map((s) => [s, app.layout(s)!]));
    await app.hover(link);
    expect(app.viewStyle(link)?.backgroundColor).toBe(
      rgbaHex(pal.selectedSoft),
    );
    for (const [s, b] of Object.entries(before)) {
      const a = app.layout(s)!;
      expect(Math.abs(a.x - b.x)).toBeLessThan(0.5);
      expect(Math.abs(a.y - b.y)).toBeLessThan(0.5);
      expect(Math.abs(a.width - b.width)).toBeLessThan(0.5);
      expect(Math.abs(a.height - b.height)).toBeLessThan(0.5);
    }

    await app.press(link);
    await app.waitFor("text:previews:art-spec:Design spec:2");
    await app.waitFor("id:next-artifact-preview-modal");
    await app.press("label:Close");
    await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

    await app.press("id:next-task-artifact-art-notes");
    await app.waitFor(
      "text:previews:art-spec:Design spec:2|art-notes:Release notes:3",
    );
    await app.waitFor("id:next-artifact-preview-modal");
  });

  test(`Option+click and right-click on an artifact title open it in a browser (${scheme})`, async () => {
    const openedWith: Array<[string, string]> = [];
    const app = await open(fixture, {
      platform: "macos",
      width: 640,
      height: 900,
      locale: "en-US",
      colorScheme: scheme,
      modules: browserModules(openedWith),
    });
    const link = "id:next-task-artifact-art-notes";
    await app.waitFor(link);

    await app.keyboard.down("alt");
    await app.press(link);
    await app.keyboard.up("alt");
    await app.waitUntil(() => app.menu() !== null);
    expect(app.menu()?.map((entry) => entry.label)).toEqual([
      "System default",
      "Safari · Default",
      "Zen",
    ]);
    expect(app.shows("id:next-artifact-preview-modal")).toBe(false);
    await app.chooseMenuItem("Zen");
    await app.waitUntil(() => openedWith.length === 1);
    expect(openedWith).toEqual([
      ["http://127.0.0.1:8787/preview/art-notes/v3", "zen-stable"],
    ]);

    await app.rightClick(link);
    await app.waitUntil(() => app.openedUrls().length === 1);
    expect(app.openedUrls()).toEqual([
      "http://127.0.0.1:8787/preview/art-notes/v3",
    ]);
    expect(app.shows("id:next-artifact-preview-modal")).toBe(false);
    expect(app.texts()).toContain("previews:");
  });
}
