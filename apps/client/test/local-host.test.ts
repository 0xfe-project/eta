import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/local-host.tsx";
const a = "http://127.0.0.1:45001";
const b = "http://127.0.0.1:45002";

const paths = [
  [
    "macos",
    "/app data",
    `Library/Application Support/Jo's "team"`,
    `/app data/Library/Application Support/Jo's "team"`,
  ],
  [
    "windows",
    "C:\\App Data",
    "D:\\Eta Profiles\\O'Brien",
    "D:\\Eta Profiles\\O'Brien",
  ],
  [
    "windows",
    "\\\\files\\Team Share\\app",
    "profile B",
    "\\\\files\\Team Share\\app\\profile B",
  ],
  ["windows", "D:\\App Data", "D:profile B", "D:\\App Data\\profile B"],
  ["windows", "D:\\App Data", "\\profile B", "D:\\profile B"],
  ["windows", "C:\\App Data", "D:profile B", "D:\\profile B"],
  [
    "windows",
    "D:\\App Data",
    "\\\\files\\Team Share\\Jo's %ETA%",
    "\\\\files\\Team Share\\Jo's %ETA%",
  ],
] as const;

for (const [platform, cwd, selected, absolute] of paths) {
  test(`direct probe and start keep ${selected} from ${cwd} in one argv word`, async () => {
    const calls: string[][] = [];
    const name = platform === "windows" ? "eta-host.exe" : "eta-host";
    const app = await open(fixture, {
      platform,
      modules: {
        process: {
          default: { env: { ETA_DATA_DIR: selected }, dataDir: cwd },
          run: (exe: string, args: string[]) => {
            calls.push([exe, ...args]);
            // A is already running. A probe bound to the stopped B must start B instead.
            return {
              code: 0,
              stdout: JSON.stringify(
                args[0] === "--data-dir" ? null : { address: a },
              ),
              stderr: "",
            };
          },
          spawn: (exe: string, args: string[]) => {
            // Capture the NSH boundary; its synchronous native ChildProcess is not
            // transferable between the test engine and this app's engine.
            calls.push([exe, ...args]);
            return null;
          },
        },
      },
    });
    await app.waitUntil(() => calls.length === 2);
    expect(calls).toEqual([
      [name, "--data-dir", absolute, "running", "--connection"],
      [
        name,
        "--data-dir",
        absolute,
        "--desktop-owned",
        "--host",
        "127.0.0.1",
        "--port",
        "0",
      ],
    ]);
  });
}

for (const running of [true, false]) {
  test(`direct fallback refuses a legacy host with A ${running ? "running" : "stopped"}`, async () => {
    const calls: string[][] = [];
    const app = await open(fixture, {
      platform: "macos",
      modules: {
        process: {
          default: {
            env: { ETA_DATA_DIR: "/profile B" },
            dataDir: "/app data",
          },
          run: (name: string, args: string[]) => {
            calls.push([name, ...args]);
            return args[0] === "running"
              ? {
                  code: 0,
                  stdout: JSON.stringify(running ? { address: a } : null),
                  stderr: "",
                }
              : { code: 2, stdout: "", stderr: "unknown flag" };
          },
          spawn: (name: string, args: string[]) => {
            calls.push([name, ...args]);
            throw new Error("unexpected start");
          },
        },
      },
    });
    await app.waitFor("text:/supports --data-dir/");
    expect(calls).toEqual([
      ["eta-host", "--data-dir", "/profile B", "running", "--connection"],
    ]);
  });
}

for (const selected of [true, false]) {
  test(`direct fallback opens the running ${selected ? "selected" : "legacy default"} host`, async () => {
    const app = await open(fixture, {
      platform: "macos",
      modules: {
        process: {
          default: {
            env: selected ? { ETA_DATA_DIR: "/profile B" } : {},
            dataDir: "/app data",
          },
          run: (_exe: string, args: string[]) => ({
            code: 0,
            stdout: JSON.stringify({
              address:
                args[0] === "--data-dir" && args[1] === "/profile B" ? b : a,
            }),
            stderr: "",
          }),
        },
      },
    });
    await app.waitFor(`text:${selected ? b : a}`);
  });
}

test("direct start keeps the legacy argv when no profile is selected", async () => {
  const calls: string[][] = [];
  const app = await open(fixture, {
    platform: "macos",
    modules: {
      process: {
        default: { env: {} },
        run: (name: string, args: string[]) => {
          calls.push([name, ...args]);
          return { code: 0, stdout: "null", stderr: "" };
        },
        spawn: (name: string, args: string[]) => {
          calls.push([name, ...args]);
          return null;
        },
      },
    },
  });
  await app.waitUntil(() => calls.length === 2);
  expect(calls).toEqual([
    ["eta-host", "running", "--connection"],
    ["eta-host", "--host", "127.0.0.1", "--port", "0"],
  ]);
});

test("an explicitly empty selection never probes the default host", async () => {
  let probes = 0;
  const app = await open(fixture, {
    platform: "macos",
    modules: {
      process: {
        default: { env: { ETA_DATA_DIR: "   " } },
        run: () => {
          probes++;
          return {
            code: 0,
            stdout: JSON.stringify({ address: a }),
            stderr: "",
          };
        },
      },
    },
  });
  await app.waitFor("text:/ETA_DATA_DIR must not be empty/");
  expect(probes).toBe(0);
});
