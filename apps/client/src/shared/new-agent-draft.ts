import type { AgentRuntime, ThinkingLevel } from "@eta/client-contracts";

export type NewAgentStep = 1 | 2 | 3;

export interface NewAgentDraft {
  name: string;
  instructions: string;
  model: string;
  runtime: AgentRuntime;
  persona: string;
  plugins: string[];
  machineId: string | null;
  thinkingLevel: ThinkingLevel | null;
  customPersona: boolean;
  step: NewAgentStep;
}

/** In-progress New Agent drafts keyed by host, surviving navigation to Plugins Market. */
const drafts = new WeakMap<object, NewAgentDraft>();

export function readNewAgentDraft(host: object): NewAgentDraft | undefined {
  return drafts.get(host);
}

export function writeNewAgentDraft(host: object, draft: NewAgentDraft): void {
  drafts.set(host, draft);
}

export function clearNewAgentDraft(host: object): void {
  drafts.delete(host);
}
