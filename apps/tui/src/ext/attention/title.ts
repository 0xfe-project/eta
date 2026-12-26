import { oneLine, truncateToWidth } from "../../ui/text-width";

const NAME_COLUMNS = 40;
const RUNNING_MARK = "●";

export function terminalTitle(facts: {
  waiting: number;
  running: boolean;
  name: string;
}): string {
  const name = truncateToWidth(oneLine(facts.name).trim(), NAME_COLUMNS);
  return [
    facts.waiting > 0 ? `(${facts.waiting})` : "",
    facts.running ? RUNNING_MARK : "",
    name === "" ? "eta" : `eta · ${name}`,
  ]
    .filter(Boolean)
    .join(" ");
}
