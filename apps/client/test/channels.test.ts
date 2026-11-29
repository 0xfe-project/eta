import type {
  ChannelStatus,
  ChannelView,
  ConversationSummary,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { expect, test } from "nsh/test";
import { clientMessages } from "../src/i18n/messages";
import {
  addArgs,
  addReady,
  addSenders,
  canEnable,
  channelProblem,
  choiceOf,
  editProblem,
  formatTime,
  groupOptions,
  hintFor,
  languageLabel,
  mentionsPrivateNetwork,
  needsAttention,
  startLanguage,
  statusLabel,
  statusTone,
  targetInput,
  targetProblem,
  updateArgs,
} from "../src/pages/settings/channels/model";

const statuses: ChannelStatus[] = [
  "connecting",
  "connected",
  "needs_reauth",
  "error",
  "conflict",
  "target_unavailable",
  "disabled",
];

const channel = (patch: Partial<ChannelView> = {}): ChannelView => ({
  id: "c1",
  platform: "telegram",
  name: "Home",
  target: { kind: "group", id: "g1", name: "Telegram · Home" },
  language: "en",
  allowedSenders: ["111"],
  enabled: false,
  tokenSet: true,
  status: "disabled",
  lastMessageAt: null,
  lastError: null,
  retryAt: null,
  droppedCount: 0,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});

const group = (
  id: string,
  name: string,
  patch: Partial<ConversationSummary> = {},
): ConversationSummary =>
  ({
    id,
    name,
    kind: "group",
    archived: false,
    ...patch,
  }) as ConversationSummary;

test("every status has a label in both languages", () => {
  for (const status of statuses) {
    const [en, zh] = clientMessages[statusLabel[status]];
    expect(en).not.toBe("");
    expect(zh).not.toBe("");
  }
  expect(Object.keys(statusLabel).sort()).toEqual([...statuses].sort());
});

test("the statuses that ask something of the user say what, in both languages", () => {
  const hinted = statuses.filter((status) => hintFor(status) !== undefined);
  expect(hinted.sort()).toEqual([
    "conflict",
    "needs_reauth",
    "target_unavailable",
  ]);
  for (const status of hinted) {
    const [en, zh] = clientMessages[hintFor(status)!];
    expect(en).not.toBe("");
    expect(zh).not.toBe("");
  }
  expect(clientMessages[hintFor("needs_reauth")!][1]).toContain("token");
});

test("a channel needs attention when it is on and not reading by itself", () => {
  const on = (status: ChannelStatus) => channel({ enabled: true, status });
  expect(needsAttention(on("connected"))).toBe(false);
  expect(needsAttention(on("connecting"))).toBe(false);
  for (const status of [
    "needs_reauth",
    "error",
    "conflict",
    "target_unavailable",
  ] as const)
    expect(needsAttention(on(status))).toBe(true);
  expect(needsAttention(channel({ enabled: false, status: "disabled" }))).toBe(
    false,
  );
});

test("a host's refusal is shown as it wrote it", () => {
  const refused = new WireError("server", "channels.add: group g1 is archived");
  expect(channelProblem(refused)).toBe("channels.add: group g1 is archived");
  expect(channelProblem(new WireError("disconnected", "closed"))).not.toBe(
    "closed",
  );
  expect(channelProblem(new WireError("timeout", "no reply"))).not.toBe(
    "no reply",
  );
});

test("a status's dot says whether it is reading, waiting for the user, or off", () => {
  expect(statusTone("connected")).toBe("green");
  expect(statusTone("needs_reauth")).toBe("red");
  expect(statusTone("error")).toBe("red");
  expect(statusTone("conflict")).toBe("warning");
  expect(statusTone("target_unavailable")).toBe("warning");
  expect(statusTone("connecting")).toBe("muted");
  expect(statusTone("disabled")).toBe("muted");
});

test("only an error that names a private network gets the link to Network", () => {
  expect(mentionsPrivateNetwork(null)).toBe(false);
  expect(mentionsPrivateNetwork("fetch failed")).toBe(false);
  expect(
    mentionsPrivateNetwork(
      "web_fetch blocked: api.telegram.org resolves to a private network address (198.18.0.5)",
    ),
  ).toBe(true);
  expect(mentionsPrivateNetwork("Private Network address")).toBe(true);
});

test("the new group is the default and sends no target", () => {
  expect(targetInput({ kind: "new" })).toBeUndefined();
  expect(targetInput({ kind: "group", id: "g1" })).toEqual({
    kind: "group",
    id: "g1",
  });
  expect(targetInput({ kind: "captain" })).toEqual({ kind: "captain" });
});

test("a group choice with no group is refused, the others are not", () => {
  expect(targetProblem({ kind: "group", id: "" })).toBe(
    "channelTargetGroupMissing",
  );
  expect(targetProblem({ kind: "group", id: "g1" })).toBeUndefined();
  expect(targetProblem({ kind: "new" })).toBeUndefined();
  expect(targetProblem({ kind: "captain" })).toBeUndefined();
});

test("a channel's target is the choice the editing form starts on", () => {
  expect(choiceOf({ kind: "group", id: "g1", name: "Home" })).toEqual({
    kind: "group",
    id: "g1",
  });
  expect(choiceOf({ kind: "captain" })).toEqual({ kind: "captain" });
});

test("only groups that are not archived can be chosen, and a channel keeps its own", () => {
  const all = [
    group("g1", "Home"),
    group("g2", "Old", { archived: true }),
    { ...group("c", "Captain"), kind: "captain" } as ConversationSummary,
  ];
  expect(groupOptions(all)).toEqual([{ id: "g1", name: "Home" }]);
  expect(groupOptions(all, { kind: "group", id: "g2", name: "Old" })).toEqual([
    { id: "g2", name: "Old" },
    { id: "g1", name: "Home" },
  ]);
  expect(groupOptions(all, { kind: "group", id: "g1", name: "Home" })).toEqual([
    { id: "g1", name: "Home" },
  ]);
});

test("senders are numeric ids, added once, several at a time", () => {
  expect(addSenders([], " 123 ")).toEqual({ senders: ["123"] });
  expect(addSenders(["123"], "123, 456\n789")).toEqual({
    senders: ["123", "456", "789"],
  });
  const refused = addSenders(["123"], "456 @alice");
  expect(refused.senders).toEqual(["123"]);
  expect(refused.problem).toBe("channelSenderInvalid");
  expect(addSenders(["123"], "-5").problem).toBe("channelSenderInvalid");
  expect(addSenders(["123"], "  ")).toEqual({ senders: ["123"] });
});

test("a channel is enabled only with somebody on its list", () => {
  expect(canEnable([])).toBe(false);
  expect(canEnable(["1"])).toBe(true);
});

const form = {
  name: " Home ",
  token: " 123:abc ",
  senders: [] as string[],
  target: { kind: "new" } as const,
  language: "en" as const,
  enabled: false,
};

test("a form needs a name and a token, and enabling needs a sender", () => {
  expect(addReady(form)).toBe(true);
  expect(addReady({ ...form, name: " " })).toBe(false);
  expect(addReady({ ...form, token: "" })).toBe(false);
  expect(addReady({ ...form, enabled: true })).toBe(false);
  expect(addReady({ ...form, enabled: true, senders: ["1"] })).toBe(true);
  expect(addReady({ ...form, target: { kind: "group", id: "" } })).toBe(false);
});

test("adding without a target sends none, and Captain is only sent when chosen", () => {
  const plain = addArgs(form);
  expect(plain).toEqual({
    platform: "telegram",
    name: "Home",
    token: "123:abc",
    allowedSenders: [],
    language: "en",
    enabled: false,
  });
  expect("target" in plain).toBe(false);
  expect(addArgs({ ...form, target: { kind: "captain" } }).target).toEqual({
    kind: "captain",
  });
  expect(
    addArgs({ ...form, target: { kind: "group", id: "g9" } }).target,
  ).toEqual({ kind: "group", id: "g9" });
});

const edit = {
  name: "Home",
  token: "",
  senders: ["111"],
  target: { kind: "group", id: "g1" } as const,
  language: "en" as const,
};

test("an edit that changes nothing sends nothing", () => {
  expect(updateArgs(channel(), edit)).toBeUndefined();
});

test("an empty token is not sent, a typed one is", () => {
  expect(updateArgs(channel(), { ...edit, name: "Work" })).toEqual({
    channelId: "c1",
    name: "Work",
  });
  expect(updateArgs(channel(), { ...edit, token: "  " })).toBeUndefined();
  expect(updateArgs(channel(), { ...edit, token: " 9:new " })).toEqual({
    channelId: "c1",
    token: "9:new",
  });
});

test("an edit sends the senders and the target only when they changed", () => {
  expect(updateArgs(channel(), { ...edit, senders: ["111", "222"] })).toEqual({
    channelId: "c1",
    allowedSenders: ["111", "222"],
  });
  expect(
    updateArgs(channel(), { ...edit, target: { kind: "captain" } }),
  ).toEqual({ channelId: "c1", target: { kind: "captain" } });
  expect(
    updateArgs(channel(), { ...edit, target: { kind: "group", id: "g2" } }),
  ).toEqual({ channelId: "c1", target: { kind: "group", id: "g2" } });
});

test("a new channel starts in the language the interface is in, and a saved one in its own", () => {
  expect(startLanguage("zh-CN")).toBe("zh");
  expect(startLanguage("en-US")).toBe("en");
  expect(startLanguage("fr-FR")).toBe("en");
});

test("adding sends the language chosen, in Chinese as well as English", () => {
  expect(addArgs(form).language).toBe("en");
  expect(addArgs({ ...form, language: "zh" }).language).toBe("zh");
});

test("an edit sends the language only when it changed", () => {
  expect(
    updateArgs(channel({ language: "zh" }), { ...edit, language: "zh" }),
  ).toBeUndefined();
  expect(updateArgs(channel(), { ...edit, language: "zh" })).toEqual({
    channelId: "c1",
    language: "zh",
  });
  expect(
    updateArgs(channel({ language: "zh" }), { ...edit, language: "en" }),
  ).toEqual({ channelId: "c1", language: "en" });
});

test("each language is offered under its own name in both interface languages", () => {
  for (const key of Object.values(languageLabel))
    expect(clientMessages[key]).toHaveLength(2);
  expect(clientMessages[languageLabel.zh]).toEqual(["中文", "中文"]);
  expect(clientMessages[languageLabel.en]).toEqual(["English", "English"]);
});

test("an enabled channel's list cannot be emptied in the form", () => {
  const on = channel({ enabled: true, status: "connected" });
  expect(editProblem(on, { ...edit, senders: [] })).toBe(
    "channelSendersEnabledEmpty",
  );
  expect(editProblem(on, edit)).toBeUndefined();
  expect(editProblem(channel(), { ...edit, senders: [] })).toBeUndefined();
  expect(
    editProblem(channel(), { ...edit, target: { kind: "group", id: "" } }),
  ).toBe("channelTargetGroupMissing");
});

test("a time is a clock today and a date with a clock another day", () => {
  const now = new Date(2026, 10, 29, 15, 0).getTime();
  const today = formatTime(
    new Date(2026, 10, 29, 9, 5).getTime(),
    "en-US",
    now,
  );
  const before = formatTime(
    new Date(2026, 10, 27, 9, 5).getTime(),
    "en-US",
    now,
  );
  expect(today).toContain("9:05");
  expect(today).not.toContain("Nov");
  expect(before).toContain("Nov");
});
