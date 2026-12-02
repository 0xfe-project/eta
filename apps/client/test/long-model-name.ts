/** A runtime model name long enough to wrap in the model menu unless it is one line. */
export function longModelName(index: number) {
  const n = String(index).padStart(2, "0");
  return `Model ${n} ${"Northstar-Reasoning-Preview".repeat(4)} · OpenCode Zen`;
}
