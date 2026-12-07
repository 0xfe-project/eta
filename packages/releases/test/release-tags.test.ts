/**
 * The desktop app is released from the same repository under `desktop-v*` tags. A host takes only
 * `v*` ones, whatever GitHub calls the latest release.
 */
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "xmas:test";
import { isHostTag, newestHost, nextPage, Releases } from "../src/releases";

interface Listed {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  body?: string | null;
  html_url?: string;
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

/**
 * The API with `releases`, newest first, and `latest` as GitHub has it. The list comes in pages
 * of `per_page`, with a `Link` to the next as GitHub sends it, unless `paged` is false: then it is
 * a server that sends everything at once, whatever it is asked.
 */
async function fakeApi(releases: Listed[], latest?: string, paged = true) {
  const asked: string[] = [];
  let origin = "";
  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? "/", origin);
    const { pathname, search } = requestUrl;
    asked.push(pathname + search);
    if (pathname === "/repo/releases/latest") {
      const found = releases.find((release) => release.tag_name === latest);
      if (found === undefined) {
        response.writeHead(404).end("not found");
        return;
      }
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ ...found, assets: [] }));
      return;
    }
    if (pathname === "/repo/releases") {
      const all = releases.map((release) => ({ ...release, assets: [] }));
      if (!paged) {
        response
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify(all));
        return;
      }
      const query = requestUrl.searchParams;
      const size = Number(query.get("per_page") ?? 30);
      const page = Number(query.get("page") ?? 1);
      const nextParams = new URLSearchParams(requestUrl.search);
      nextParams.set("page", String(page + 1));
      const nextHref = `${origin}${pathname}?${nextParams.toString()}`;
      response
        .writeHead(200, {
          "content-type": "application/json",
          ...(page * size < all.length
            ? {
                link: `<${nextHref}>; rel="next", <${nextHref}>; rel="last"`,
              }
            : {}),
        })
        .end(JSON.stringify(all.slice((page - 1) * size, page * size)));
      return;
    }
    response.writeHead(404).end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${String(port)}`;
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    asked,
    releases: new Releases({
      upstream: `${origin}/repo`,
      token: () => Promise.resolve({}),
    }),
  };
}

describe("host tags", () => {
  it("are v and a version", () => {
    expect(isHostTag("v0.2.0")).toBe(true);
    expect(isHostTag("v0.2.0-rc.1")).toBe(true);
    expect(isHostTag("desktop-v0.2.0")).toBe(false);
    expect(isHostTag("v0.2")).toBe(false);
    expect(isHostTag("vnext")).toBe(false);
  });

  it("pick the highest published one that is not a pre-release", () => {
    expect(
      newestHost([
        { tag_name: "desktop-v9.0.0", assets: [] },
        { tag_name: "v0.10.0", draft: true, assets: [] },
        { tag_name: "v0.9.0-rc.1", assets: [] },
        { tag_name: "v0.3.0", prerelease: true, assets: [] },
        { tag_name: "v0.2.10", assets: [] },
        { tag_name: "v0.2.9", assets: [] },
      ])?.tag_name,
    ).toBe("v0.2.10");
    expect(newestHost([{ tag_name: "desktop-v1.0.0", assets: [] }])).toBe(
      undefined,
    );
  });
});

describe("the latest release", () => {
  it("is GitHub's latest when that is a host", async () => {
    const api = await fakeApi(
      [{ tag_name: "desktop-v0.2.0" }, { tag_name: "v0.3.0" }],
      "v0.3.0",
    );
    await expect(api.releases.latest()).resolves.toMatchObject({
      version: "0.3.0",
    });
    expect(api.asked).toEqual(["/repo/releases/latest"]);
  });

  it("carries what it says about itself, and where to read it in full", async () => {
    const page = "https://github.com/o/r/releases/tag/v0.3.0";
    const api = await fakeApi(
      [{ tag_name: "v0.3.0", body: "\n- Tasks as a board\n", html_url: page }],
      "v0.3.0",
    );
    await expect(api.releases.latest()).resolves.toEqual({
      version: "0.3.0",
      assets: [],
      notes: "- Tasks as a board",
      page,
    });
    // A release with nothing to say has no notes, not empty ones.
    const quiet = await fakeApi([{ tag_name: "v0.3.0", body: null }], "v0.3.0");
    expect(await quiet.releases.latest()).toEqual({
      version: "0.3.0",
      assets: [],
    });
  });

  it("is not a desktop release that took GitHub's latest", async () => {
    const api = await fakeApi(
      [
        { tag_name: "desktop-v0.2.0" },
        { tag_name: "v0.4.0-rc.1", prerelease: true },
        { tag_name: "v0.3.0" },
        { tag_name: "v0.2.0" },
      ],
      "desktop-v0.2.0",
    );
    await expect(api.releases.latest()).resolves.toMatchObject({
      version: "0.3.0",
    });
    expect(api.asked).toEqual([
      "/repo/releases/latest",
      "/repo/releases?per_page=100",
    ]);
  });

  it("is looked for in the list when GitHub has none", async () => {
    const api = await fakeApi([{ tag_name: "v0.1.0" }]);
    await expect(api.releases.latest()).resolves.toMatchObject({
      version: "0.1.0",
    });
  });

  it("does not exist where only the desktop app is released", async () => {
    const api = await fakeApi(
      [{ tag_name: "desktop-v0.1.0" }],
      "desktop-v0.1.0",
    );
    await expect(api.releases.latest()).rejects.toThrow(
      "has no host release (a v* tag)",
    );
  });
});

describe("the full-release channel", () => {
  it("does not take GitHub's latest when its tag has a -", async () => {
    // Someone unmarked a pre-release by hand: GitHub calls it the latest, and it is not.
    const api = await fakeApi(
      [
        { tag_name: "v0.4.0-rc.1" },
        { tag_name: "desktop-v0.3.0" },
        { tag_name: "v0.3.0" },
      ],
      "v0.4.0-rc.1",
    );
    await expect(api.releases.latest()).resolves.toMatchObject({
      version: "0.3.0",
    });
    expect(api.asked).toEqual([
      "/repo/releases/latest",
      "/repo/releases?per_page=100",
    ]);
  });

  it("does not take GitHub's latest when it is marked a pre-release", async () => {
    const api = await fakeApi(
      [{ tag_name: "v0.4.0", prerelease: true }, { tag_name: "v0.3.0" }],
      "v0.4.0",
    );
    await expect(api.releases.latest()).resolves.toMatchObject({
      version: "0.3.0",
    });
  });

  it("ignores pre-releases, drafts and the desktop app's releases", async () => {
    const api = await fakeApi([
      { tag_name: "desktop-v9.0.0" },
      { tag_name: "v0.5.0", draft: true },
      { tag_name: "v0.4.0-beta.2", prerelease: true },
      { tag_name: "v0.3.1" },
      { tag_name: "v0.3.0" },
    ]);
    await expect(
      api.releases.latest({ prerelease: false }),
    ).resolves.toMatchObject({
      version: "0.3.1",
    });
  });
});

describe("the pre-release channel", () => {
  const mixed = [
    { tag_name: "desktop-v9.0.0" },
    { tag_name: "desktop-v9.1.0-rc.1", prerelease: true },
    { tag_name: "v0.5.0", draft: true },
    { tag_name: "v0.5.0-rc.1", draft: true, prerelease: true },
    { tag_name: "v0.4.0-beta.2", prerelease: true },
    { tag_name: "v0.4.0-beta.10", prerelease: true },
    { tag_name: "v0.3.1" },
    { tag_name: "v0.3.0" },
  ];

  it("takes the highest published v*, pre-release or not, from the list", async () => {
    const api = await fakeApi(mixed, "v0.3.1");
    await expect(
      api.releases.latest({ prerelease: true }),
    ).resolves.toMatchObject({ version: "0.4.0-beta.10" });
    // GitHub's latest is never a pre-release: the list is the only place to look.
    expect(api.asked).toEqual(["/repo/releases?per_page=100"]);
  });

  it("goes to the full release once it is out, above its own candidates", async () => {
    const api = await fakeApi(
      [
        { tag_name: "v0.4.0" },
        { tag_name: "desktop-v1.0.0" },
        ...mixed,
        { tag_name: "v0.4.0-rc.1", prerelease: true },
      ],
      "v0.4.0",
    );
    await expect(
      api.releases.latest({ prerelease: true }),
    ).resolves.toMatchObject({ version: "0.4.0" });
  });

  it("takes a full release that is the highest", async () => {
    const api = await fakeApi([
      { tag_name: "v0.3.0-rc.2", prerelease: true },
      { tag_name: "v0.3.1" },
    ]);
    await expect(
      api.releases.latest({ prerelease: true }),
    ).resolves.toMatchObject({ version: "0.3.1" });
  });

  it("does not exist where there are only drafts and desktop releases", async () => {
    const api = await fakeApi([
      { tag_name: "desktop-v0.1.0" },
      { tag_name: "v0.2.0-rc.1", draft: true, prerelease: true },
    ]);
    await expect(api.releases.latest({ prerelease: true })).rejects.toThrow(
      "has no host release (a v* tag)",
    );
  });
});

describe("a list longer than a page", () => {
  /** `count` desktop releases, newest first: more of them than a page holds. */
  const desktop = (count: number, prerelease = false): Listed[] =>
    Array.from({ length: count }, (_, index) => ({
      tag_name: `desktop-v0.${String(count - index)}.0`,
      prerelease,
    }));

  it("finds the host release behind a page of desktop releases", async () => {
    const api = await fakeApi(
      [
        ...desktop(150),
        { tag_name: "v0.4.0-rc.1", prerelease: true },
        { tag_name: "v0.3.0" },
        { tag_name: "v0.2.0" },
      ],
      "desktop-v0.150.0",
    );
    await expect(api.releases.latest()).resolves.toMatchObject({
      version: "0.3.0",
    });
    expect(api.asked).toEqual([
      "/repo/releases/latest",
      "/repo/releases?per_page=100",
      "/repo/releases?per_page=100&page=2",
    ]);
  });

  it("does so on the pre-release channel too", async () => {
    const api = await fakeApi([
      ...desktop(120, true),
      { tag_name: "v0.4.0-rc.1", prerelease: true },
      { tag_name: "v0.3.0" },
    ]);
    await expect(
      api.releases.latest({ prerelease: true }),
    ).resolves.toMatchObject({ version: "0.4.0-rc.1" });
  });

  it("gives the app its host candidates from behind them", async () => {
    const api = await fakeApi([
      ...desktop(230),
      { tag_name: "v0.3.0" },
      { tag_name: "v0.2.0" },
    ]);
    expect((await api.releases.hosts()).map(({ version }) => version)).toEqual([
      "0.3.0",
      "0.2.0",
    ]);
    expect(api.asked.at(-1)).toBe("/repo/releases?per_page=100&page=3");
  });

  it("stops at the first page that has a host release", async () => {
    const api = await fakeApi([
      { tag_name: "v0.3.0" },
      ...desktop(150),
      { tag_name: "v0.2.0" },
    ]);
    await expect(api.releases.latest()).resolves.toMatchObject({
      version: "0.3.0",
    });
    expect(api.asked).toEqual([
      "/repo/releases/latest",
      "/repo/releases?per_page=100",
    ]);
  });

  it("says there is none once the list ends", async () => {
    const api = await fakeApi(desktop(250));
    await expect(api.releases.latest()).rejects.toThrow(
      "has no host release (a v* tag)",
    );
    expect(api.asked).toHaveLength(4);
  });

  it("is read once from a server that does not page", async () => {
    const api = await fakeApi(
      [...desktop(150), { tag_name: "v0.3.0" }],
      undefined,
      false,
    );
    await expect(api.releases.latest()).resolves.toMatchObject({
      version: "0.3.0",
    });
    expect(api.asked).toEqual([
      "/repo/releases/latest",
      "/repo/releases?per_page=100",
    ]);
  });
});

describe("the next page", () => {
  it("is the address GitHub's Link header names next", () => {
    const base = "https://api.github.com/repos/o/r/releases?per_page=100";
    expect(
      nextPage(
        '<https://api.github.com/repositories/1/releases?per_page=100&page=2>; rel="next", <https://api.github.com/repositories/1/releases?per_page=100&page=5>; rel="last"',
        base,
      ),
    ).toBe(
      "https://api.github.com/repositories/1/releases?per_page=100&page=2",
    );
    expect(
      nextPage(
        '<https://api.github.com/repositories/1/releases?page=1>; rel="prev"',
        base,
      ),
    ).toBe(undefined);
    expect(nextPage(null, base)).toBe(undefined);
  });
});
