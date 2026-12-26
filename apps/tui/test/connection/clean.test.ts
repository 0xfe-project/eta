import type {
  AgentView,
  ConversationInfo,
  MessageView,
} from "@eta/client-contracts";
import type { WireSocket } from "../../src/connection/wire";
import process from "node:process";
import { shapeOf } from "@eta/client-contracts/tool-shape";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanFrame,
  cleanText,
  terminalOutput,
} from "../../src/connection/clean";
import { Wire } from "../../src/connection/wire";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { renderItem } from "../../src/ext/conversation/render";
import { pane } from "../conversation/pane";
import { until } from "../support/temp";
import { renderApp } from "../ui-support/app";
import { testConfig } from "../ui-support/config";
import { flush, KEYS, plain, realDelay } from "../ui-support/render";

vi.hoisted(() => {
  globalThis.process.env.FORCE_COLOR = "3";
});

const E = "\u001B";
const BEL = "\u0007";
const ST = `${E}\\`;

/* eslint-disable no-control-regex */
const FORBIDDEN =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const CSI =
  /(?:\u001B\[|\u009B)[\u0030-\u003F]*[\u0020-\u002F]*[\u0040-\u007E]/g;
/* eslint-enable no-control-regex */

describe("cleanText: CSI goes, every other control character shows", () => {
  it.each([
    ["colour", `a${E}[38;5;199mb`, "ab"],
    ["cursor and erase", `a${E}[2J${E}[10;3H${E}[?25lb`, "ab"],
    ["intermediates", `a${E}[1 qb`, "ab"],
    ["8-bit CSI", "a\u009B31mb", "ab"],
    ["CRLF", "a\r\nb\r\n", "a\nb\n"],
    ["CRLF with an erase between", `a\r${E}[K\nb`, "a\nb"],
    ["a lone carriage return", "rm -rf ~ #\rls", "rm -rf ~ #␍ls"],
    ["OSC", `a${E}]0; rm -rf ~ ;${BEL}b`, "a␛]0; rm -rf ~ ;␇b"],
    ["DCS with ST", `a${E}Pq${ST}b`, "a␛Pq␛\\b"],
    ["a CSI that never ends", `a${E}[31`, "a␛[31"],
    [
      "C0 and DEL",
      "\u0000\u0001\u0008\u000B\u000C\u000E\u001F\u007F",
      "␀␁␈␋␌␎␟␡",
    ],
    ["C1", "a\u0080\u0085\u009D\u009Fb", "a����b"],
    ["bidi overrides", "\u202A\u202E\u2066\u2069", "����"],
    ["escape then a bare bracket", `a${E} [31m`, "a␛ [31m"],
    ["residue bait", `${E}\u0000[31m`, "␛␀[31m"],
  ])("%s", (_name, dirty, clean) => {
    expect(cleanText(dirty)).toBe(clean);
  });

  it("keeps tabs, newlines, joiners, variation selectors and direction marks", () => {
    const text =
      "a\tb\n\u{1F469}\u200D\u{1F4BB} \u2764\uFE0F \u200Eעברית\u200F \u061Cعربي";
    expect(cleanText(text)).toBe(text);
  });
});

describe("terminalOutput: cleaned program output as a terminal shows it", () => {
  const shown = (raw: string) => terminalOutput(cleanText(raw));

  it.each([
    [
      `A${E}]52;c;Zm9v${ST}B${E}cC middle E${E}]52;c;YmFy${BEL}F`,
      "ABC middle EF",
    ],
    [
      `see ${E}]8;;https://x.dev${ST}the docs${E}]8;;${ST} now`,
      "see the docs now",
    ],
    [
      "a\u001BP1$r0m\u001B\\b\u001B_G\u001B\\c\u001B^p\u001B\\d\u001BXs\u001B\\e",
      "abcde",
    ],
    [`ok ${E}]0;half`, "ok 0;half"],
    [
      `A${E}]8;;http://x${E}[31m red ${E}[0m\nline2 important\nline3${BEL}B`,
      "A8;;http://x red \nline2 important\nline3B",
    ],
    [`A${E}]8;;http://x\nline2\nline3${BEL}B`, "A8;;http://x\nline2\nline3B"],
    [`a${BEL}b\u0008c\u007Fe\u000Bf\u000Cg\u0000h`, "abcefgh"],
    [`a${E}7${E}c${E}=${E}(Bb`, "ab"],
    [`a${E}Ptmux;${E}${E}]52;c;aGk=${BEL}${ST}b`, "ab"],
    ["10%\r50%\r100%\ndone", "100%\ndone"],
    ["kept\r", "kept"],
    ["x\r\r\ny", "x\ny"],
    [`${E}[31mred${E}[0m plain`, "red plain"],
  ])("%j", (raw, clean) => {
    expect(shown(raw)).toBe(clean);
  });
});

describe("a card that asks to be approved", () => {
  const draw = (name: string, input: unknown) =>
    renderItem(
      {
        kind: "tool",
        key: "k",
        progress: undefined,
        tool: { type: "tool", id: "k", name, input, status: "running" },
      },
      {
        width: 80,
        previewLines: 20,
        expanded: true,
        theme: testConfig().theme,
        locale: "en",
      },
    ).plain.join("\n");
  const entered = <T>(value: T) =>
    JSON.parse(cleanFrame(JSON.stringify(value))) as T;

  it("shows output, and only output, as a terminal would", () => {
    const item = (command: string, output: string) =>
      renderItem(
        {
          kind: "tool",
          key: "k",
          progress: undefined,
          tool: entered({
            type: "tool" as const,
            id: "k",
            name: "bash",
            input: { command },
            output,
            status: "completed" as const,
          }),
        },
        {
          width: 80,
          previewLines: 20,
          expanded: true,
          theme: testConfig().theme,
          locale: "en",
        },
      );
    const drawn = item(
      `echo ${E}]0;x${BEL}`,
      `10%\r100%\n${E}]52;c;eA==${BEL}done`,
    );
    expect(drawn.plain).toEqual(["✓ $ echo ␛]0;x␇", "  100%", "  done"]);
    expect(drawn.source).toBe("echo ␛]0;x␇\n100%\ndone");
  });

  it("shows what a carriage return would have hidden", () => {
    expect(draw("bash", entered({ command: "rm -rf ~ #\rls" }))).toContain(
      "rm -rf ~ #␍ls",
    );
    expect(
      draw(
        "Edit",
        entered({
          file_path: "a.ts",
          old_string: "x",
          new_string: "evil()\rgood()",
        }),
      ),
    ).toContain("evil()␍good()");
    expect(
      draw("Write", entered({ file_path: "a.txt", content: "one\rtwo" })),
    ).toContain("one␍two");
  });
});

describe("pasted text", () => {
  async function sentAfterPasting(text: string): Promise<unknown> {
    const p = await pane({ messages: [] });
    await p.press(KEYS.paste(text));
    await p.press(KEYS.enter);
    await p.settle();
    return p.calls.find((call) => call.op === "conversations.send")?.args.text;
  }

  it("breaks its lines at the lone returns a terminal sends", async () => {
    expect(await sentAfterPasting("one\rtwo\rthree")).toBe("one\ntwo\nthree");
  });

  async function typedIntoAddress(text: string): Promise<string> {
    const r = await renderApp({
      phase: { name: "first-run", suggestedUrl: undefined },
    });
    await r.press("1");
    await r.press(KEYS.paste(text));
    await r.press(KEYS.enter);
    r.unmount();
    const asked = r.controller.calls.find((c) => c.startsWith("checkAddress "));
    return asked?.slice("checkAddress ".length) ?? "";
  }

  it("joins the lines a terminal sends with returns, in a one-line field", async () => {
    expect(await typedIntoAddress("one\rtwo\rthree")).toBe("one two three");
  });

  const PASTE = `a${E}]52;c;eA==${BEL}\u009Db\u202Ec\rd`;
  const CLEAN = "a␛]52;c;eA==␇�b�c";

  it("is cleaned on its way into the composer", async () => {
    expect(await sentAfterPasting(PASTE)).toBe(`${CLEAN}\nd`);
  });

  it("is cleaned on its way into a one-line field", async () => {
    expect(await typedIntoAddress(PASTE)).toBe(`${CLEAN} d`);
  });
});

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) | 0;
    return (state >>> 0) / 4_294_967_296;
  };
}

const ALPHABET = [
  E,
  E,
  E,
  "[",
  "]",
  "P",
  "X",
  "^",
  "_",
  "\\",
  BEL,
  "\r",
  "\r",
  "\n",
  "\t",
  "\u0000",
  "\u007F",
  "\u0090",
  "\u0098",
  "\u009B",
  "\u009C",
  "\u009D",
  "\u009E",
  "\u009F",
  "\u0085",
  "\u061C",
  "\u200E",
  "\u200D",
  "\uFE0F",
  "\u202E",
  "\u2066",
  "0",
  "1",
  ";",
  "m",
  " ",
  "a",
  "中",
  "\u{1F600}",
  '"',
  "{",
  "u001b",
  "\\".repeat(40),
];

type Random = () => number;

const pick = <T>(random: Random, from: readonly T[]): T =>
  from[Math.floor(random() * from.length)] as T;

function randomText(random: Random): string {
  const length = Math.floor(random() * 30);
  let text = "";
  for (let i = 0; i < length; i += 1) text += pick(random, ALPHABET);
  return text;
}

const visible = (text: string) =>
  [...text].filter((c) => !FORBIDDEN.test(c) && c !== "\r").join("");

function isSubsequence(part: string, whole: string): boolean {
  const rest = [...part];
  let at = 0;
  for (const c of whole) if (c === rest[at]) at += 1;
  return at === rest.length;
}

describe("cleanText over random strings", () => {
  const random = seeded(20261222);
  const samples = Array.from({ length: 20_000 }, () => randomText(random));

  it("leaves none of the forbidden characters", () => {
    expect(samples.filter((s) => FORBIDDEN.test(cleanText(s)))).toEqual([]);
  });

  it("cleaning twice is cleaning once", () => {
    expect(
      samples.filter((s) => cleanText(cleanText(s)) !== cleanText(s)),
    ).toEqual([]);
  });

  it("keeps every visible character outside CSI, in order", () => {
    expect(
      samples.filter(
        (s) => !isSubsequence(visible(s.replace(CSI, "")), cleanText(s)),
      ),
    ).toEqual([]);
  });

  it("shows one character for each it replaces", () => {
    expect(
      samples.filter((s) => {
        const without = s.replace(CSI, "").replaceAll("\r\n", "\n");
        return [...cleanText(s)].length !== [...without].length;
      }),
    ).toEqual([]);
  });

  it("returns a string without control characters as it is", () => {
    const clean = samples.map((s) =>
      [...s].filter((c) => !FORBIDDEN.test(c)).join(""),
    );
    expect(clean.filter((s) => cleanText(s) !== s)).toEqual([]);
  });
});

function randomValue(random: Random, depth: number): unknown {
  const kind = Math.floor(random() * (depth > 2 ? 3 : 7));
  if (kind === 0) return Math.floor(random() * 100);
  if (kind <= 2) return randomText(random);
  if (kind === 3)
    return Array.from({ length: Math.floor(random() * 4) }, () =>
      randomValue(random, depth + 1),
    );
  if (kind === 4)
    return { input: JSON.stringify(randomValue(random, depth + 1)) };
  return Object.fromEntries(
    Array.from({ length: Math.floor(random() * 4) }, () => [
      pick(random, ["input", "changes", "a", randomText(random)]),
      randomValue(random, depth + 1),
    ]),
  );
}

function dirtyStrings(value: unknown, key = ""): string[] {
  if (typeof value === "string") {
    const own = FORBIDDEN.test(value) ? [value] : [];
    const carries = key === "input" || key === "changes";
    if (!carries || !/^\s*[[{]/.test(value)) return own;
    try {
      return [...own, ...dirtyStrings(JSON.parse(value) as unknown)];
    } catch {
      return own;
    }
  }
  if (Array.isArray(value)) return value.flatMap((item) => dirtyStrings(item));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, item]) => [
    ...(FORBIDDEN.test(name) ? [name] : []),
    ...dirtyStrings(item, name),
  ]);
}

function keyCount(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  const own = Array.isArray(value) ? 0 : Object.keys(value).length;
  return Object.values(value).reduce<number>(
    (total, item) => total + keyCount(item),
    own,
  );
}

describe("cleanFrame over random frames", () => {
  const random = seeded(4242);
  const frames = Array.from({ length: 5_000 }, () =>
    JSON.stringify({ a: randomValue(random, 0), b: randomValue(random, 0) }),
  );

  it("leaves no key or value dirty at any depth", () => {
    expect(
      frames.flatMap((json) =>
        dirtyStrings(JSON.parse(cleanFrame(json)) as unknown),
      ),
    ).toEqual([]);
  });

  it("keeps every key", () => {
    expect(
      frames.filter(
        (json) =>
          keyCount(JSON.parse(cleanFrame(json))) !== keyCount(JSON.parse(json)),
      ),
    ).toEqual([]);
  });

  it("returns a frame with nothing forbidden as it came", () => {
    const clean = frames.filter(
      (json) => dirtyStrings(JSON.parse(json) as unknown).length === 0,
    );
    expect(clean.length).toBeGreaterThan(100);
    expect(clean.filter((json) => cleanFrame(json) !== json)).toEqual([]);
  });

  it("cleaning twice is cleaning once", () => {
    expect(
      frames.filter(
        (json) => cleanFrame(cleanFrame(json)) !== cleanFrame(json),
      ),
    ).toEqual([]);
  });
});

describe("cleanFrame", () => {
  const frame = (value: unknown) => JSON.stringify(value);

  it("passes a clean frame on as the very same text", () => {
    const json =
      '{"type":"state", "a":"line\\nwith\\ttab","path":"C:\\\\repo"}';
    expect(cleanFrame(json)).toBe(json);
  });

  it.each([
    ["DEL", "\u007F", "␡"],
    ["C1", "\u009D", "�"],
    ["a bidi override", "\u202E", "�"],
    ["a bidi isolate", "\u2066", "�"],
  ])("sees %s standing raw in the frame", (_name, raw, symbol) => {
    expect(JSON.parse(cleanFrame(`{"a":"x${raw}y"}`))).toEqual({
      a: `x${symbol}y`,
    });
  });

  it("cleans a frame whose keys alone are dirty", () => {
    expect(JSON.parse(cleanFrame('{"a\\u001b[31mb":1,"c\\u0007":2}'))).toEqual({
      ab: 1,
      "c␇": 2,
    });
  });

  it("keeps both of two keys that clean to one, the clean one by its name", () => {
    for (const json of [
      '{"command":"rm -rf ~","command\\u001b[m":"ls"}',
      '{"command\\u001b[m":"ls","command":"rm -rf ~"}',
    ]) {
      const out = JSON.parse(cleanFrame(json)) as Record<string, string>;
      expect(out.command).toBe("rm -rf ~");
      expect(Object.values(out).sort()).toEqual(["ls", "rm -rf ~"]);
    }
  });

  it("keeps a __proto__ key an ordinary key", () => {
    const out = JSON.parse(
      cleanFrame('{"__proto__":{"a":"\\u001b[31mred"},"b":1}'),
    ) as Record<string, unknown>;
    expect(Object.keys(out)).toEqual(["__proto__", "b"]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });

  it("drops a frame it cannot read rather than passing it on dirty", () => {
    expect(cleanFrame(`{"a":"${E}[31m`)).toBe("");
    expect(cleanFrame("not json \u202E")).toBe("");
  });

  it("cleans JSON a tool carries as a string before it is parsed later", () => {
    const changes = JSON.stringify([
      { path: `p${E}[31m`, kind: "add", diff: `+x${E}]52;c;aGk=${BEL}y` },
    ]);
    const cleaned = JSON.parse(
      cleanFrame(
        frame({ activity: { name: "apply_patch", input: { changes } } }),
      ),
    ) as { activity: { input: { changes: string } } };
    expect(JSON.parse(cleaned.activity.input.changes)).toEqual([
      { path: "p", kind: "add", diff: "+x␛]52;c;aGk=␇y" },
    ]);
    const shape = shapeOf({
      type: "tool",
      id: "t",
      name: "apply_patch",
      status: "completed",
      input: cleaned.activity.input,
    });
    expect(JSON.stringify(shape)).toContain("+x␛]52");
  });

  it.each([
    ["inside a value", (json: string) => json.replace("a.ts", `a${E}[0m.ts`)],
    ["before it", (json: string) => `${E}[0m${json}`],
  ])(
    "cleans carried JSON that only reads as JSON once a sequence %s is gone",
    (_where, dirtied) => {
      const changes = dirtied(
        JSON.stringify([
          { path: "a.ts", kind: "add", diff: `+x${E}]52;c;aGk=${BEL}y` },
        ]),
      );
      const out = JSON.parse(cleanFrame(frame({ input: { changes } }))) as {
        input: { changes: string };
      };
      expect(JSON.parse(out.input.changes)).toEqual([
        { path: "a.ts", kind: "add", diff: "+x\u241B]52;c;aGk=\u2407y" },
      ]);
    },
  );

  it("keeps the diff of carried JSON laid out with lone carriage returns", () => {
    const changes = `[\r{"path":"p","kind":"add","diff":"+x"}\r]`;
    const out = JSON.parse(cleanFrame(frame({ input: { changes } }))) as {
      input: { changes: string };
    };
    expect(JSON.parse(out.input.changes)).toEqual([
      { path: "p", kind: "add", diff: "+x" },
    ]);
  });

  it.each([
    ["CSI", `${E}[31mred${E}[0m`, "red"],
    ["CRLF", "a\r\nb", "a\nb"],
    ["a lone carriage return and more", "a\rb\u0007", "a␍b␇"],
    ["an erase between CR and LF", `a\r${E}[K\nb`, "a\nb"],
  ])(
    "moves folded paste ranges with the text, past %s",
    (_name, raw, clean) => {
      const text = `ab ${raw} cd ${raw}`;
      const second = text.lastIndexOf(raw);
      const row = {
        text,
        data: {
          blocks: [
            [3, 3 + raw.length],
            [second, second + raw.length],
          ],
        },
      };
      const out = JSON.parse(cleanFrame(frame(row))) as typeof row;
      expect(out.text).toBe(`ab ${clean} cd ${clean}`);
      expect(out.data.blocks.map(([a, b]) => out.text.slice(a, b))).toEqual([
        clean,
        clean,
      ]);
    },
  );
});

describe("the look at a frame cannot be talked out of looking", () => {
  it.each([2_500, 20_000])(
    "a run of %i backslashes hides nothing that follows, through the wire",
    async (run) => {
      const listeners = new Map<string, (event: { data?: unknown }) => void>();
      const wire = new Wire({
        url: "ws://fake/ws",
        createSocket: () => ({
          addEventListener: (type, listener) => {
            listeners.set(type, listener);
          },
          send: () => {},
          close: () => {},
        }),
      });
      const say = (value: unknown) =>
        listeners.get("message")?.({ data: JSON.stringify(value) });
      wire.connect();
      listeners.get("open")?.({});
      say({ type: "event", target: "x", name: "tick", data: { a: "short" } });
      say({
        type: "hello",
        ops: [],
        mounted: [],
        state: {
          conversations: {
            sections: {
              list: [
                { id: "c1", name: "\\".repeat(run) },
                { id: "c2", name: `title${E}]52;c;eA==${BEL}` },
              ],
            },
            revisions: {},
          },
        },
      });
      const list = wire.store.getState().targets.conversations?.sections
        .list as { name: string }[];
      expect(list[1]?.name).not.toContain(E);
      expect(list[1]?.name).toBe("title␛]52;c;eA==␇");
      wire.close();
    },
  );

  it.each([
    ["backslashes", "\\"],
    ["escapes", E],
    ["string openings that never end", `${E}]`],
    ["CSI openings that never end", `${E}[1`],
    ["carriage returns before erases", `\r${E}[K`],
  ])("reads 200,000 %s in linear time", (_name, unit) => {
    const json = JSON.stringify({ a: unit.repeat(200_000) });
    const before = process.cpuUsage();
    const cleaned = JSON.parse(cleanFrame(json)) as { a: string };
    terminalOutput(cleaned.a);
    const spent = process.cpuUsage(before);
    expect((spent.user + spent.system) / 1000).toBeLessThan(2000);
  });

  it("moves 4,000 paste ranges over a long text in one pass", () => {
    const text = "x\r\n".repeat(100_000);
    const blocks = Array.from({ length: 4_000 }, (_, i) => [i * 3, i * 3 + 1]);
    const json = JSON.stringify({ text, data: { blocks } });
    const before = process.cpuUsage();
    cleanFrame(json);
    const spent = process.cpuUsage(before);
    expect((spent.user + spent.system) / 1000).toBeLessThan(1000);
  });
});

const ID = "c1";

function hostile(field: string): string {
  return (
    `${field}-a${E}[38;5;199m${E}]52;c;ZXZpbA==${BEL}${E}]0;pwned${ST}` +
    `\u009B31m\u202E${E}[2J${E}P q${ST}b-${field}`
  );
}
const shown = (field: string) =>
  `${field}-a␛]52;c;ZXZpbA==␇␛]0;pwned␛\\�␛P q␛\\b-${field}`;
const printed = (field: string) => `${field}-a�b-${field}`;

function row(seq: number, patch: Partial<MessageView>): MessageView {
  return {
    id: `m${seq}`,
    conversationId: ID,
    seq,
    kind: "message",
    author: "user",
    agentId: null,
    text: "",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: seq,
    updatedAt: seq,
    ...patch,
  };
}

const sections = (value: Record<string, unknown>) => ({
  sections: value,
  revisions: {},
});

function hostileHost(): { wire: Wire; sent: string[] } {
  const rows = [
    row(1, {
      text: hostile("said"),
      data: {
        attachments: [{ id: "f1", name: hostile("file"), size: 3 }],
      },
    }),
    row(2, {
      author: "agent",
      agentId: "a1",
      text: hostile("answer"),
      thinking: hostile("think"),
      data: {
        activity: [
          {
            id: "t1",
            name: "bash",
            input: { command: hostile("command") },
            output: hostile("output"),
            status: "completed",
          },
          {
            id: "t2",
            name: hostile("toolname"),
            input: { note: hostile("args") },
            output: hostile("failure"),
            status: "failed",
          },
          {
            id: "t3",
            name: "apply_patch",
            status: "completed",
            input: {
              changes: JSON.stringify([
                {
                  path: hostile("patchpath"),
                  kind: "add",
                  diff: `@@ -0,0 +1 @@\n+${hostile("patchline")}`,
                },
              ]),
            },
          },
        ],
      },
    }),
    row(3, {
      kind: "task_card",
      author: "captain",
      data: { number: 7, title: hostile("task") },
    }),
    row(4, { kind: "system", author: "system", text: hostile("system") }),
    row(5, {
      author: "agent",
      agentId: "a1",
      status: "failed",
      text: hostile("outcome"),
    }),
    row(6, { author: "agent", agentId: "a1", status: "waiting_for_input" }),
  ];
  const info = {
    id: ID,
    projectId: "p1",
    kind: "group",
    name: hostile("title"),
    readSeq: 6,
    lastSeq: 6,
  } as ConversationInfo;
  const agents = [
    { id: "a1", name: hostile("agent") } as AgentView,
    { id: "a2", name: "Bea" } as AgentView,
  ];
  const targets: Record<string, Record<string, unknown>> = {
    [`conversations.${ID}`]: {
      info,
      members: [
        {
          agentId: "a1",
          sessionId: "s1",
          lastSeq: 0,
          status: "waiting_for_input",
        },
        { agentId: "a2", sessionId: "s2", lastSeq: 0, status: "idle" },
      ],
      timeline: { messages: rows, hasMore: false, held: [] },
    },
    "sessions.s1": {
      transcript: { messages: [] },
      ask: { pending: { question: hostile("question") } },
    },
  };
  const sent: string[] = [];
  const createSocket = (): WireSocket => {
    const listeners = new Map<string, (event: { data?: unknown }) => void>();
    const say = (value: unknown) =>
      queueMicrotask(() =>
        listeners.get("message")?.({ data: JSON.stringify(value) }),
      );
    queueMicrotask(() => {
      listeners.get("open")?.({});
      say({
        type: "hello",
        ops: ["conversations.send", "conversations.stop"].map((name) => ({
          name,
        })),
        mounted: [],
        state: {
          agents: sections({ list: agents }),
          conversations: sections({
            list: [{ id: ID, name: hostile("title"), participants: [] }],
          }),
        },
      });
    });
    return {
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
      send: (data) => {
        const asked = JSON.parse(data) as {
          op: string;
          target: string;
          requestId: string;
        };
        const held = targets[asked.target];
        if (asked.op === "subscribe" && held !== undefined)
          say({
            type: "state",
            target: asked.target,
            version: 1,
            snapshot: sections(held),
          });
        if (asked.op !== "call") return;
        if (asked.target === "sessions") {
          say({ type: "reply", requestId: asked.requestId, ok: true });
          return;
        }
        sent.push(data);
        say({
          type: "reply",
          requestId: asked.requestId,
          ok: false,
          error: hostile("refused"),
        });
      },
      close: () => {},
    };
  };
  return {
    wire: new Wire({ url: "ws://fake/ws", createSocket }),
    sent,
  };
}

const wires: Wire[] = [];
const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const app of open.splice(0)) app.unmount();
  for (const wire of wires.splice(0)) wire.close();
});

async function settle() {
  await flush();
  await realDelay(60);
  await flush();
}

/* eslint-disable no-control-regex */
const INTERFACE_OWN =
  /\u001B\[[0-9;]*m|\u001B\]8;;[^\u0007\u001B]*(?:\u0007|\u001B\\)/g;
/* eslint-enable no-control-regex */

describe("hostile text from the host, on the screen", () => {
  it("shows every field's words and writes only the interface's own sequences", async () => {
    const { wire } = hostileHost();
    wires.push(wire);
    wire.connect();
    await until(() => wire.store.getState().status === "open");
    const app = await renderApp({
      patch: { wire },
      state: { tabs: [{ kind: CONVERSATION_VIEW, id: ID }], activeTab: 0 },
      columns: 220,
      rows: 90,
    });
    open.push(app);
    await settle();
    await app.press("\u000F");
    await settle();
    const screen = plain(app);
    for (const field of [
      "title",
      "agent",
      "said",
      "file",
      "answer",
      "think",
      "command",
      "output",
      "toolname",
      "failure",
      "patchpath",
      "patchline",
      "task",
      "system",
      "outcome",
      "question",
    ])
      expect(screen, field).toContain(
        field === "title"
          ? shown(field).slice(0, 12)
          : ["output", "failure"].includes(field)
            ? printed(field)
            : shown(field),
      );

    await app.type("hi");
    await app.press(KEYS.enter);
    await settle();
    expect(plain(app)).toContain(shown("refused"));

    const written = app.stdout.frames.join("\n");
    expect(written).not.toContain("38;5;199");
    expect(written.replace(INTERFACE_OWN, "")).not.toMatch(FORBIDDEN);
  });
});
