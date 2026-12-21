/**
 * Engine-level causal-chain and depth cycle guard for event-triggered routines.
 *
 * Tracks the chain of routine IDs responsible for an in-flight execution (`AsyncLocalStorage`)
 * and propagates that provenance onto tasks mutated/created by a routine so both direct
 * (`A -> A`) and indirect (`A -> B -> A`, or depth >= `MAX_ROUTINE_CAUSAL_DEPTH`) cross-tick
 * trigger loops are deterministically suppressed without requiring hand-written TLA+ specs.
 */
import { AsyncLocalStorage } from "node:async_hooks";

/** Maximum causal hop depth allowed for chained routine-triggered events. */
export const MAX_ROUTINE_CAUSAL_DEPTH = 3;

const MAX_TRACKED_TASKS = 1_024;

export interface RoutineCausalContext {
  readonly routineId: string;
  readonly runId: string;
  readonly chain: readonly string[];
}

const causalStorage = new AsyncLocalStorage<RoutineCausalContext>();
const taskChains = new Map<string, readonly string[]>();

/** Run `fn` with the given routine causal context active across async boundaries. */
export function withRoutineCausalContext<T>(
  ctx: RoutineCausalContext,
  fn: () => Promise<T>,
): Promise<T> {
  return causalStorage.run(ctx, fn);
}

/** Return the active routine causal chain (empty outside any routine run). */
export function currentRoutineCausalChain(): readonly string[] {
  return causalStorage.getStore()?.chain ?? [];
}

/** Record causal routine provenance for a mutated or created task (bounded LRU). */
export function recordTaskCausalChain(
  taskId: string,
  chain: readonly string[],
): void {
  if (taskId === "" || chain.length === 0) return;
  if (taskChains.has(taskId)) taskChains.delete(taskId);
  taskChains.set(taskId, [...chain]);
  if (taskChains.size > MAX_TRACKED_TASKS) {
    const oldest = taskChains.keys().next().value;
    if (oldest !== undefined) taskChains.delete(oldest);
  }
}

/** Read causal routine provenance previously associated with `taskId`. */
export function taskCausalChain(taskId: string): readonly string[] | undefined {
  return taskChains.get(taskId);
}
