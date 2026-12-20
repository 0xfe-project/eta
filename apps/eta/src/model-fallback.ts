import type { RunOutcome } from "@eta/client-contracts";
import type { KernelModels } from "@eta/core";
import process from "node:process";
import { acpAgentId } from "@eta/runtime-acp";
import { parseModelId } from "@eta/server";
import { isQuotaFailure } from "./quota";

interface Turn {
  agentId: string | undefined;
  runtime: string;
  primary: string | null;
  images: boolean;
  models: () => KernelModels | undefined;
  acpModels: (id: string) => Promise<readonly { id: string }[]>;
  current: () => Promise<string | undefined>;
  select: (model: string) => Promise<unknown>;
  run: () => Promise<RunOutcome>;
  keepGoing: () => boolean;
  warn: (message: string) => void;
}

function backups(agentId: string, warn: Turn["warn"]): string[] {
  const raw = process.env.ETA_AGENT_BACKUP_MODELS;
  if (!raw) return [];
  try {
    const config: unknown = JSON.parse(raw);
    if (config && typeof config === "object" && !Array.isArray(config)) {
      if (!Object.hasOwn(config, agentId)) return [];
      const list = (config as Record<string, unknown>)[agentId];
      if (Array.isArray(list) && list.every((id) => typeof id === "string"))
        return list;
    }
  } catch {
    // Never echo configuration into the log.
  }
  warn(
    "[eta] invalid ETA_AGENT_BACKUP_MODELS; expected agent IDs mapped to arrays of model names",
  );
  return [];
}

function retryable(result: RunOutcome): boolean {
  return (
    result.status === "failed" &&
    isQuotaFailure(result) &&
    !result.partialOutput &&
    !result.activity?.length &&
    (!result.text.trim() || result.text.trim() === result.error?.trim()) &&
    !result.process?.some(
      (step) =>
        step.type === "tool" ||
        step.type === "steer" ||
        (step.type === "text" && step.text.trim() !== result.error?.trim()),
    )
  );
}

// Change only this session's model. The account layer has already had its chance
// on the current model; the catalog validates names, never supplies candidates.
export async function runWithBackups(turn: Turn): Promise<RunOutcome> {
  let result = await turn.run();
  if (!turn.agentId || !retryable(result) || !turn.keepGoing()) return result;
  const candidates = backups(turn.agentId, turn.warn);
  if (!candidates.length) return result;
  const acp = acpAgentId(turn.runtime);
  if (acp === undefined && turn.runtime !== "eta") return result;
  const current = await turn.current();
  // A session may still be on a backup from an earlier turn. Its agent's
  // explicit primary is eligible again, but never cycle within a turn.
  if (turn.primary && current && candidates.includes(current))
    candidates.unshift(turn.primary);
  const choices = acp === undefined ? undefined : await turn.acpModels(acp);
  for (const model of new Set(candidates)) {
    if (model === current || !/^[^:\s]+:\S+$/.test(model)) continue;
    const { provider, modelId } = parseModelId(model);
    if (choices !== undefined) {
      if (provider !== turn.runtime || !choices.some((m) => m.id === modelId))
        continue;
    } else {
      const known = turn.models()?.getModel(provider, modelId);
      if (!known || (turn.images && !known.input?.includes("image"))) continue;
    }
    if (!turn.keepGoing()) break;
    await turn.select(model);
    if (!turn.keepGoing()) return { status: "aborted", text: "", thinking: "" };
    result = await turn.run();
    if (!retryable(result)) break;
  }
  return result;
}
