import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { TARGETS } from "../../apps/tui/scripts/native-platform";

const SCRIPTS = resolve(import.meta.dirname, "../install");
const WINDOWS = process.platform === "win32";
const scratch = mkdtempSync(join(tmpdir(), "eta-install-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Record<string, Buffer>;
interface Fake {
  tag: string;
  files?: Files;
  draft?: boolean;
  prerelease?: boolean;
  sums?: string;
  sumsName?: string;
}
interface Seen {
  path: string;
  authorization: string | undefined;
}
interface Served {
  releases?: Fake[];
  latest?: string;
  pageSize?: number;
  cut?: string;
  status?: number;
  assetsElsewhere?: "by redirect" | "by address";
}

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const terminalApp = (name: string, program: Buffer): Files => ({
  [`${name}.gz`]: gzipSync(program),
});
const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

async function listen(handler: Parameters<typeof createServer>[1]) {
  const server = createServer(handler);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function serve(served: Served) {
  const seen: Seen[] = [];
  const stored: { name: string; data: Buffer }[] = [];
  const elsewhere = await listen((request, response) => {
    seen.push({
      path: "elsewhere",
      authorization: request.headers.authorization,
    });
    response.end(stored[Number(request.url?.slice(1))]?.data);
  });
  let origin = "";
  const describeRelease = (release: Fake) => {
    const files = release.files ?? {};
    const sums =
      release.sums ??
      Object.entries(files)
        .map(([name, data]) => `${sha(data)}  ${name}\n`)
        .join("");
    const all = {
      ...files,
      [release.sumsName ?? "SHA256SUMS"]: Buffer.from(sums),
    };
    return {
      url: `${origin}/api/releases/1`,
      author: { login: "a", url: `${origin}/users/a` },
      tag_name: release.tag,
      name: release.tag,
      draft: release.draft ?? false,
      prerelease: release.prerelease ?? false,
      assets: Object.entries(all).map(([name, data]) => {
        const id = stored.push({ name, data }) - 1;
        return {
          url:
            served.assetsElsewhere === "by address"
              ? `${elsewhere}/${id}`
              : `${origin}/api/releases/assets/${id}`,
          name,
          uploader: { login: "a", url: `${origin}/users/a` },
          browser_download_url: `${origin}/nowhere/${name}`,
        };
      }),
      body: 'says "tag_name":"v99.0.0", "draft":false, "url":"x" "name":"eta"',
    };
  };
  origin = await listen((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    seen.push({
      path: url.pathname + url.search,
      authorization: request.headers.authorization,
    });
    if (served.status !== undefined) {
      response.writeHead(served.status).end("{}");
      return;
    }
    const releases = served.releases ?? [];
    const json = (value: unknown, headers: Record<string, string> = {}) => {
      if (value === undefined) response.writeHead(404).end("{}");
      else response.writeHead(200, headers).end(JSON.stringify(value));
    };
    const found = (tag: string | undefined) => {
      const release = releases.find((each) => each.tag === tag);
      return release && describeRelease(release);
    };
    const asset = /^\/api\/releases\/assets\/(\d+)$/.exec(url.pathname);
    if (asset) {
      const file = stored[Number(asset[1])]!;
      if (request.headers.accept !== "application/octet-stream") {
        json({ url: `${origin}${url.pathname}`, name: file.name });
      } else if (served.assetsElsewhere) {
        response.writeHead(302, { location: `${elsewhere}/${asset[1]}` }).end();
      } else if (served.cut === file.name) {
        response.writeHead(200, { "content-length": file.data.length });
        response.write(file.data.subarray(0, file.data.length / 2), () =>
          response.destroy(),
        );
      } else {
        response.end(file.data);
      }
    } else if (url.pathname === "/api/releases/latest") {
      json(found(served.latest));
    } else if (url.pathname.startsWith("/api/releases/tags/")) {
      json(found(url.pathname.split("/").at(-1)));
    } else if (url.pathname === "/api/releases") {
      const page = Number(url.searchParams.get("page") ?? "1");
      const size = served.pageSize ?? 100;
      const next = `<${origin}/api/releases?per_page=100&page=${page + 1}>; rel="next"`;
      json(
        releases.slice((page - 1) * size, page * size).map(describeRelease),
        page * size < releases.length ? { link: next } : {},
      );
    } else {
      json(undefined);
    }
  });
  return { api: `${origin}/api`, seen };
}

interface Installer {
  name: string;
  platform: string;
  exe: string;
  command: (version?: string, rc?: boolean) => [string, string[]];
  program: (says: string, mark?: string) => Buffer;
}

const stubs = join(scratch, "stubs");
const stub = (directory: string, name: string, body: string) => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(directory, name), 0o755);
};
stub(
  stubs,
  "uname",
  `case $1 in -s) echo "\${FAKE_OS:-Linux}" ;; -m) echo "\${FAKE_ARCH:-x86_64}" ;; esac`,
);

const WITH_STUBS =
  'PATH="$(cd "$STUBS" && pwd):$PATH"; export PATH; exec sh "$SCRIPT" "$@"';

const posix: Installer = {
  name: "install.sh",
  platform: "linux-x64",
  exe: "",
  command: (version, rc) => [
    "sh",
    [
      "-c",
      WITH_STUBS,
      "sh",
      ...(rc ? ["--rc"] : []),
      ...(version ? ["--version", version] : []),
    ],
  ],
  program: (says, mark) =>
    Buffer.from(
      `#!/bin/sh\n${mark ? `echo ran >>'${mark}'\n` : ""}if [ "$1" = wait ]; then exec sleep 20; fi\necho "${says}"\n`,
    ),
};

const LINES = "\n--says--\n";
let speaker: Buffer | undefined;
/** One program that says what is written after its last LINES: compiling each one takes seconds. */
function compile(says: string, mark = ""): Buffer {
  if (!speaker) {
    const source = join(scratch, "speaker.cs");
    const out = join(scratch, "speaker.exe");
    writeFileSync(
      source,
      `using System; using System.IO; using System.Text;
class P { static void Main(string[] a) {
  string self = Encoding.GetEncoding(28591).GetString(File.ReadAllBytes(typeof(P).Assembly.Location));
  string[] lines = self.Substring(self.LastIndexOf("--says--")).Split('\\n');
  if (lines[2] != "") File.AppendAllText(Encoding.UTF8.GetString(Convert.FromBase64String(lines[2])), "ran");
  if (a.Length > 0 && a[0] == "wait") System.Threading.Thread.Sleep(20000);
  Console.WriteLine(lines[1]);
} }`,
    );
    execFileSync(
      join(
        process.env.WINDIR ?? "C:/Windows",
        "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
      ),
      ["-nologo", `-out:${out}`, source],
    );
    speaker = readFileSync(out);
  }
  const marking = Buffer.from(mark).toString("base64");
  return Buffer.concat([speaker, Buffer.from(`${LINES}${says}\n${marking}`)]);
}

const powershell = (shell: string): Installer => ({
  name: `install.ps1 (${shell})`,
  platform: "windows-x64",
  exe: ".exe",
  command: (version, rc) => [
    shell,
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(SCRIPTS, "install.ps1"),
      ...(rc ? ["-Rc"] : []),
      ...(version ? ["-Version", version] : []),
    ],
  ],
  program: compile,
});

/** Without it the first command of a line makes PowerShell 5.1 look through every module. */
const WITH_MODULES =
  "Import-Module Microsoft.PowerShell.Management, Microsoft.PowerShell.Utility";

const shells = WINDOWS ? ["powershell", "pwsh"] : [];
const installers: Installer[] = [posix, ...shells.map(powershell)];

function environment(home: string, extra: Record<string, string>) {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(?:gh_token|github_token|eta_|psmodulepath|\w+_proxy)/i.test(name))
      delete env[name];
  }
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    NO_PROXY: "127.0.0.1",
    ...(WINDOWS && {
      OS: "Windows_NT",
      PROCESSOR_ARCHITECTURE: "AMD64",
    }),
    STUBS: stubs,
    SCRIPT: join(SCRIPTS, "install.sh").replaceAll("\\", "/"),
    ...extra,
  };
}

async function execute(
  [command, args]: [string, string[]],
  env: NodeJS.ProcessEnv,
  input?: string,
) {
  const child = spawn(command, args, { env, cwd: scratch });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (err += chunk));
  child.stdin.end(input);
  const code = await new Promise<number | null>((done) =>
    child.on("close", done),
  );
  return { code, out, err, all: out + err };
}

const newHome = () => mkdtempSync(join(scratch, "home-"));

describe.runIf(WINDOWS)("the PowerShells install.ps1 is tested on", () => {
  it.each(shells)("%s is on this computer", { timeout: 60_000 }, (shell) => {
    const probe = spawnSync(shell, ["-NoProfile", "-Command", "exit 0"]);
    expect(probe.status).toBe(0);
  });
});

describe.each(installers)("$name", { timeout: 60_000 }, (installer) => {
  const { platform, exe, program } = installer;
  const tui = `eta-${platform}${exe}`;
  const host = `eta-host-${platform}${exe}`;
  const packed = `${tui}.gz`;
  const release = (version: string, more: Partial<Fake> = {}): Fake => ({
    tag: `v${version}`,
    files: {
      ...terminalApp(tui, program(`eta ${version}`)),
      [host]: program(`eta-host ${version} (abc)`),
    },
    ...more,
  });
  let current: Fake;
  beforeAll(() => {
    current = release("0.3.0");
  }, 60_000);

  const bin = (home: string) => join(home, ".eta", "bin");
  const read = (home: string, name: string) =>
    existsSync(join(bin(home), name + exe))
      ? readFileSync(join(bin(home), name + exe))
      : undefined;
  const put = (home: string, name: string, says: string) => {
    mkdirSync(bin(home), { recursive: true });
    writeFileSync(join(bin(home), name + exe), program(says));
    chmodSync(join(bin(home), name + exe), 0o755);
  };
  const listing = (home: string) => readdirSync(bin(home)).sort();

  async function install(
    served: Served,
    options: {
      home?: string;
      version?: string;
      rc?: boolean;
      env?: Record<string, string>;
    } = {},
  ) {
    const server = await serve({
      latest: "v0.3.0",
      releases: [current],
      ...served,
    });
    const home = options.home ?? newHome();
    const result = await execute(
      installer.command(options.version, options.rc),
      environment(home, { ETA_RELEASES_URL: server.api, ...options.env }),
    );
    return { ...result, home, seen: server.seen };
  }

  const installed = (home: string) => ({
    eta: read(home, "eta"),
    host: read(home, "eta-host"),
  });
  const oldEta = () => {
    const home = newHome();
    put(home, "eta", "eta 0.1.0");
    return home;
  };
  const expectUntouched = (home: string) => {
    expect(installed(home)).toEqual({
      eta: program("eta 0.1.0"),
      host: undefined,
    });
    expect(listing(home)).toEqual([`eta${exe}`]);
  };

  it("installs both files and only says how to reach them", async () => {
    const { code, out, home } = await install({});
    expect(code).toBe(0);
    expect(installed(home)).toEqual({
      eta: program("eta 0.3.0"),
      host: program("eta-host 0.3.0 (abc)"),
    });
    expect(listing(home)).toEqual([`eta-host${exe}`, `eta${exe}`].sort());
    expect(out).toContain("not on your PATH");
    expect(readdirSync(home).filter((name) => name !== "AppData")).toEqual([
      ".eta",
    ]);
  });

  it("takes the highest full host release, pages on, when the latest is the desktop app's", async () => {
    const releases = [
      { tag: "desktop-v9.0.0" },
      { tag: "desktop-v8.0.0" },
      release("0.11.0", { draft: true }),
      release("0.12.0", { prerelease: true }),
      release("0.13.0-rc.1"),
      release("0.9.0"),
      release("0.10.0"),
    ];
    const latest = "desktop-v9.0.0";
    const { code, home } = await install({ releases, latest, pageSize: 4 });
    expect(code).toBe(0);
    expect(read(home, "eta")).toEqual(program("eta 0.10.0"));
  });

  it("says so when there is no host release at all", async () => {
    const { code, err, home } = await install({
      releases: [{ tag: "desktop-v9.0.0" }],
      latest: "desktop-v9.0.0",
    });
    expect(code).toBe(1);
    expect(err).toContain("no host release");
    expect(installed(home)).toEqual({ eta: undefined, host: undefined });
  });

  const candidate = (version: string) => release(version, { prerelease: true });
  const desktop = { tag: "desktop-v9.0.0" };

  it("takes the highest release or candidate across pages with rc", async () => {
    const releases = [
      desktop,
      desktop,
      desktop,
      desktop,
      release("0.5.0", { draft: true }),
      candidate("0.4.0-rc.9"),
      candidate("0.4.0-rc.10"),
      release("0.3.0"),
    ];
    const { code, home } = await install(
      { releases, pageSize: 4 },
      { rc: true },
    );
    expect(code).toBe(0);
    expect(read(home, "eta")).toEqual(program("eta 0.4.0-rc.10"));
  });

  it("puts a full release above its candidates with rc", async () => {
    const releases = [
      candidate("1.2.0-rc.3"),
      release("1.2.0"),
      release("1.1.9"),
    ];
    const { code, home } = await install({ releases }, { rc: true });
    expect(code).toBe(0);
    expect(read(home, "eta")).toEqual(program("eta 1.2.0"));
  });

  it("leaves a newer candidate alone without rc", async () => {
    const releases = [desktop, candidate("0.4.0-rc.1"), release("0.3.0")];
    const { code, home } = await install({ releases, latest: desktop.tag });
    expect(code).toBe(0);
    expect(read(home, "eta")).toEqual(program("eta 0.3.0"));
  });

  it("refuses rc together with a version", async () => {
    const { code, all, home, seen } = await install(
      {},
      { rc: true, version: "0.3.0" },
    );
    expect(code).toBe(1);
    expect(all).toContain("usage");
    expect(seen).toEqual([]);
    expect(installed(home)).toEqual({ eta: undefined, host: undefined });
  });

  it("installs the version asked for", async () => {
    const { code, home } = await install(
      { releases: [current, release("0.4.0-rc.1", { prerelease: true })] },
      { version: "v0.4.0-rc.1" },
    );
    expect(code).toBe(0);
    expect(read(home, "eta")).toEqual(program("eta 0.4.0-rc.1"));
  });

  const listed = (name: string, data = current.files![name]!) =>
    `${sha(data)}  ${name}\n`;
  const published = (more: Partial<Fake>): Served => ({
    releases: [{ ...current, ...more }],
  });
  const broken: [string, () => Served, () => string][] = [
    [
      "a file does not match SHA256SUMS",
      () =>
        published({
          sums: listed(packed, Buffer.from("other")) + listed(host),
        }),
      () => "SHA256SUMS",
    ],
    [
      "SHA256SUMS does not list a file",
      () => published({ sums: listed(host) }),
      () => "SHA256SUMS",
    ],
    [
      "a download breaks off",
      () => ({ cut: host }),
      () => "could not download|does not match",
    ],
    [
      "the terminal app's download breaks off",
      () => ({ cut: packed }),
      () => "could not download|does not match",
    ],
    [
      "the downloaded eta does not run",
      () =>
        published({
          files: {
            ...current.files,
            ...terminalApp(tui, Buffer.from("not a program")),
          },
        }),
      () => "does not run",
    ],
    [
      "the compressed file is not one",
      () =>
        published({
          files: { ...current.files, [packed]: Buffer.from("not a gzip file") },
        }),
      () => `could not unpack ${packed}`,
    ],
    [
      "the compressed file was published cut short",
      () => {
        const whole = current.files![packed]!;
        const half = whole.subarray(0, whole.length / 2);
        return published({ files: { ...current.files, [packed]: half } });
      },
      () => `could not unpack ${packed}`,
    ],
    [
      "the compressed file lacks its last bytes",
      () => {
        const short = current.files![packed]!.subarray(0, -4);
        return published({ files: { ...current.files, [packed]: short } });
      },
      () => `could not unpack ${packed}`,
    ],
    [
      "eta-host does not match SHA256SUMS",
      () =>
        published({
          sums: listed(packed) + listed(host, Buffer.from("other")),
        }),
      () => `${host} does not match SHA256SUMS`,
    ],
    [
      "SHA256SUMS does not list eta-host",
      () => published({ sums: listed(packed) }),
      () => `${host} does not match SHA256SUMS`,
    ],
    [
      "the downloaded eta-host does not run",
      () =>
        published({
          files: { ...current.files, [host]: Buffer.from("not a program") },
        }),
      () => `${host} does not run`,
    ],
    [
      "the release has no terminal app",
      () => published({ files: { [host]: current.files![host]! } }),
      () => packed,
    ],
  ];

  it.each(broken)("changes nothing when %s", async (_, served, says) => {
    const { code, err, home } = await install(served(), { home: oldEta() });
    expect(code).toBe(1);
    expect(err).toMatch(new RegExp(says()));
    expectUntouched(home);
  });

  const marked = () => {
    const directory = mkdtempSync(join(scratch, "mark-"));
    const eta = join(directory, "eta").replaceAll("\\", "/");
    const etaHost = join(directory, "eta-host").replaceAll("\\", "/");
    return {
      marks: { [packed]: eta, [host]: etaHost },
      files: {
        ...terminalApp(tui, program("eta 0.3.0", eta)),
        [host]: program("eta-host 0.3.0 (abc)", etaHost),
      },
    };
  };

  it("runs both downloads once SHA256SUMS vouches for them", async () => {
    const { files, marks } = marked();
    const { code } = await install(published({ files }));
    expect(code).toBe(0);
    expect(Object.values(marks).map((mark) => existsSync(mark))).toEqual([
      true,
      true,
    ]);
  });

  it.each([
    ["eta", "lists another hash for"],
    ["eta", "does not list"],
    ["eta-host", "lists another hash for"],
    ["eta-host", "does not list"],
  ])("never runs an %s that SHA256SUMS %s", async (which, how) => {
    const { files, marks } = marked();
    const target = which === "eta" ? packed : host;
    const sums = Object.entries(files)
      .map(([name, data]) => {
        if (name !== target) return listed(name, data);
        return how === "does not list"
          ? ""
          : listed(name, Buffer.from("other"));
      })
      .join("");
    const { code, home } = await install(published({ files, sums }), {
      home: oldEta(),
    });
    expect(code).toBe(1);
    expect(existsSync(marks[target]!)).toBe(false);
    expectUntouched(home);
  });

  it("fails when the directory cannot be made", async () => {
    const home = newHome();
    writeFileSync(join(home, ".eta"), "a file");
    const { code, seen } = await install({}, { home });
    expect(code).toBe(1);
    expect(seen).toEqual([]);
  });

  it("replaces eta and leaves a host of the same version, without downloading it", async () => {
    const home = oldEta();
    put(home, "eta-host", "eta-host 0.3.0 (other)");
    const sums = listed(packed);
    const files = { [packed]: current.files![packed]! };
    const { code, out } = await install(
      { releases: [{ tag: "v0.3.0", files, sums }] },
      { home },
    );
    expect(code).toBe(0);
    expect(installed(home)).toEqual({
      eta: program("eta 0.3.0"),
      host: program("eta-host 0.3.0 (other)"),
    });
    expect(out).not.toContain("eta-host upgrade");
  });

  it.each([
    ["of another version", "eta-host upgrade"],
    ["that does not run", "delete"],
  ])("leaves a host %s and says what to do", async (which, advice) => {
    const home = oldEta();
    if (which === "of another version")
      put(home, "eta-host", "eta-host 0.2.0 (old)");
    else writeFileSync(join(bin(home), `eta-host${exe}`), "broken");
    const before = read(home, "eta-host");
    const { code, all } = await install({}, { home });
    expect(code).toBe(0);
    expect(installed(home)).toEqual({
      eta: program("eta 0.3.0"),
      host: before,
    });
    expect(all).toContain(advice);
  });

  it("copes with an eta that is running", async () => {
    const home = oldEta();
    const path = join(bin(home), `eta${exe}`);
    const running =
      exe === ""
        ? spawn("sh", [path, "wait"], { stdio: "ignore" })
        : spawn(path, ["wait"], { stdio: "ignore" });
    const stopped = new Promise((done) => running.on("close", done));
    try {
      await new Promise((done) => setTimeout(done, 500));
      const { code } = await install({}, { home });
      expect(code).toBe(0);
      expect(read(home, "eta")).toEqual(program("eta 0.3.0"));
    } finally {
      running.kill();
      await stopped;
    }
    expect((await install({}, { home })).code).toBe(0);
    expect(listing(home)).toEqual([`eta-host${exe}`, `eta${exe}`].sort());
  });

  it.each(["by redirect", "by address"] as const)(
    "sends a server's token to it alone, not to assets elsewhere %s",
    async (assetsElsewhere) => {
      const { code, seen } = await install(
        { assetsElsewhere },
        {
          env: {
            ETA_RELEASES_TOKEN: "sesame",
            GH_TOKEN: "github-secret",
          },
        },
      );
      expect(code).toBe(0);
      const own = seen.filter((each) => each.path !== "elsewhere");
      const redirected = seen.filter((each) => each.path === "elsewhere");
      expect(new Set(own.map((each) => each.authorization))).toEqual(
        new Set(["Bearer sesame"]),
      );
      expect(redirected.length).toBe(3);
      expect(redirected.every((each) => each.authorization === undefined)).toBe(
        true,
      );
    },
  );

  const secrets: Record<string, string>[] = [
    { ETA_RELEASES_TOKEN: "sesame" },
    { ETA_RELEASES_TOKEN: "se same" },
    { ETA_RELEASES_URL: "https://me:sesame@example.invalid/api" },
  ];
  it.each(secrets)("keeps a secret out of what it says: %o", async (env) => {
    const { code, all } = await install({ status: 401 }, { env });
    expect(code).toBe(1);
    expect(all).not.toMatch(/se ?same/);
  });
});

const releaseWorkflow = readFileSync(
  resolve(SCRIPTS, "../../.github/workflows/release.yml"),
  "utf8",
).replaceAll("\r\n", "\n");

function workflowText(pattern: RegExp): string {
  const found = pattern.exec(releaseWorkflow)?.[1];
  if (found === undefined)
    throw new Error(`release.yml no longer has ${pattern.source}`);
  return found;
}

function releaseUploads() {
  const templates = {
    $ASSET: workflowText(/\n +ASSET: (.+)\n/),
    $TUI: workflowText(/\n +TUI: (.+)\n/),
  };
  const uploaded = [
    ...workflowText(/\n +files=\((.+)\)\n/).matchAll(/"(.+?)"/g),
  ];
  const matrix = releaseWorkflow.matchAll(
    /- platform: (\S+)\n +runner: \S+(?:\n +exe: (\S+))?/g,
  );
  return [...matrix].map(([, platform = "", exe = ""]) => {
    const filled = (text: string) =>
      text
        .replace(
          /\$ASSET|\$TUI/,
          (name) => templates[name as "$ASSET" | "$TUI"],
        )
        .replace(/\$\{\{ matrix\.platform \}\}/g, platform)
        .replace(/\$\{\{ matrix\.exe \}\}/g, exe);
    return {
      platform,
      terminalApp: filled("$TUI"),
      files: uploaded.map(([, name = ""]) => filled(name)),
    };
  });
}

describe("the files a release uploads", { timeout: 60_000 }, () => {
  const uploads = releaseUploads();
  const sumsName = workflowText(/sha256sum eta-\* \| tee (\S+)/);

  it("has one terminal app for each build target", () => {
    expect(uploads.map((each) => `${each.terminalApp}.gz`).sort()).toEqual(
      TARGETS.map((each) => `${each.file}.gz`).sort(),
    );
    for (const each of uploads)
      expect(each.files).toContain(`${each.terminalApp}.gz`);
    expect(releaseWorkflow).toContain(
      `gh release upload "$TAG" ${sumsName} --clobber`,
    );
  });

  const unames: Record<string, Record<string, string>> = {
    "linux-x64": { FAKE_OS: "Linux", FAKE_ARCH: "x86_64" },
    "darwin-arm64": { FAKE_OS: "Darwin", FAKE_ARCH: "arm64" },
    "windows-x64": {},
  };
  const installing = installers.flatMap((installer) =>
    uploads
      .filter(
        (each) =>
          (each.platform === "windows-x64") === (installer.exe === ".exe"),
      )
      .map((each) => [installer.name, each.platform, installer] as const),
  );

  it.each(installing)(
    "are what %s asks for on %s",
    async (_name, platform, installer) => {
      const files = Object.fromEntries(
        uploads
          .flatMap((each) => each.files)
          .filter((name) => name.startsWith("eta-"))
          .map((name) => {
            const isTerminalApp = name.endsWith(".gz");
            const program = installer.program(
              isTerminalApp ? "eta 0.3.0" : "eta-host 0.3.0 (abc)",
            );
            return [name, isTerminalApp ? gzipSync(program) : program];
          }),
      );
      const server = await serve({
        latest: "v0.3.0",
        releases: [{ tag: "v0.3.0", files, sumsName }],
      });
      const home = newHome();
      const { code, err } = await execute(
        installer.command(),
        environment(home, {
          ETA_RELEASES_URL: server.api,
          ...unames[platform],
        }),
      );
      expect(err).toBe("");
      expect(code).toBe(0);
      expect(readdirSync(join(home, ".eta", "bin")).sort()).toEqual(
        [`eta${installer.exe}`, `eta-host${installer.exe}`].sort(),
      );
    },
  );
});

describe("install.sh only", { timeout: 60_000 }, () => {
  const run = (
    home: string,
    env: Record<string, string>,
    args: string[] = [],
  ) =>
    execute(["sh", ["-c", WITH_STUBS, "sh", ...args]], environment(home, env));

  it("leaves eta as it was when the new one cannot be moved in", async () => {
    const failing = join(scratch, "failing-mv");
    stub(
      failing,
      "uname",
      "case $1 in -s) echo Linux ;; *) echo x86_64 ;; esac",
    );
    stub(
      failing,
      "mv",
      'case "$*" in */eta) echo "mv: No space left on device" >&2; exit 1 ;; esac\nexec /bin/mv "$@"',
    );
    const home = newHome();
    mkdirSync(join(home, ".eta/bin"), { recursive: true });
    writeFileSync(join(home, ".eta/bin/eta"), "old");
    const files = {
      ...terminalApp("eta-linux-x64", posix.program("eta 0.3.0")),
      "eta-host-linux-x64": posix.program("eta-host 0.3.0 (abc)"),
    };
    const server = await serve({
      latest: "v0.3.0",
      releases: [{ tag: "v0.3.0", files }],
    });
    const { code } = await run(home, {
      ETA_RELEASES_URL: server.api,
      STUBS: failing,
    });
    expect(code).toBe(1);
    expect(readFileSync(join(home, ".eta/bin/eta"), "utf8")).toBe("old");
    expect(readdirSync(join(home, ".eta/bin")).sort()).toEqual([
      "eta",
      "eta-host",
    ]);
  });

  it("says what is missing, and asks for nothing, without gzip", async () => {
    const bare = join(scratch, "without-gzip");
    stub(bare, "uname", "case $1 in -s) echo Linux ;; *) echo x86_64 ;; esac");
    const home = newHome();
    const server = await serve({ releases: [] });
    const onlyStubs =
      'sh=$(command -v sh); PATH="$(cd "$STUBS" && pwd)"; export PATH; exec "$sh" "$SCRIPT"';
    const { code, err } = await execute(
      ["sh", ["-c", onlyStubs]],
      environment(home, { ETA_RELEASES_URL: server.api, STUBS: bare }),
    );
    expect(code).toBe(1);
    expect(err).toContain("gzip is not installed");
    expect(server.seen).toEqual([]);
    expect(readdirSync(home)).toEqual([]);
  });

  it("asks github.com by default, with the token on stdin and not in the arguments", async () => {
    const spy = join(scratch, "spy-curl");
    stub(spy, "uname", "case $1 in -s) echo Darwin ;; *) echo arm64 ;; esac");
    stub(spy, "curl", 'echo "$@" >>"$SPY/args"; cat >>"$SPY/stdin"; exit 7');
    const { code, all } = await run(newHome(), {
      STUBS: spy,
      SPY: spy.replaceAll("\\", "/"),
      GH_TOKEN: "github-secret",
      ETA_RELEASES_TOKEN: "sesame",
    });
    expect(code).toBe(1);
    const args = readFileSync(join(spy, "args"), "utf8");
    expect(args).toContain(
      "https://api.github.com/repos/0xfe-project/eta/releases/latest",
    );
    expect(args + all).not.toContain("github-secret");
    expect(readFileSync(join(spy, "stdin"), "utf8")).toContain(
      "Authorization: Bearer github-secret",
    );
  });

  it("installs nowhere when HOME is empty", async () => {
    const { code, err } = await execute(
      ["sh", ["-c", `HOME=; export HOME; ${WITH_STUBS}`, "sh"]],
      environment(newHome(), { ETA_RELEASES_URL: "http://127.0.0.1:1/api" }),
    );
    expect(code).toBe(1);
    expect(err).toContain("HOME");
  });

  it("names the builds there are for a platform without one", async () => {
    const { code, err } = await run(newHome(), { FAKE_ARCH: "aarch64" });
    expect(code).toBe(1);
    expect(err).toContain("linux-x64");
  });

  it("runs when piped into sh", async () => {
    const server = await serve({ releases: [] });
    const { code, err } = await execute(
      ["sh", ["-s", "--", "--version", "7.0.0"]],
      environment(newHome(), { ETA_RELEASES_URL: server.api }),
      readFileSync(join(SCRIPTS, "install.sh"), "utf8"),
    );
    expect(server.seen.map((each) => each.path)).toEqual(
      WINDOWS ? [] : ["/api/releases/tags/v7.0.0"],
    );
    expect(code).toBe(1);
    expect(err).toContain(WINDOWS ? "install.ps1" : "404");
  });
});

describe.each(shells)("install.ps1 (%s) only", { timeout: 60_000 }, (shell) => {
  const NEW_FILE_HELD_OPEN = `
    function Test-Path {
      param([string]$LiteralPath)
      if ($LiteralPath -like '*\\eta.exe') {
        $work = Get-ChildItem -LiteralPath (Split-Path $LiteralPath) -Directory -Force -Filter '.install.*'
        $global:held = [IO.File]::Open((Join-Path $work.FullName 'eta-windows-x64.exe'), 'Open', 'Read', 'Read')
      }
      Microsoft.PowerShell.Management\\Test-Path -LiteralPath $LiteralPath
    }
    function Remove-Item {
      if ($global:held) { $global:held.Dispose() }
      Microsoft.PowerShell.Management\\Remove-Item @args
    }`;
  const DIES_AS_THE_NEW_FILE_IS_MOVED_IN = `
    function Move-Item {
      param([string]$LiteralPath, [string]$Destination)
      if ($LiteralPath -like '*eta-windows-x64.exe') { [Environment]::Exit(7) }
      Microsoft.PowerShell.Management\\Move-Item -LiteralPath $LiteralPath -Destination $Destination
    }`;
  const REPLACE_STOPS_HALF_WAY = `
    Add-Type 'public static class HalfWay { public static void Replace(string from, string to, string backup) { System.IO.File.Move(to, backup); throw new System.IO.IOException("stopped half way"); } }'`;

  async function overOldEta(
    prelude: string,
    rewrite: (script: string) => string = (script) => script,
    prepare: (eta: string) => void = () => {},
  ) {
    const files = {
      ...terminalApp("eta-windows-x64.exe", compile("eta 0.3.0")),
      "eta-host-windows-x64.exe": compile("eta-host 0.3.0 (abc)"),
    };
    const server = await serve({
      latest: "v0.3.0",
      releases: [{ tag: "v0.3.0", files }],
    });
    const home = newHome();
    const bin = join(home, ".eta", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "eta.exe"), "old");
    prepare(join(bin, "eta.exe"));
    const script = join(home, "install.ps1");
    writeFileSync(
      script,
      rewrite(readFileSync(join(SCRIPTS, "install.ps1"), "utf8")),
    );
    const quoted = script.replaceAll("'", "''");
    const result = await execute(
      [
        shell,
        [
          "-NoProfile",
          "-Command",
          `${WITH_MODULES}\n${prelude}\ntry { & ([scriptblock]::Create((Get-Content -Raw '${quoted}'))) } catch { [Console]::Error.WriteLine("$_"); exit 1 }`,
        ],
      ],
      environment(home, { ETA_RELEASES_URL: server.api }),
    );
    return { ...result, bin };
  }

  const expectOldKept = ({
    code,
    err,
    bin,
  }: Awaited<ReturnType<typeof overOldEta>>) => {
    expect(code).toBe(1);
    expect(readdirSync(bin).sort()).toEqual(["eta-host.exe", "eta.exe"]);
    expect(readFileSync(join(bin, "eta.exe"), "utf8")).toBe("old");
    expect(err).toMatch(/could not replace .*eta\.exe: \S/);
    expect(err).not.toMatch(/close every running eta/i);
  };

  it("keeps the old eta when the new one cannot be moved in, and says why", async () => {
    expectOldKept(await overOldEta(NEW_FILE_HELD_OPEN));
  });

  it("puts the old eta back when the replace stops with it already renamed", async () => {
    expectOldKept(
      await overOldEta(REPLACE_STOPS_HALF_WAY, (script) => {
        expect(script).toContain("[IO.File]::Replace(");
        return script.replace("[IO.File]::Replace(", "[HalfWay]::Replace(");
      }),
    );
  });

  it("replaces a read-only eta", async () => {
    const { code, bin } = await overOldEta("", undefined, (eta) =>
      chmodSync(eta, 0o444),
    );
    expect(code).toBe(0);
    expect(readFileSync(join(bin, "eta.exe"))).toEqual(compile("eta 0.3.0"));
  });

  it("does not hand the old eta's downloaded-from-the-web mark to the new one", async () => {
    const mark = "[ZoneTransfer]\r\nZoneId=3\r\n";
    const { code, bin } = await overOldEta("", undefined, (eta) =>
      writeFileSync(`${eta}:Zone.Identifier`, mark),
    );
    expect(code).toBe(0);
    expect(existsSync(join(bin, "eta.exe:Zone.Identifier"))).toBe(false);
  });

  it("never leaves the directory without an eta.exe, even if the process dies", async () => {
    const { bin, code } = await overOldEta(
      DIES_AS_THE_NEW_FILE_IS_MOVED_IN,
      (script) =>
        script.replace(
          "[IO.File]::Replace(",
          "[Environment]::Exit(7); [IO.File]::Replace(",
        ),
    );
    expect(code).toBe(7);
    expect(readFileSync(join(bin, "eta.exe"), "utf8")).toBe("old");
  });
});

describe.runIf(WINDOWS)(
  "install.ps1 piped into iex",
  { timeout: 60_000 },
  () => {
    it("fails without ending the session it runs in", async () => {
      const server = await serve({ releases: [] });
      const script = join(SCRIPTS, "install.ps1").replaceAll("'", "''");
      const { out, err } = await execute(
        [
          "powershell",
          [
            "-NoProfile",
            "-Command",
            `${WITH_MODULES}; try { Get-Content -Raw '${script}' | iex } catch { "caught $_" }; "preference $ErrorActionPreference"`,
          ],
        ],
        environment(newHome(), { ETA_RELEASES_URL: server.api }),
      );
      expect(out + err).toContain("caught");
      expect(out).toContain("preference Continue");
      expect(server.seen.map((each) => each.path)).toEqual([
        "/api/releases/latest",
        "/api/releases?per_page=100",
      ]);
    });

    it("takes -Rc in the one-line form the docs give", async () => {
      const files = {
        ...terminalApp("eta-windows-x64.exe", compile("eta 0.4.0-rc.1")),
        "eta-host-windows-x64.exe": compile("eta-host 0.4.0-rc.1 (abc)"),
      };
      const server = await serve({
        releases: [{ tag: "v0.4.0-rc.1", prerelease: true, files }],
      });
      const script = join(SCRIPTS, "install.ps1").replaceAll("'", "''");
      const { out } = await execute(
        [
          "powershell",
          [
            "-NoProfile",
            "-Command",
            `${WITH_MODULES}; & ([scriptblock]::Create((Get-Content -Raw '${script}'))) -Rc`,
          ],
        ],
        environment(newHome(), { ETA_RELEASES_URL: server.api }),
      );
      expect(out).toContain("Installed eta 0.4.0-rc.1");
    });
  },
);
