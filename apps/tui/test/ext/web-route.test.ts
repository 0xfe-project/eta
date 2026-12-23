import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { WEB_PAGES, webAddress } from "../../src/ext/web/address";

const ROUTES = join(
  import.meta.dirname,
  "../../../client/src/shared/routes.ts",
);

function clientLocation(url: string): { page: string; conversation: string } {
  const source = readFileSync(ROUTES, "utf8").replace(
    /^import .* from "nsh";$/m,
    "",
  );
  const code = new Bun.Transpiler({ loader: "ts" })
    .transformSync(source)
    .replaceAll(/^export /gm, "");
  const workspaceLocation = runInNewContext(`${code}\nworkspaceLocation;`, {
    URL,
    platform: { os: "web" },
    UrlScheme: { url: () => url },
  }) as () => { page: string; conversation: string };
  return workspaceLocation();
}

const ORIGIN = "http://127.0.0.1:8787";

describe("web addresses, as the web page itself reads them", () => {
  it.each([
    ["tasks", "tasks"],
    ["automations", "routines"],
    ["usage", "usage"],
    ["settings", "settings"],
  ] as const)("opens the %s page", (name, page) => {
    expect(WEB_PAGES).toContain(name);
    expect(clientLocation(webAddress(ORIGIN, { page: name })).page).toBe(page);
  });

  it("opens the conversation it names, whatever its id holds", () => {
    const id = "c 1/?&#=é";
    const location = clientLocation(webAddress(ORIGIN, { conversation: id }));
    expect(location.page).toBe("chat");
    expect(location.conversation).toBe(id);
  });

  it("opens Captain's page", () => {
    expect(clientLocation(webAddress(ORIGIN, { captain: true })).page).toBe(
      "captain",
    );
  });

  it("opens the start page", () => {
    const location = clientLocation(webAddress(ORIGIN, { home: true }));
    expect(location.page).toBe("chat");
    expect(location.conversation).toBe("");
  });

  it("keeps the port and nothing else of the address the terminal reached", () => {
    expect(webAddress("https://box.example:4443", { page: "tasks" })).toBe(
      "https://box.example:4443/tasks",
    );
  });
});
