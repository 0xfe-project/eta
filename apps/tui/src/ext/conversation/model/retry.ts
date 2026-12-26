import type { MessageView } from "@eta/client-contracts";

export function retryTarget(
  rows: readonly MessageView[],
): MessageView | undefined {
  return rows
    .filter(
      (row) =>
        row.author === "agent" &&
        (row.status === "failed" || row.status === "stopped"),
    )
    .at(-1);
}

export function retrySource(
  rows: readonly MessageView[],
  reply: MessageView,
): MessageView | undefined {
  const asked = rows.find(
    (row) =>
      row.author === "user" &&
      (row.id === reply.replyToId || row.id === reply.rootMessageId),
  );
  if (asked !== undefined) return asked;
  const before = rows.findIndex((row) => row.id === reply.id);
  return rows
    .slice(0, before >= 0 ? before : rows.length)
    .filter((row) => row.author === "user")
    .at(-1);
}
