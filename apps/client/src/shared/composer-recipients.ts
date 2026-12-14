import type { StickyTarget } from "@eta/client-contracts/composer-target";

/**
 * Toggle a member chip against the currently resolved recipient ids.
 * Deselecting the last explicit member clears sticky targeting (`undefined`),
 * returning the composer to its default (steward, or none when no steward exists).
 */
export function toggleStickyRecipient(
  currentIds: readonly string[],
  agentId: string,
): StickyTarget | undefined {
  const next = currentIds.includes(agentId)
    ? currentIds.filter((entry) => entry !== agentId)
    : [...currentIds, agentId];
  return next.length > 0 ? next : undefined;
}
