import type {
  AgentView,
  ConversationSummary,
  SearchHit,
} from "@eta/client-contracts";
import type { Locale } from "../../config/types";
import type { WireState } from "../../connection/types";
import type { SlashCommand } from "../../extensions/types";
import type { ListItem } from "../../ui/components/list";
import type { ItemRef } from "../pending/queue";
import type { SearchState } from "./search";
import { qualifierCounts } from "../../extensions/qualifiers";
import { translatorFor } from "../../i18n/messages";
import {
  conversationQualifiers,
  participantsStatus,
} from "../conversation/facts";
import { withoutCaptainConversation } from "../kit/captain";
import { emphasise, matching } from "./match";
import { paletteMessages } from "./messages";

export interface PendingEntry {
  key: string;
  ref: ItemRef;
  name: string;
  rest: string;
}

export type Target =
  | { kind: "pending"; ref: ItemRef }
  | { kind: "conversation"; id: string }
  | { kind: "command"; name: string; args: string }
  | {
      kind: "message";
      conversationId: string;
      messageId: string;
      seq: number;
      needle: string;
    };

export interface EntriesInput {
  query: string;
  state: WireState;
  locale: Locale;
  commands: readonly SlashCommand[];
  recent: readonly string[];
  front: string | undefined;
  search: SearchState;
  bold: (text: string) => string;
  pending: readonly PendingEntry[];
}

export interface Entries {
  items: ListItem[];
  targets: Map<string, Target>;
  status: string | undefined;
  start?: string | undefined;
}

const RECENT_SHOWN = 10;
const MATCHES_SHOWN = 50;
const ID_PREFIX = 8;

type Texts = ReturnType<typeof translatorFor<keyof typeof paletteMessages.en>>;

interface Row {
  key: string;
  label: string;
  hint?: string;
  tag?: string | undefined;
  target: Target;
}

const listOf = <T>(state: WireState, target: string): readonly T[] =>
  (state.targets[target]?.sections.list as T[] | undefined) ?? [];

function namesOf(
  conversations: readonly ConversationSummary[],
  agents: readonly AgentView[],
): (id: string) => { name: string; suffix: string } {
  const byName = new Map<string, ConversationSummary[]>();
  for (const one of conversations) {
    const same = byName.get(one.name);
    if (same) same.push(one);
    else byName.set(one.name, [one]);
  }
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
  const names = new Map<string, { name: string; suffix: string }>();
  for (const [name, group] of byName) {
    const qualified = group.map((one) => ({
      qualifiers:
        group.length < 2
          ? []
          : conversationQualifiers(agentNames.get(one.stewardId ?? ""), one.id),
    }));
    const counts = qualifierCounts(qualified);
    group.forEach((one, at) => {
      const shown = qualified[at]!.qualifiers.slice(0, counts[at]);
      const suffix = shown.length === 0 ? "" : ` (${shown.join(" · ")})`;
      names.set(one.id, { name, suffix });
    });
  }
  return (id) => names.get(id) ?? { name: id.slice(0, ID_PREFIX), suffix: "" };
}

function marksOf(one: ConversationSummary, t: Texts): string | undefined {
  const status = participantsStatus(one.participants);
  const marks = [
    ...(one.archived ? [t("archived")] : []),
    ...(status === "running" || status === "waiting" ? [t(status)] : []),
    ...(one.unread > 0 ? [t("unread", { count: one.unread })] : []),
  ];
  return marks.length === 0 ? undefined : marks.join(" · ");
}

function byRecency(
  conversations: readonly ConversationSummary[],
  recent: readonly string[],
  front: string | undefined,
): ConversationSummary[] {
  const used = new Map(recent.map((id, at) => [id, at]));
  const rank = (one: ConversationSummary) =>
    one.id === front ? recent.length + 1 : (used.get(one.id) ?? recent.length);
  return [...conversations].sort(
    (a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt,
  );
}

const NOT_DIRECT = 3;

function directness(name: string, query: string): number {
  const lower = name.toLowerCase();
  const wanted = query.trim().toLowerCase();
  if (lower === wanted) return 0;
  if (lower.startsWith(wanted)) return 1;
  return lower.includes(wanted) ? 2 : NOT_DIRECT;
}

function byDirectness(
  matched: readonly ConversationSummary[],
  query: string,
): ConversationSummary[] {
  return [...matched].sort(
    (a, b) => directness(a.name, query) - directness(b.name, query),
  );
}

function commandRows(input: EntriesInput): Row[] {
  const { query, commands, locale, bold } = input;
  const slashed = query.startsWith("/");
  if (query === "") return [];
  const body = slashed ? query.slice(1) : query;
  const space = slashed ? body.search(/\s/) : -1;
  const wanted = space < 0 ? body : body.slice(0, space);
  const args = space < 0 ? "" : body.slice(space).trim();
  return matching(commands, wanted, (command) => command.name).map(
    (command) => ({
      key: `command:${command.name}`,
      label: `/${emphasise(command.name, wanted, bold)}`,
      hint: command.summary[locale],
      target: { kind: "command", name: command.name, args },
    }),
  );
}

function whoSaid(
  hit: SearchHit,
  agents: readonly AgentView[],
  t: Texts,
): string {
  if (hit.author === "user") return t("you");
  if (hit.author !== "agent") return t(hit.author);
  return (
    agents.find((agent) => agent.id === hit.agentId)?.name ??
    (hit.agentId ?? "").slice(0, ID_PREFIX)
  );
}

function hitRow(
  hit: SearchHit,
  conversation: string,
  who: string,
  input: EntriesInput,
  t: Texts,
): Row {
  const { text, before, after, match } = hit.snippet;
  const [from, to] = match ?? [0, 0];
  const needle = text.slice(from, to);
  const marked =
    needle === ""
      ? text
      : text.slice(0, from) + input.bold(needle) + text.slice(to);
  return {
    key: `hit:${hit.messageId}`,
    label: `${conversation} · ${who}`,
    hint: `${before ? "…" : ""}${marked}${after ? "…" : ""}`,
    tag: hit.archived ? t("archived") : undefined,
    target: {
      kind: "message",
      conversationId: hit.conversationId,
      messageId: hit.messageId,
      seq: hit.seq,
      needle,
    },
  };
}

function searchStatus(search: SearchState, t: Texts): string | undefined {
  if (search.phase === "failed")
    return t("searchFailed", { error: search.error ?? "" });
  if (search.indexing) return t("indexing", { ...search.indexing });
  return search.phase === "waiting" ? t("searching") : undefined;
}

export function paletteEntries(input: EntriesInput): Entries {
  const { query, state, search, bold } = input;
  const t = translatorFor(paletteMessages, input.locale);
  const agents = listOf<AgentView>(state, "agents");
  const all = listOf<ConversationSummary>(state, "conversations");
  const listed = withoutCaptainConversation(all, agents);
  const nameOf = namesOf(all, agents);
  const commandsOnly = query.startsWith("/");
  const sorted = byRecency(listed, input.recent, input.front);
  const conversations =
    query === ""
      ? sorted.filter((one) => !one.archived).slice(0, RECENT_SHOWN)
      : commandsOnly
        ? []
        : byDirectness(
            matching(sorted, query, (one) => one.name),
            query,
          ).slice(0, MATCHES_SHOWN);
  const named =
    query !== "" &&
    conversations.some((one) => directness(one.name, query) < NOT_DIRECT);
  const groups: [string, Row[]][] = [
    [
      t("pending"),
      (commandsOnly
        ? []
        : matching(input.pending, query, (one) => one.name)
      ).map((one) => ({
        key: `pending:${one.key}`,
        label: `${emphasise(one.name, query, bold)}${one.rest}`,
        target: { kind: "pending", ref: one.ref },
      })),
    ],
    [
      t("conversations"),
      conversations.map((one) => ({
        key: `conversation:${one.id}`,
        label: `${emphasise(one.name, query, bold)}${nameOf(one.id).suffix}`,
        tag: marksOf(one, t),
        target: { kind: "conversation", id: one.id },
      })),
    ],
    [t("commands"), commandRows(input)],
    [
      t("messages"),
      search.hits.map((hit) => {
        const { name, suffix } = nameOf(hit.conversationId);
        return hitRow(
          hit,
          `${name}${suffix}`,
          whoSaid(hit, agents, t),
          input,
          t,
        );
      }),
    ],
  ];
  if (named) {
    const [waiting, found, ...rest] = groups;
    groups.splice(0, groups.length, found!, waiting!, ...rest);
  }
  const targets = new Map<string, Target>();
  const items: ListItem[] = [];
  for (const [heading, rows] of groups) {
    if (rows.length === 0) continue;
    items.push({ heading });
    for (const { target, ...item } of rows) {
      items.push(item);
      targets.set(item.key, target);
    }
  }
  const latest = query === "" ? conversations[0] : undefined;
  return {
    items,
    targets,
    start: latest && `conversation:${latest.id}`,
    status: searchStatus(search, t),
  };
}
