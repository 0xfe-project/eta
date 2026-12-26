import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import web from "../../src/ext/web";
import { probeWebPage } from "../../src/ext/web/probe";
import { renderWithHost } from "../ext-support/render-with-host";
import { baseUrl, closedPort, testHost } from "../support/host";
import { tempDir } from "../support/temp";

async function builtPage(): Promise<string> {
  const dir = join(await tempDir("eta-tui-web-"), "dist");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "index.html"), "<!doctype html><title>x</title>");
  return dir;
}

describe("whether a real host serves the web page", () => {
  it.each([
    ["open", undefined],
    ["behind a token", "a-secret-token-of-the-test"],
  ])("tells a host with the page from one without, %s", async (_, token) => {
    const bare = await testHost(token === undefined ? {} : { token });
    const carrying = await testHost({
      ...(token === undefined ? {} : { token }),
      overrides: { webDir: await builtPage() },
    });
    await expect(probeWebPage(baseUrl(bare))).resolves.toBe("missing");
    await expect(probeWebPage(baseUrl(carrying))).resolves.toBe("page");
  });

  it("reports an address nothing answers on", async () => {
    await expect(
      probeWebPage(`http://127.0.0.1:${await closedPort()}`),
    ).resolves.toBe("unreachable");
  });

  it("explains a source host without the page, from the command line", async () => {
    const r = await renderWithHost({ extensions: [web] });
    await r.runCommand("/web tasks");
    await r.waitFor("serves no web page");
  });
});
