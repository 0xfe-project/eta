import type { MessageView } from "@eta/client-contracts";

export interface NextLine {
  text: string;
  follows: string | undefined;
}

const newestReply = (rows: readonly MessageView[]) =>
  rows.filter((row) => row.author === "agent").at(-1);

export function receivedNextLine(
  kept: NextLine | undefined,
  section: unknown,
  rows: readonly MessageView[],
): NextLine | undefined {
  const text = (section as { text?: unknown } | null | undefined)?.text;
  if (typeof text !== "string" || text.trim() === "") return undefined;
  const trimmed = text.trim();
  if (kept?.text === trimmed) return kept;
  const reply = newestReply(rows);
  return {
    text: trimmed,
    follows: reply?.status === "done" ? reply.id : undefined,
  };
}

export function currentNextLine(
  kept: NextLine | undefined,
  rows: readonly MessageView[],
): string | undefined {
  const reply = newestReply(rows);
  return reply?.status === "done" && reply.id === kept?.follows
    ? kept?.text
    : undefined;
}
