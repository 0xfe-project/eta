import type { MessageView } from "@eta/client-contracts";
import type { SentMessage } from "../composer/history";
import { folded } from "../composer/paste";
import { pasteBlocksOf } from "./paste-blocks";

function typedByTheUser(row: MessageView): boolean {
  return (
    row.author === "user" &&
    row.data.channel === undefined &&
    row.data.event === undefined &&
    row.text !== ""
  );
}

export function ownMessages(rows: readonly MessageView[]): SentMessage[] {
  return rows.filter(typedByTheUser).map((row) => ({
    seq: row.seq,
    ...folded(row.text, pasteBlocksOf(row.data, row.text) ?? [], 0),
  }));
}
