import { outgoing } from "./paste";

export interface Said {
  text: string;
  pastes: ReadonlyMap<number, string>;
}

export interface SentMessage extends Said {
  seq: number;
}

export interface KeptEntry extends Said {
  after: number;
}

export function recallList(
  sent: readonly SentMessage[],
  kept: readonly KeptEntry[],
): Said[] {
  const placed = [
    ...sent.map((message) => ({ said: message, seq: message.seq, order: 0 })),
    ...kept.map((entry, at) => ({
      said: entry,
      seq: entry.after,
      order: at + 1,
    })),
  ].sort((a, b) => a.seq - b.seq || a.order - b.order);
  const list: Said[] = [];
  let previous: string | undefined;
  for (const { said } of placed) {
    const whole = outgoing(said.text, said.pastes).text;
    if (whole !== previous) list.push(said);
    previous = whole;
  }
  return list.reverse();
}
