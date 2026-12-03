/**
 * Pure TypeScript SemVer 2.0.0 comparator so upgrade-e2e scripts run under both
 * Bun and Xmas.JS (including compiled XMASPKG binaries) without `bun:` or `xmas:` imports.
 */
interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const SEMVER_RE =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const NUMERIC_RE = /^\d+$/;

function parseSemver(version: string): ParsedSemver {
  const match = SEMVER_RE.exec(version);
  if (match === null) throw new Error(`Invalid version: ${version}`);
  const rawPre = match[4];
  const prerelease = rawPre === undefined ? [] : rawPre.split(".");
  if (prerelease.some((part) => part === "")) {
    throw new Error(`Invalid version: ${version}`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

function compareIdentifiers(a: string, b: string): -1 | 0 | 1 {
  if (a === b) return 0;
  const aNum = NUMERIC_RE.test(a);
  const bNum = NUMERIC_RE.test(b);
  if (aNum && bNum) {
    const left = BigInt(a);
    const right = BigInt(b);
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (aNum) return -1;
  if (bNum) return 1;
  return a < b ? -1 : 1;
}

/** Compare two semantic versions by SemVer precedence (`-1`, `0`, or `1`). */
export function semverOrder(a: string, b: string): -1 | 0 | 1 {
  const left = parseSemver(a);
  const right = parseSemver(b);

  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;

  const leftPre = left.prerelease;
  const rightPre = right.prerelease;
  if (leftPre.length === 0 && rightPre.length === 0) return 0;
  if (leftPre.length === 0) return 1;
  if (rightPre.length === 0) return -1;

  const len = Math.min(leftPre.length, rightPre.length);
  for (let i = 0; i < len; i += 1) {
    const cmp = compareIdentifiers(leftPre[i]!, rightPre[i]!);
    if (cmp !== 0) return cmp;
  }
  if (leftPre.length === rightPre.length) return 0;
  return leftPre.length < rightPre.length ? -1 : 1;
}
