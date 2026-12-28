import type { PathFlavor } from "./types";

/** Subdirectory under `<dataDir>` (`~/.eta`) holding Eta-managed group workspaces. */
export const MANAGED_GROUP_DIR = "group";

const MAX_SLUG_CODE_POINTS = 48;
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/iu;

/**
 * Convert a group name into a filesystem-safe, traversal-proof single directory segment.
 * Keeps Unicode letters/numbers/marks (e.g. CJK group names), collapses punctuation/spaces
 * to single hyphens, caps length so suffixes stay well under OS `NAME_MAX` byte limits,
 * and avoids Windows reserved device names.
 */
export function managedGroupSlug(rawName: string): string {
  const cleaned = rawName
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  const sliced = Array.from(cleaned)
    .slice(0, MAX_SLUG_CODE_POINTS)
    .join("")
    .replace(/-+$/g, "");
  if (sliced === "" || sliced === "." || sliced === "..") return "group";
  if (WINDOWS_RESERVED_NAME.test(sliced)) return `${sliced}-group`;
  return sliced;
}

/**
 * Preview display path for an Eta-managed group folder on POSIX (`~/.eta/group/<slug>`)
 * or Windows (`~\.eta\group\<slug>`).
 */
export function managedGroupDisplayPath(
  rawName: string,
  flavor: PathFlavor = "posix",
  options?: { placeholder?: string },
): string {
  const prefix =
    flavor === "win32"
      ? `~\\.eta\\${MANAGED_GROUP_DIR}\\`
      : `~/.eta/${MANAGED_GROUP_DIR}/`;
  if (rawName.trim() === "" && options?.placeholder !== undefined) {
    return `${prefix}${options.placeholder}`;
  }
  return `${prefix}${managedGroupSlug(rawName)}`;
}
