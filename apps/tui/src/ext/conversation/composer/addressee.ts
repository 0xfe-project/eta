import type { ConversationInfo } from "@eta/client-contracts";
import type { Translate } from "../../../i18n/messages";
import type { NamedMember } from "../facts";
import type { composerMessages } from "./messages";
import { visibleWidth } from "@earendil-works/pi-tui";
import { routeMessage } from "@eta/client-contracts/routing";
import { oneLine, truncateToWidth } from "../../../ui/text-width";

export interface HintInput {
  info: Pick<ConversationInfo, "kind" | "stewardId"> | undefined;
  members: readonly NamedMember[];
  waiting: readonly string[];
  suggestion: string | undefined;
  reviewKey: string | undefined;
  width: number;
  t: Translate<keyof (typeof composerMessages)["en"]>;
}

const SEPARATOR = " · ";
const LEAST_SUGGESTION_COLUMNS = 8;

function addressee({ info, members, t }: HintInput): string | undefined {
  if (info?.kind !== "group" || members.length < 2) return undefined;
  const { targets } = routeMessage(info.kind, {
    members: members.map((member) => member.id),
    mentions: [],
    steward: info.stewardId,
  });
  const names = members
    .filter((member) => targets.includes(member.id))
    .map((member) => member.name);
  return names.length === 0
    ? t("toNobody")
    : t("to", { name: names.join(t("nameSeparator")) });
}

function suggested(
  to: string | undefined,
  suggestion: string,
  { width, t }: HintInput,
): string {
  const head = to === undefined ? [] : [to];
  const roomBeside = (tail: readonly string[]) =>
    width - visibleWidth([...head, "", ...tail].join(SEPARATOR));
  const fill = [t("fill")];
  const tail = roomBeside(fill) >= LEAST_SUGGESTION_COLUMNS ? fill : [];
  const room = roomBeside(tail);
  if (room <= 0) return head.join(SEPARATOR);
  const cut = truncateToWidth(oneLine(suggestion), room);
  return [...head, cut, ...tail].join(SEPARATOR);
}

export function composerHint(input: HintInput): string {
  const { waiting, suggestion, reviewKey, width, t } = input;
  const to = addressee(input);
  if (suggestion !== undefined) return suggested(to, suggestion, input);
  if (to === undefined && waiting.length === 0) return t("hint");
  const name = waiting.join(t("nameSeparator"));
  const answer =
    waiting.length === 0
      ? []
      : [
          reviewKey === undefined
            ? t("waitsForYou", { name })
            : t("answerKey", { key: reviewKey, name }),
        ];
  const kept = [to ?? t("write"), ...answer];
  const full = [...kept, t("completions")].join(SEPARATOR);
  return visibleWidth(full) <= width ? full : kept.join(SEPARATOR);
}
