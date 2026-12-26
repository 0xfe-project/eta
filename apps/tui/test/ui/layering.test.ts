/** The interface's frame does not depend on the features drawn inside it. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const UI = path.resolve(import.meta.dirname, "../../src/ui");
const SHARED_COMPOSER = "shell/home.ts: ext/conversation/composer/editor";

function importsFromFeatures(): string[] {
  return readdirSync(UI, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) =>
      [
        ...readFileSync(path.join(UI, file), "utf8").matchAll(
          /from "(?:\.\.\/)+(ext\/[^"]+)"/g,
        ),
      ].map((match) => `${file.replaceAll("\\", "/")}: ${match[1]}`),
    );
}

describe("src/ui", () => {
  it("imports nothing from src/ext but the composer the home screen shares", () => {
    expect(
      [...new Set(importsFromFeatures())].filter(
        (found) => found !== SHARED_COMPOSER,
      ),
    ).toEqual([]);
  });
});
