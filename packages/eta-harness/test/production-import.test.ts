import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "xmas:test";

it.skipIf(process.platform === "win32")(
  "default harness import builds and loads no test code",
  () => {
    const output = execFileSync(
      "bun",
      [
        fileURLToPath(
          new URL("./production-import.smoke.mjs", import.meta.url),
        ),
      ],
      {
        encoding: "utf8",
      },
    );
    expect(output).toContain("Harness production import passed");
  },
);
