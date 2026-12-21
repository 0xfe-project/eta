import type { WatchRecord } from "./store";

export interface WatchLink {
  label: string;
  url: string;
}

const MAX_URL_LENGTH = 2048;
const MAX_LABEL_LENGTH = 200;
const REPO_RE = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const EFFECT_REPO_PR_RE = /^([\w.-]{1,100}\/[\w.-]{1,100})#(\d+)$/;
const EFFECT_PR_URL_RE = /(https?:\/\/\S+\/pull\/(\d+))/i;
const PULL_CHECKS_RE =
  /^https?:\/\/[^/]+\/[\w.-]+\/[\w.-]+\/pull\/(\d+)\/checks(?:[/?#]|$)/i;
const PULL_RE = /^https?:\/\/[^/]+\/[\w.-]+\/[\w.-]+\/pull\/(\d+)(?:[/?#]|$)/i;
const ACTIONS_RE = /^https?:\/\/[^/]+\/[\w.-]+\/[\w.-]+\/actions(?:[/?#]|$)/i;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Validate an optional explicit watch URL (`http:` / `https:` only, credentials stripped). */
export function validateWatchUrl(
  raw: unknown,
): { ok: true; url: string | undefined } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true, url: undefined };
  if (typeof raw !== "string")
    return { ok: false, message: "must be a valid http(s) URL" };
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.length > MAX_URL_LENGTH)
    return { ok: false, message: "must be a valid http(s) URL" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: "must be a valid http(s) URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    return { ok: false, message: "must use http: or https:" };
  if (parsed.username !== "" || parsed.password !== "") {
    parsed.username = "";
    parsed.password = "";
    return { ok: true, url: parsed.href };
  }
  return { ok: true, url: trimmed };
}

/** Validate a stored `probedLink` object on an ESM watch spec. */
export function validateProbedLink(raw: unknown): WatchLink | undefined {
  if (!isObject(raw)) return undefined;
  if (typeof raw.label !== "string") return undefined;
  const label = raw.label.trim();
  if (label === "" || label.length > MAX_LABEL_LENGTH) return undefined;
  const urlCheck = validateWatchUrl(raw.url);
  if (!urlCheck.ok || urlCheck.url === undefined) return undefined;
  return { label, url: urlCheck.url };
}

/** Derive a PR CI checks link from a GitHub PR reference or PR URL. */
export function githubPrChecksLink(input: {
  repo: string;
  number: number;
  prUrl?: string | null | undefined;
}): WatchLink | null {
  if (!Number.isSafeInteger(input.number) || input.number < 1) return null;
  if (typeof input.prUrl === "string" && input.prUrl.trim() !== "") {
    const checked = validateWatchUrl(input.prUrl);
    if (checked.ok && checked.url !== undefined) {
      try {
        const parsed = new URL(checked.url);
        const path = parsed.pathname.replace(/\/+$/, "");
        parsed.pathname = path.endsWith("/checks") ? path : `${path}/checks`;
        parsed.search = "";
        parsed.hash = "";
        return { label: `PR #${input.number} CI`, url: parsed.href };
      } catch {
        // Fall through to repo-based derivation.
      }
    }
  }
  if (REPO_RE.test(input.repo)) {
    return {
      label: `PR #${input.number} CI`,
      url: `https://github.com/${input.repo}/pull/${input.number}/checks`,
    };
  }
  return null;
}

/** Build a link label for a validated explicit `http(s)` URL. */
export function explicitUrlLink(url: string): WatchLink {
  const checksMatch = PULL_CHECKS_RE.exec(url);
  if (checksMatch) return { label: `PR #${checksMatch[1]} CI`, url };
  const pullMatch = PULL_RE.exec(url);
  if (pullMatch) return { label: `PR #${pullMatch[1]}`, url };
  if (ACTIONS_RE.test(url)) return { label: "CI", url };
  try {
    return { label: new URL(url).host || "CI", url };
  } catch {
    return { label: "CI", url };
  }
}

/** Resolve the clickable external link for a watch view. */
export function watchLinkOf(
  watch: Pick<WatchRecord, "mode" | "spec" | "lastResult" | "lastEffects">,
): WatchLink | null {
  if (isObject(watch.spec) && typeof watch.spec.url === "string") {
    const checked = validateWatchUrl(watch.spec.url);
    if (checked.ok && checked.url !== undefined) {
      return explicitUrlLink(checked.url);
    }
  }

  if (watch.mode === "declarative" && isObject(watch.spec)) {
    const probe = watch.spec.probe;
    if (isObject(probe) && probe.adapter === "github_pr") {
      const resultData =
        watch.lastResult?.adapter === "github_pr" &&
        isObject(watch.lastResult.data)
          ? watch.lastResult.data
          : undefined;
      const repo =
        typeof probe.repo === "string"
          ? probe.repo
          : typeof resultData?.repo === "string"
            ? resultData.repo
            : "";
      const number =
        typeof probe.number === "number"
          ? probe.number
          : typeof resultData?.number === "number"
            ? resultData.number
            : 0;
      const prUrl = typeof resultData?.url === "string" ? resultData.url : null;
      const derived = githubPrChecksLink({ repo, number, prUrl });
      if (derived !== null) return derived;
    }
  }

  if (isObject(watch.spec) && watch.spec.probedLink !== undefined) {
    const probed = validateProbedLink(watch.spec.probedLink);
    if (probed !== undefined) return probed;
  }

  for (let i = watch.lastEffects.length - 1; i >= 0; i -= 1) {
    const effect = watch.lastEffects[i]!;
    if (effect.name !== "watch.github.pr" && effect.name !== "probe.github_pr")
      continue;
    const repoMatch = EFFECT_REPO_PR_RE.exec(effect.detail.trim());
    if (repoMatch) {
      const derived = githubPrChecksLink({
        repo: repoMatch[1]!,
        number: Number(repoMatch[2]),
      });
      if (derived !== null) return derived;
    }
    const urlMatch = EFFECT_PR_URL_RE.exec(effect.detail);
    if (urlMatch) {
      const derived = githubPrChecksLink({
        repo: "",
        number: Number(urlMatch[2]),
        prUrl: urlMatch[1],
      });
      if (derived !== null) return derived;
    }
  }

  return null;
}
