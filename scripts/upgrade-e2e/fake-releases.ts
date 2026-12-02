/**
 * GitHub's release API over a directory of builds, as far as `eta-host upgrade` uses it:
 * `<root>/<version>/` is a release, `latest` the highest without a `-`, or what `<root>/latest`
 * says, and the list is all of them, newest first. An asset's address redirects to a signed one
 * that refuses a credential, like GitHub's.
 *
 *   bun scripts/upgrade-e2e/fake-releases.ts <builds> [port]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import process from "node:process";
import { order as semverOrder } from "xmas:semver";

const root = process.argv[2] ?? "builds";
const port = Number(process.argv[3] ?? 9900);

const versions = () => readdirSync(root).filter((name) => /^\d/.test(name));

function pinned(): string | undefined {
  const file = join(root, "latest");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : undefined;
}

const describe = (origin: string, version: string) => ({
  tag_name: `v${version}`,
  draft: false,
  prerelease: version.includes("-"),
  assets: readdirSync(join(root, version))
    .filter((name) => name === "SHA256SUMS" || name.startsWith("eta-host-"))
    .map((name) => ({
      name,
      url: `${origin}/repos/o/r/releases/assets/${version}/${name}`,
      browser_download_url: "unused",
    })),
});

const jsonResponse = (body: unknown): Response => Response.json(body);

const release = (origin: string, version: string): Response =>
  jsonResponse(describe(origin, version));

function handle(request: {
  url: string;
  headers: Record<string, string | string[] | undefined>;
}): Response {
  const host =
    typeof request.headers.host === "string"
      ? request.headers.host
      : `127.0.0.1:${String(port)}`;
  const { origin, pathname } = new URL(request.url, `http://${host}`);
  if (pathname.startsWith("/signed/")) {
    if (request.headers.authorization !== undefined)
      return new Response("a signed address refuses a credential", {
        status: 400,
      });
    const target = join(root, pathname.slice(8));
    if (!existsSync(target)) return new Response("Not Found", { status: 404 });
    return new Response(readFileSync(target));
  }
  if (pathname === "/repos/o/r/releases/latest") {
    const full = versions().filter((version) => !version.includes("-"));
    const version = pinned() ?? full.sort(semverOrder).at(-1);
    return version === undefined
      ? new Response("Not Found", { status: 404 })
      : release(origin, version);
  }
  if (pathname === "/repos/o/r/releases")
    return jsonResponse(
      versions()
        .sort(semverOrder)
        .reverse()
        .map((version) => describe(origin, version)),
    );
  const tag = /^\/repos\/o\/r\/releases\/tags\/v(.+)$/.exec(pathname)?.[1];
  if (tag !== undefined && existsSync(join(root, tag)))
    return release(origin, tag);
  const asset = /^\/repos\/o\/r\/releases\/assets\/(.+)$/.exec(pathname)?.[1];
  if (asset !== undefined)
    return new Response(null, {
      status: 302,
      headers: { location: `${origin}/signed/${asset}` },
    });
  return new Response("Not Found", { status: 404 });
}

const server = createServer((req, res) => {
  void (async () => {
    const response = handle({
      url: req.url ?? "/",
      headers: req.headers,
    });
    const outHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      outHeaders[key] = value;
    });
    res.writeHead(response.status, outHeaders);
    res.end(Buffer.from(await response.arrayBuffer()));
  })().catch((error) => {
    if (res.writableEnded) return;
    if (!res.headersSent) res.writeHead(500);
    res.end(error instanceof Error ? error.message : String(error));
  });
});
server.requestTimeout = 0;
server.listen(port, "127.0.0.1", () => {
  console.log(`fake releases of ${root} on ${port}`);
});
