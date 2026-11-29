import { signal, Storage } from "nsh";

/** Command lines a person has run, per project. Output is not kept. */
const key = "eta.run-history.v1";
const maxPerProject = 20;

const history = signal<Record<string, string[]>>({});
let loaded = false;

function commandsOf(value: unknown): Record<string, string[]> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return {};
  const commands: Record<string, string[]> = {};
  for (const [id, entry] of Object.entries(value)) {
    if (Array.isArray(entry) && entry.every((item) => typeof item === "string"))
      commands[id] = entry;
  }
  return commands;
}

function load(): void {
  if (loaded) return;
  loaded = true;
  void Storage.getItem(key)
    .then((raw) => {
      if (raw === null) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      const stored = commandsOf(parsed);
      // Remembered before storage answered, so it wins over what storage held.
      history.update((current) => ({ ...stored, ...current }));
    })
    .catch(() => {});
}

/** Newest first. Empty until this device has run something in the project. */
export function runHistory(projectId: string): string[] {
  load();
  return history()[projectId] ?? [];
}

/** Remember a command line so it can be run again. The same line moves up. */
export function rememberRun(projectId: string, command: string): void {
  load();
  const text = command.trim();
  if (text === "") return;
  history.update((current) => {
    const next = [
      text,
      ...(current[projectId] ?? []).filter((item) => item !== text),
    ].slice(0, maxPerProject);
    const saved = { ...current, [projectId]: next };
    void Storage.setItem(key, JSON.stringify(saved)).catch(() => {});
    return saved;
  });
}
