/**
 * Shared YAML frontmatter splitter for Markdown documents (`skills.ts`, `memory-store.ts`).
 */

export interface SplitFrontmatterResult {
  yamlText: string | undefined;
  body: string;
}

/**
 * Splits an optional `---` YAML frontmatter block from a Markdown document.
 * Normalizes `\r\n` and `\r` line endings to `\n`.
 */
export function splitFrontmatter(raw: string): SplitFrontmatterResult {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!/^---[ \t]*\n/.test(normalized)) {
    return { yamlText: undefined, body: normalized };
  }
  const firstNewline = normalized.indexOf("\n");
  const rest = normalized.slice(firstNewline + 1);
  const match = /(?:^|\n)---[ \t]*(?:\n|$)/.exec(rest);
  if (match === null) {
    return { yamlText: undefined, body: normalized };
  }
  const yamlEnd = match[0].startsWith("\n") ? match.index : 0;
  const yamlText = rest.slice(0, yamlEnd);
  const body = rest.slice(match.index + match[0].length);
  return { yamlText, body };
}
