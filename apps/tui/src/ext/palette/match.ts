import { fuzzyFilter } from "@earendil-works/pi-tui";

export const matching = <T>(
  items: readonly T[],
  query: string,
  name: (item: T) => string,
): T[] => fuzzyFilter([...items], query, name);

function marks(lower: string, token: string): [number, number][] {
  const whole = lower.indexOf(token);
  if (whole >= 0) return [[whole, whole + token.length]];
  const found: [number, number][] = [];
  let from = 0;
  for (const char of token) {
    const at = lower.indexOf(char, from);
    if (at < 0) return [];
    from = at + char.length;
    found.push([at, from]);
  }
  return found;
}

export function emphasise(
  name: string,
  query: string,
  bold: (text: string) => string,
): string {
  const lower = name.toLowerCase();
  const tokens = query
    .toLowerCase()
    .split(/[\s/]+/)
    .filter((token) => token !== "");
  const marked = new Set(
    tokens
      .flatMap((token) => marks(lower, token))
      .flatMap(([from, to]) =>
        Array.from({ length: to - from }, (_, at) => from + at),
      ),
  );
  let out = "";
  let at = 0;
  while (at < name.length) {
    const inside = marked.has(at);
    let end = at + 1;
    while (end < name.length && marked.has(end) === inside) end += 1;
    const run = name.slice(at, end);
    out += inside ? bold(run) : run;
    at = end;
  }
  return out;
}
