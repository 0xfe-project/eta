import type { SessionSkillView } from "@eta/client-contracts";

export type SkillLookup =
  | { state: "found" | "missing" | "reading" | "unsupported" }
  | { state: "failed"; reason: string };

export class SkillList {
  private known: readonly SessionSkillView[] | undefined;
  private loading = false;
  private failure: string | undefined;
  private readonly load: () => Promise<readonly SessionSkillView[]> | undefined;
  private readonly changed: () => void;

  constructor(
    load: () => Promise<readonly SessionSkillView[]> | undefined,
    changed: () => void,
  ) {
    this.load = load;
    this.changed = changed;
  }

  get all(): readonly SessionSkillView[] {
    return this.known ?? [];
  }

  refresh(): boolean {
    if (this.loading) return true;
    const asked = this.load();
    if (asked === undefined) return false;
    this.loading = true;
    asked.then(
      (skills) => {
        this.loading = false;
        this.failure = undefined;
        this.known = skills;
        this.changed();
      },
      (error: unknown) => {
        this.loading = false;
        this.failure = error instanceof Error ? error.message : String(error);
      },
    );
    return true;
  }

  ensure(): void {
    if (this.known === undefined && this.failure === undefined) this.refresh();
  }

  lookUp(name: string): SkillLookup {
    if (this.known?.some((skill) => skill.name === name))
      return { state: "found" };
    const { failure, known } = this;
    this.failure = undefined;
    if (!this.refresh()) return { state: "unsupported" };
    if (known !== undefined) return { state: "missing" };
    return failure === undefined
      ? { state: "reading" }
      : { state: "failed", reason: failure };
  }
}
