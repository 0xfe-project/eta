import process from "node:process";
import { getNativeClipboard } from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard } from "../../src/ui/clipboard";

vi.mock("@earendil-works/pi-tui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@earendil-works/pi-tui")>()),
  getNativeClipboard: vi.fn(),
}));

const native = vi.mocked(getNativeClipboard);
let set: string[] = [];
let out: string[] = [];

function helper(setText?: (text: string) => Promise<void>) {
  native.mockReturnValue({
    getText: async () => null,
    getImage: async () => null,
    ...(setText ? { setText } : {}),
  });
}

beforeEach(() => {
  set = [];
  out = [];
  vi.stubEnv("TMUX", "");
  vi.stubEnv("SSH_CONNECTION", "");
  vi.stubEnv("SSH_TTY", "");
  vi.spyOn(process.stdout, "write").mockImplementation((data) => {
    out.push(String(data));
    return true;
  });
  helper(async (text) => void set.push(text));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  native.mockReset();
});

const noTerminal = () =>
  vi.spyOn(process.stdout, "write").mockImplementation(() => {
    throw new Error("EPIPE");
  });

describe("copyToClipboard", () => {
  it("encodes the text as UTF-8 for OSC 52", async () => {
    await copyToClipboard("你好");
    expect(out).toEqual(["\u001B]52;c;5L2g5aW9\u0007"]);
  });

  it("wraps the sequence for tmux when TMUX is set, doubling its ESC", async () => {
    vi.stubEnv("TMUX", "/tmp/tmux-1/default,1,0");
    await copyToClipboard("hi");
    expect(out).toEqual(["\u001BPtmux;\u001B\u001B]52;c;aGk=\u0007\u001B\\"]);
  });

  it("puts the text on this machine's clipboard as well", async () => {
    expect(await copyToClipboard("hi")).toBe(true);
    expect(set).toEqual(["hi"]);
    expect(out).toHaveLength(1);
  });

  it.each(["SSH_CONNECTION", "SSH_TTY"])(
    "sends only OSC 52 when %s is set, the native clipboard being the far machine's",
    async (name) => {
      vi.stubEnv(name, "x");
      expect(await copyToClipboard("hi")).toBe(true);
      expect(set).toEqual([]);
      expect(out).toHaveLength(1);
    },
  );

  it.each([
    ["there is none", () => native.mockReturnValue(undefined)],
    ["it cannot write", () => helper()],
    ["writing fails", () => helper(() => Promise.reject(new Error("busy")))],
    [
      "loading it throws",
      () =>
        native.mockImplementation(() => {
          throw new Error("broken addon");
        }),
    ],
  ])(
    "counts OSC 52 alone when the native clipboard: %s",
    async (_name, arrange) => {
      arrange();
      expect(await copyToClipboard("hi")).toBe(true);
      expect(out).toHaveLength(1);
    },
  );

  it("succeeds on the native clipboard when the terminal cannot be written", async () => {
    noTerminal();
    expect(await copyToClipboard("hi")).toBe(true);
    expect(set).toEqual(["hi"]);
  });

  it("fails when neither way takes the text", async () => {
    noTerminal();
    native.mockReturnValue(undefined);
    expect(await copyToClipboard("hi")).toBe(false);
  });

  it("fails over SSH when the terminal cannot be written", async () => {
    vi.stubEnv("SSH_TTY", "/dev/pts/1");
    noTerminal();
    expect(await copyToClipboard("hi")).toBe(false);
    expect(set).toEqual([]);
  });
});
