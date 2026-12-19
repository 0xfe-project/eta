/** Formats a task summary and optional deliverable PR URL for the native share sheet. */
export function buildTaskSharePayload(input: {
  number: number;
  title: string;
  statusLabel?: string | null;
  summary?: string | null;
  description?: string | null;
  primaryPrUrl?: string | null;
}): { title: string; text: string; url?: string } {
  const heading = `#${input.number} ${input.title.trim()}`.trim();
  const headerLine = input.statusLabel?.trim()
    ? `${heading} (${input.statusLabel.trim()})`
    : heading;
  const body = (
    input.summary?.trim() ||
    input.description?.trim() ||
    ""
  ).trim();
  const text = body ? `${headerLine}\n\n${body}` : headerLine;
  const prUrl = input.primaryPrUrl?.trim();
  return prUrl && /^https?:\/\//i.test(prUrl)
    ? { title: heading, text, url: prUrl }
    : { title: heading, text };
}
