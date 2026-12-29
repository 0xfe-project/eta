const punctuation = "，。！？、；：,.!?;:";

/** The editor takes literal prefixes. Plain text can also contain other whitespace. */
export const menuPrefixes = [" ", "\n", "\t", ...punctuation];
export const mentionPrefixes = [...menuPrefixes, "(", "（"];

function boundary(char: string | undefined) {
  return char === undefined || /\s/.test(char) || punctuation.includes(char);
}

export function startsMention(text: string, at: number) {
  const before = text[at - 1];
  return boundary(before) || before === "(" || before === "（";
}

/** Names can contain spaces and punctuation. Try the longest complete label first. */
export function mentionMatcher<T extends { label: string }>(
  mentions: readonly T[],
) {
  const labels = mentions
    .filter((mention) => mention.label)
    .sort((a, b) => b.label.length - a.label.length);
  return (text: string, at: number) => {
    if (!startsMention(text, at)) return undefined;
    return labels.find(({ label }) => {
      if (!text.startsWith(label, at + 1)) return false;
      const after = text[at + 1 + label.length];
      return boundary(after) || after === ")" || after === "）";
    });
  };
}
