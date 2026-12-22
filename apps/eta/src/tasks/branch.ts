/**
 * Pure git branch validation, sanitization, 3-tier number-free resolution, and `base` ref checks.
 *
 * Nothing in this module reads or accepts `task.number`: branch names are semantic strings derived
 * from the caller's optional request, the task's title, or the task's UUID prefix.
 */

const MAX_BRANCH_LENGTH = 120;
const MAX_DERIVED_LENGTH = 48;
const MIN_SANITIZED_ALNUM = 3;
const REFS_HEADS_PREFIX = "refs/heads/";

const RESERVED_GIT_NAMES = new Set([
  "HEAD",
  "FETCH_HEAD",
  "ORIG_HEAD",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "BISECT_HEAD",
  "REBASE_HEAD",
]);

const TRUNK_NAMES = new Set(["main", "master"]);

const INVALID_BRANCH_CHARS = /[ ~^:?*[\]]/;
const ASCII_BRANCH_RE = /^[A-Za-z0-9._/-]+$/;
const HEX_40_RE = /^[0-9a-f]{40}$/i;
const CONVENTIONAL_DIRTY_RE = /^([a-z]{2,16})(?:\(([^)/]+)\))?:(.+)$/i;
const CONVENTIONAL_TITLE_RE =
  /^(feat|fix|bugfix|hotfix|refactor|docs?|tests?|chore|ci|build|perf|style)(?:\(([^)]*)\))?:(.*)$/i;

const PREFIX_MAP: Readonly<Record<string, string>> = {
  feat: "feat",
  feature: "feat",
  perf: "feat",
  style: "feat",
  fix: "fix",
  fixes: "fix",
  fixed: "fix",
  bug: "fix",
  bugfix: "fix",
  hotfix: "fix",
  crash: "fix",
  broken: "fix",
  repair: "fix",
  refactor: "refactor",
  cleanup: "refactor",
  restructure: "refactor",
  simplify: "refactor",
  decouple: "refactor",
  doc: "docs",
  docs: "docs",
  readme: "docs",
  documentation: "docs",
  changelog: "docs",
  test: "test",
  tests: "test",
  testing: "test",
  vitest: "test",
  e2e: "test",
  coverage: "test",
  chore: "chore",
  bump: "chore",
  upgrade: "chore",
  deps: "chore",
  release: "chore",
  lint: "chore",
  ci: "chore",
  build: "chore",
};

const PREFIX_WORDS = new Set([
  "feat",
  "feature",
  "fix",
  "refactor",
  "doc",
  "docs",
  "test",
  "tests",
  "chore",
]);

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function stripRefsHeads(value: string): string {
  return value.startsWith(REFS_HEADS_PREFIX)
    ? value.slice(REFS_HEADS_PREFIX.length)
    : value;
}

/**
 * Validate a git `base` reference without rewriting numeric strings or `#N` shortcuts.
 * Empty string passes through so callers can distinguish absent from explicit HEAD override.
 */
export function validateBaseRef(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (trimmed.startsWith("-")) {
    throw new Error(
      `invalid base reference "${trimmed}": must not start with "-"`,
    );
  }
  if (hasControlChars(trimmed)) {
    throw new Error("invalid base reference: contains control characters");
  }
  return trimmed;
}

/** Stable 8-character lowercase hex identifier derived from a task id (never from `task.number`). */
export function shortTaskId(taskId: string): string {
  const hex = taskId.replace(/[^0-9a-f]/gi, "").toLowerCase();
  if (hex.length >= 8) return hex.slice(0, 8);
  const alnum = taskId
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 8);
  return (alnum || "00000000").padEnd(8, "0");
}

/** Validate a branch name against `git-check-ref-format(1)`, reserved git names, trunk, and `base`. */
export function validateGitBranchName(
  raw: string,
  options?: { base?: string | null | undefined },
): { ok: true; branch: string } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  const branch = stripRefsHeads(trimmed);
  if (branch.length === 0) {
    return { ok: false, reason: "branch name is empty" };
  }
  if (branch.length > MAX_BRANCH_LENGTH) {
    return {
      ok: false,
      reason: `branch name exceeds ${MAX_BRANCH_LENGTH} characters`,
    };
  }
  if (branch.startsWith("-")) {
    return { ok: false, reason: "branch name must not start with '-'" };
  }
  if (branch.startsWith("/") || branch.endsWith("/")) {
    return { ok: false, reason: "branch name must not start or end with '/'" };
  }
  if (
    branch.includes("..") ||
    branch.includes("@{") ||
    branch.includes("//") ||
    branch.includes("\\")
  ) {
    return {
      ok: false,
      reason: "branch name contains an invalid git sequence",
    };
  }
  if (
    hasControlChars(branch) ||
    INVALID_BRANCH_CHARS.test(branch) ||
    !ASCII_BRANCH_RE.test(branch)
  ) {
    return { ok: false, reason: "branch name contains invalid git characters" };
  }
  for (const segment of branch.split("/")) {
    if (
      segment.length === 0 ||
      segment.startsWith(".") ||
      segment.endsWith(".") ||
      segment.toLowerCase().endsWith(".lock")
    ) {
      return { ok: false, reason: `invalid branch path segment "${segment}"` };
    }
  }
  if (branch === "@" || RESERVED_GIT_NAMES.has(branch.toUpperCase())) {
    return { ok: false, reason: `"${branch}" is a reserved git name` };
  }
  if (HEX_40_RE.test(branch)) {
    return { ok: false, reason: "branch name must not be a 40-char hex OID" };
  }
  if (TRUNK_NAMES.has(branch.toLowerCase())) {
    return { ok: false, reason: `branch name must not be trunk "${branch}"` };
  }
  const baseTrim = options?.base?.trim() ?? "";
  if (baseTrim !== "") {
    const baseStripped = stripRefsHeads(baseTrim);
    if (branch === baseTrim || branch === baseStripped) {
      return {
        ok: false,
        reason: `branch name must not equal base "${baseTrim}"`,
      };
    }
  }
  return { ok: true, branch };
}

/** Tier 2: normalize a dirty requested branch into lowercase kebab-case segments, or null if unrecoverable. */
export function sanitizeBranchName(
  raw: string,
  options?: { base?: string | null | undefined },
): string | null {
  const stripped = stripRefsHeads(raw.trim());
  if (
    stripped === "" ||
    stripped.startsWith("-") ||
    stripped.includes("..") ||
    hasControlChars(stripped)
  ) {
    return null;
  }
  for (const segment of stripped.split("/")) {
    if (segment.toLowerCase().endsWith(".lock")) return null;
  }

  const colonIdx = stripped.indexOf(":");
  const slashIdx = stripped.indexOf("/");
  let normalized = stripped;
  if (colonIdx !== -1 && (slashIdx === -1 || colonIdx < slashIdx)) {
    const match = CONVENTIONAL_DIRTY_RE.exec(stripped);
    if (match !== null) {
      const scope = match[2]?.trim();
      normalized = `${match[1]}/${scope ? `${scope}-` : ""}${match[3]!.trim()}`;
    }
  }

  const segments = normalized
    .split("/")
    .map((segment) =>
      segment
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^[-.]+|[-.]+$/g, ""),
    )
    .filter(
      (segment) =>
        segment.length > 0 && !segment.toLowerCase().endsWith(".lock"),
    );

  if (segments.length === 0) return null;
  let candidate = segments.join("/");
  if (candidate.length > MAX_BRANCH_LENGTH) {
    candidate = candidate.slice(0, MAX_BRANCH_LENGTH).replace(/[-./]+$/g, "");
  }
  if ((candidate.match(/[a-z0-9]/g)?.length ?? 0) < MIN_SANITIZED_ALNUM) {
    return null;
  }
  const checked = validateGitBranchName(candidate, options);
  return checked.ok ? checked.branch : null;
}

/** Preview a draft's requested branch without storing invalid, trunk, or unrecoverable values. */
export function previewRequestedBranch(
  requestedBranch: string | null | undefined,
  options?: { base?: string | null | undefined },
): string | undefined {
  if (requestedBranch === undefined || requestedBranch === null) {
    return undefined;
  }
  if (requestedBranch.trim() === "") return undefined;
  const direct = validateGitBranchName(requestedBranch, options);
  if (direct.ok) return direct.branch;
  return sanitizeBranchName(requestedBranch, options) ?? undefined;
}

function capDerivedSlug(prefix: string, slug: string): string {
  const maxSlug = Math.max(1, MAX_DERIVED_LENGTH - prefix.length - 1);
  if (slug.length <= maxSlug) return `${prefix}/${slug}`;
  const cutAt = slug.lastIndexOf("-", maxSlug);
  const clipped =
    cutAt > 0
      ? slug.slice(0, cutAt)
      : slug.slice(0, maxSlug).replace(/-+$/g, "");
  return `${prefix}/${clipped || slug.slice(0, maxSlug)}`;
}

function deriveFromTitle(
  title: string,
  taskId: string,
  options?: { base?: string | null | undefined },
): string {
  const fallbackBase = `work/${shortTaskId(taskId)}`;
  const header = CONVENTIONAL_TITLE_RE.exec(title.trim());
  let prefix: string;
  let words: string[];
  if (header !== null) {
    prefix = PREFIX_MAP[header[1]!.toLowerCase()] ?? "feat";
    const remainder = `${header[2] ?? ""} ${header[3]!.trim()}`;
    words = remainder.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  } else {
    words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    if (words.length === 0) {
      return validateGitBranchName(fallbackBase, options).ok
        ? fallbackBase
        : `${fallbackBase}-2`;
    }
    const matched = words.find((word) => PREFIX_MAP[word] !== undefined);
    prefix = matched !== undefined ? PREFIX_MAP[matched]! : "feat";
    if (words.length > 1 && PREFIX_WORDS.has(words[0]!)) {
      words = words.slice(1);
    }
  }

  if (words.length === 0) {
    return validateGitBranchName(fallbackBase, options).ok
      ? fallbackBase
      : `${fallbackBase}-2`;
  }

  const derived = capDerivedSlug(prefix, words.join("-"));
  if (validateGitBranchName(derived, options).ok) return derived;
  const withId = `${derived}-${shortTaskId(taskId)}`;
  if (validateGitBranchName(withId, options).ok) return withId;
  return validateGitBranchName(fallbackBase, options).ok
    ? fallbackBase
    : `${fallbackBase}-2`;
}

/**
 * 3-tier non-throwing branch resolver:
 * 1. Valid `requestedBranch` kept verbatim (with optional `refs/heads/` stripped).
 * 2. Dirty `requestedBranch` sanitized into lowercase kebab-case if valid with >= 3 alnum chars.
 * 3. Derived conventional prefix + ASCII slug from `title`, or `work/<first-8-hex-of-task-id>`.
 */
export function resolveTaskBranch(input: {
  requestedBranch?: string | null | undefined;
  title: string;
  taskId: string;
  base?: string | null | undefined;
}): string {
  const options = { base: input.base };
  const raw = input.requestedBranch?.trim() ?? "";
  if (raw !== "") {
    const direct = validateGitBranchName(raw, options);
    if (direct.ok) return direct.branch;
    const sanitized = sanitizeBranchName(raw, options);
    if (sanitized !== null) return sanitized;
  }
  return deriveFromTitle(input.title, input.taskId, options);
}

/** Append `-2`, `-3`, ... until `candidate` does not collide with `taken` or `base`. */
export function dedupeBranchName(
  candidate: string,
  taken: ReadonlySet<string>,
  options?: { base?: string | null | undefined; taskId?: string | undefined },
): string {
  if (!taken.has(candidate) && validateGitBranchName(candidate, options).ok) {
    return candidate;
  }
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const tail = `-${suffix}`;
    const stem = candidate
      .slice(0, MAX_BRANCH_LENGTH - tail.length)
      .replace(/[-./]+$/g, "");
    const next = `${stem || "work"}${tail}`;
    if (!taken.has(next) && validateGitBranchName(next, options).ok) {
      return next;
    }
  }
  const idTail = `-${shortTaskId(options?.taskId ?? crypto.randomUUID())}`;
  const stem = candidate
    .slice(0, MAX_BRANCH_LENGTH - idTail.length)
    .replace(/[-./]+$/g, "");
  return `${stem || "work"}${idTail}`;
}
