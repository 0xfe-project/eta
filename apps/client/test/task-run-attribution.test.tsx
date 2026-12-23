import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/task-run-attribution.tsx";

/** The line that says a run failed, as it is drawn: who it is by, then its sentence. */
function failedLine(texts: string[]): string {
  return texts.find((text) => text.includes("This turn failed")) ?? "";
}

for (const skin of ["next", "legacy"] as const) {
  for (const scenario of ["today", "legacy"] as const) {
    test(`${skin} timeline on a ${scenario} host reads a failed run as the executor's, and a comment as its author's`, async () => {
      const app = await open(fixture, {
        width: 900,
        height: 900,
        locale: "en-US",
      });
      await app.waitFor("id:next-task-timeline");
      await app.press(`id:scenario-${scenario}`);
      await app.press(`id:switch-${skin}`);
      await app.waitFor(
        `id:${skin === "next" ? "next-task-timeline" : "legacy-timeline"}`,
      );

      const texts = app.texts();
      // Bo was assigned the task and ran it; Ada made it and commented last. The failed run is
      // Bo's, on a host that says so and on one that wrote the entry as the system's.
      expect(failedLine(texts)).toContain("Bo");
      expect(failedLine(texts)).not.toContain("Ada");
      // The comment keeps its own author.
      expect(texts).toContain("Ada");
      expect(texts).toContain("Any news on this?");
    });
  }
}
