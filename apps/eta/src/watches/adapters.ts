/**
 * What a watch may look at (#1285, D2 and F2): two read-only adapters, `github_pr` and `http`, with
 * one result shape between them.
 *
 * - `github_pr` asks GitHub about a pull request and its checks. With a token the host has (its
 *   environment, or the one saved under Settings, Update) it asks the API itself with `fetch`;
 *   without one it runs `gh pr view --json` and `gh pr checks --json` on the task's machine, where
 *   `gh` may already be signed in. Either way the answer is the same {@link GithubPrData}.
 * - `http` is one GET, and says its status and body.
 *
 * Both only read. Every request has its own deadline (an `AbortSignal`), on top of the caller's
 * signal. What comes back is redacted (the token itself, and the shapes credentials come in) and
 * fits in {@link WATCH_RESULT_CAP} bytes as JSON: a long body is cut, a long list of checks keeps
 * its counts and loses its tail. A probe never throws: what went wrong is in `error`.
 */
import type { SshTransport } from "@eta/ssh";
import { Buffer } from "node:buffer";
import { shellQuote } from "@eta/ssh";
import { scrub } from "../diagnostics/scrub";

/** The most a probe's result may take, as UTF-8 JSON. */
export const WATCH_RESULT_CAP = 16 * 1024;

/** How long one request may take when the caller does not say. */
const WATCH_REQUEST_TIMEOUT_MS = 10_000;

/** The environment variables a GitHub token is read from, in order. */
const TOKEN_ENV = ["GH_TOKEN", "GITHUB_TOKEN"] as const;

const GITHUB_API = "https://api.github.com";

/** A check, as `gh pr checks` sorts them. */
type CheckBucket = "pass" | "fail" | "pending" | "skipping" | "cancel";

interface GithubCheck {
  name: string;
  /** The workflow a check run belongs to, when GitHub says. */
  workflow: string | null;
  bucket: CheckBucket;
  /** GitHub's own word for it (`SUCCESS`, `IN_PROGRESS`, `failure`, …), upper-cased. */
  state: string;
  url: string | null;
}

interface GithubPrData {
  repo: string;
  number: number;
  title: string;
  /** `merged` is a closed pull request that was merged. */
  state: "open" | "closed" | "merged";
  draft: boolean;
  /** `true` if mergeable, `false` if conflicting, `null` if GitHub has not computed it yet. */
  mergeable: boolean | null;
  /** Lowercased GitHub mergeability state (`"clean"`, `"dirty"`, `"unstable"`, `"blocked"`, `"behind"`, `"draft"`, `"unknown"`), or `null`. */
  mergeableState: string | null;
  headSha: string;
  author?: string | null;
  headBranch?: string | null;
  baseBranch?: string | null;
  additions?: number | null;
  deletions?: number | null;
  url: string;
  /** Every check, counted before the list was cut to fit. */
  summary: Record<CheckBucket, number> & { total: number };
  checks: GithubCheck[];
}

interface HttpData {
  url: string;
  status: number;
  contentType: string | null;
  body: string;
}

interface ProbeBase {
  /** Whether the outside world answered with what was asked for. */
  ok: boolean;
  /** Whether something was cut to fit {@link WATCH_RESULT_CAP}. */
  truncated: boolean;
  elapsedMs: number;
  /** What went wrong, redacted; set only when `ok` is false. */
  error?: string;
  /** The request ran out of time (its own deadline, not the caller's signal). */
  timedOut?: boolean;
}

export type WatchProbeResult =
  | (ProbeBase & {
      adapter: "github_pr";
      /** `api`: the host asked GitHub with a token. `gh`: the task's machine ran `gh`. */
      via: "api" | "gh";
      data: GithubPrData | null;
    })
  | (ProbeBase & { adapter: "http"; data: HttpData | null });

export interface GithubPrInput {
  /** `owner/name`. */
  repo: string;
  number: number;
}

export interface HttpInput {
  url: string;
}

interface ProbeOptions {
  /** The caller's own cancel (a tick's deadline, a realm being killed). */
  signal?: AbortSignal | undefined;
  /** Each request's own deadline. */
  timeoutMs?: number | undefined;
}

export interface WatchAdapterDeps {
  /** A GitHub token the host has, if any. Asked once per probe. */
  githubToken: () => string | undefined | Promise<string | undefined>;
  /** How to run `gh` on the task's machine, when there is no token. */
  transport?: (() => SshTransport) | undefined;
  fetch?: typeof fetch | undefined;
  now?: () => number;
}

/** The token the host would ask GitHub with: its environment first, then what was saved for github.com. */
export function hostGithubToken(
  env: NodeJS.ProcessEnv,
  saved?: { host: string; token: string } | undefined,
): string | undefined {
  for (const name of TOKEN_ENV) {
    const token = env[name]?.trim();
    if (token) return token;
  }
  return saved?.host === "github.com" && saved.token !== ""
    ? saved.token
    : undefined;
}

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;

const bytes = (text: string): number => Buffer.byteLength(text, "utf8");

/** The longest start of `text` that takes at most `max` UTF-8 bytes. */
function cutBytes(text: string, max: number): string {
  if (bytes(text) <= max) return text;
  const cut = Buffer.from(text, "utf8").subarray(0, Math.max(0, max));
  // A character split in two decodes to U+FFFD at the end: drop it.
  return cut.toString("utf8").replace(/�+$/, "");
}

const reason = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The caller's signal and a deadline of this request's own. */
function deadline(options: ProbeOptions): {
  signal: AbortSignal;
  timedOut: () => boolean;
} {
  const timeout = AbortSignal.timeout(
    options.timeoutMs ?? WATCH_REQUEST_TIMEOUT_MS,
  );
  const signal =
    options.signal === undefined
      ? timeout
      : AbortSignal.any([options.signal, timeout]);
  return { signal, timedOut: () => timeout.aborted };
}

class ProbeError extends Error {
  readonly timedOut: boolean;
  constructor(message: string, timedOut = false) {
    super(message);
    this.timedOut = timedOut;
  }
}

function bucketOfRun(status: string, conclusion: string | null): CheckBucket {
  if (status !== "completed") return "pending";
  switch (conclusion) {
    case "success":
    case "neutral":
      return "pass";
    case "skipped":
      return "skipping";
    case "cancelled":
      return "cancel";
    default:
      return "fail";
  }
}

function bucketOfStatus(state: string): CheckBucket {
  if (state === "success") return "pass";
  if (state === "pending") return "pending";
  return "fail";
}

const BUCKETS: readonly CheckBucket[] = [
  "pass",
  "fail",
  "pending",
  "skipping",
  "cancel",
];

function summarize(checks: readonly GithubCheck[]): GithubPrData["summary"] {
  const summary = {
    total: checks.length,
    pass: 0,
    fail: 0,
    pending: 0,
    skipping: 0,
    cancel: 0,
  };
  for (const check of checks) summary[check.bucket] += 1;
  return summary;
}

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";
const strOrNull = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

// ---- GitHub over the API --------------------------------------------------------------------

async function apiGet(
  doFetch: typeof fetch,
  path: string,
  token: string,
  options: ProbeOptions,
): Promise<unknown> {
  const { signal, timedOut } = deadline(options);
  let response: Response;
  try {
    response = await doFetch(`${GITHUB_API}${path}`, {
      method: "GET",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
        "user-agent": "eta-watch",
      },
      signal,
      redirect: "follow",
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const message = (() => {
        try {
          return str((JSON.parse(text) as { message?: unknown }).message);
        } catch {
          return "";
        }
      })();
      throw new ProbeError(
        `GitHub answered ${response.status}${message ? `: ${message}` : ""}`,
      );
    }
    return await response.json();
  } catch (error) {
    if (error instanceof ProbeError) throw error;
    if (timedOut())
      throw new ProbeError(`GitHub did not answer in time (${path})`, true);
    throw new ProbeError(reason(error));
  }
}

async function prOverApi(
  doFetch: typeof fetch,
  token: string,
  input: GithubPrInput,
  options: ProbeOptions,
): Promise<GithubPrData> {
  const base = `/repos/${input.repo}`;
  const pr = (await apiGet(
    doFetch,
    `${base}/pulls/${input.number}`,
    token,
    options,
  )) as Record<string, unknown>;
  const head = (pr.head ?? {}) as Record<string, unknown>;
  const baseObj = (pr.base ?? {}) as Record<string, unknown>;
  const userObj = (pr.user ?? {}) as Record<string, unknown>;
  const sha = str(head.sha);
  const ref = encodeURIComponent(sha);
  const [runs, statuses] = await Promise.all([
    apiGet(
      doFetch,
      `${base}/commits/${ref}/check-runs?per_page=100`,
      token,
      options,
    ),
    apiGet(
      doFetch,
      `${base}/commits/${ref}/status?per_page=100`,
      token,
      options,
    ),
  ]);
  const checks: GithubCheck[] = [];
  for (const run of ((runs as { check_runs?: unknown[] }).check_runs ??
    []) as Record<string, unknown>[]) {
    const status = str(run.status);
    const conclusion = strOrNull(run.conclusion);
    const app = (run.app ?? {}) as Record<string, unknown>;
    checks.push({
      name: str(run.name),
      workflow: strOrNull(app.name),
      bucket: bucketOfRun(status, conclusion),
      state: (conclusion ?? status).toUpperCase(),
      url: strOrNull(run.html_url) ?? strOrNull(run.details_url),
    });
  }
  for (const status of ((statuses as { statuses?: unknown[] }).statuses ??
    []) as Record<string, unknown>[]) {
    const state = str(status.state);
    checks.push({
      name: str(status.context),
      workflow: null,
      bucket: bucketOfStatus(state),
      state: state.toUpperCase(),
      url: strOrNull(status.target_url),
    });
  }
  const merged = pr.merged === true || strOrNull(pr.merged_at) !== null;
  return {
    repo: input.repo,
    number: input.number,
    title: str(pr.title),
    state: merged ? "merged" : pr.state === "closed" ? "closed" : "open",
    draft: pr.draft === true,
    mergeable: typeof pr.mergeable === "boolean" ? pr.mergeable : null,
    mergeableState: strOrNull(pr.mergeable_state)?.toLowerCase() ?? null,
    headSha: sha,
    author: strOrNull(userObj.login),
    headBranch: strOrNull(head.ref),
    baseBranch: strOrNull(baseObj.ref),
    additions: typeof pr.additions === "number" ? pr.additions : null,
    deletions: typeof pr.deletions === "number" ? pr.deletions : null,
    url: str(pr.html_url),
    summary: summarize(checks),
    checks,
  };
}

// ---- GitHub through `gh` on the machine -----------------------------------------------------

/** `gh`'s exit when checks are still pending: its output is still the answer. */
const GH_PENDING = 8;

async function ghJson(
  transport: SshTransport,
  args: string[],
  options: ProbeOptions,
  /** Exit codes besides 0 whose stdout is still JSON to read. */
  answers: readonly number[] = [],
): Promise<{ json: unknown; stderr: string }> {
  const { signal, timedOut } = deadline(options);
  const script = ["gh", ...args].map(shellQuote).join(" ");
  const result = await transport.run(script, {
    signal,
    timeoutMs: options.timeoutMs ?? WATCH_REQUEST_TIMEOUT_MS,
  });
  if (result.timedOut === true || timedOut())
    throw new ProbeError(
      `gh ${args[0]} ${args[1]} did not finish in time`,
      true,
    );
  if (signal.aborted) throw new ProbeError("cancelled");
  if (result.code === 127)
    throw new ProbeError("gh is not installed on the task's machine");
  const stdout = result.stdout.trim();
  if (stdout !== "" && (result.code === 0 || answers.includes(result.code)))
    try {
      return { json: JSON.parse(stdout), stderr: result.stderr };
    } catch {
      // Not JSON: say what gh said instead.
    }
  throw new ProbeError(
    result.stderr.trim() ||
      `gh ${args[0]} ${args[1]} exited with ${result.code}`,
  );
}

async function prOverGh(
  transport: SshTransport,
  input: GithubPrInput,
  options: ProbeOptions,
): Promise<GithubPrData> {
  const number = String(input.number);
  const { json: view } = await ghJson(
    transport,
    [
      "pr",
      "view",
      number,
      "--repo",
      input.repo,
      "--json",
      "number,title,state,isDraft,mergeable,mergeStateStatus,headRefOid,headRefName,baseRefName,additions,deletions,url,author",
    ],
    options,
  );
  let listed: unknown = [];
  try {
    listed = (
      await ghJson(
        transport,
        [
          "pr",
          "checks",
          number,
          "--repo",
          input.repo,
          "--json",
          "name,state,bucket,link,workflow",
        ],
        options,
        // 8: some are pending. 1 with JSON: some failed.
        [GH_PENDING, 1],
      )
    ).json;
  } catch (error) {
    // A pull request with no checks yet is an answer, not a failure.
    if (
      !(error instanceof ProbeError) ||
      !/no checks reported/i.test(error.message)
    )
      throw error;
  }
  const pr = view as Record<string, unknown>;
  const checks: GithubCheck[] = (
    Array.isArray(listed) ? (listed as Record<string, unknown>[]) : []
  ).map((check) => {
    const bucket = str(check.bucket) as CheckBucket;
    return {
      name: str(check.name),
      workflow: strOrNull(check.workflow),
      bucket: BUCKETS.includes(bucket) ? bucket : "pending",
      state: str(check.state).toUpperCase(),
      url: strOrNull(check.link),
    };
  });
  const state = str(pr.state).toLowerCase();
  const ghMergeable = str(pr.mergeable).toUpperCase();
  const mergeable =
    ghMergeable === "MERGEABLE"
      ? true
      : ghMergeable === "CONFLICTING"
        ? false
        : null;
  return {
    repo: input.repo,
    number: typeof pr.number === "number" ? pr.number : input.number,
    title: str(pr.title),
    state:
      state === "merged" ? "merged" : state === "closed" ? "closed" : "open",
    draft: pr.isDraft === true,
    mergeable,
    mergeableState: strOrNull(pr.mergeStateStatus)?.toLowerCase() ?? null,
    headSha: str(pr.headRefOid),
    author: strOrNull(((pr.author ?? {}) as Record<string, unknown>).login),
    headBranch: strOrNull(pr.headRefName),
    baseBranch: strOrNull(pr.baseRefName),
    additions: typeof pr.additions === "number" ? pr.additions : null,
    deletions: typeof pr.deletions === "number" ? pr.deletions : null,
    url: str(pr.url),
    summary: summarize(checks),
    checks,
  };
}

// ---- Fitting and redacting ------------------------------------------------------------------

/** Every string in `value`, scrubbed of `secrets` and of what looks like a credential. */
function redactDeep<T>(value: T, secrets: readonly string[]): T {
  if (typeof value === "string") return scrub(value, secrets) as T;
  if (Array.isArray(value))
    return value.map((item) => redactDeep(item, secrets)) as T;
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        redactDeep(item, secrets),
      ]),
    ) as T;
  return value;
}

const size = (value: unknown): number => bytes(JSON.stringify(value));

/** The result, cut until it fits {@link WATCH_RESULT_CAP}. */
function fit(result: WatchProbeResult): WatchProbeResult {
  if (size(result) <= WATCH_RESULT_CAP) return result;
  if (result.adapter === "http" && result.data !== null) {
    const data = result.data;
    const shell = { ...result, truncated: true, data: { ...data, body: "" } };
    // JSON escapes can make a byte of body take up to six: halve until it fits.
    let room = WATCH_RESULT_CAP - size(shell);
    let body = cutBytes(data.body, room);
    while (
      room > 0 &&
      size({ ...shell, data: { ...data, body } }) > WATCH_RESULT_CAP
    ) {
      room = Math.floor(room / 2);
      body = cutBytes(data.body, room);
    }
    return { ...shell, data: { ...data, body } };
  }
  if (result.adapter === "github_pr" && result.data !== null) {
    const data = result.data;
    // Failing and pending checks first: they are what a watch waits on.
    const order: Record<CheckBucket, number> = {
      fail: 0,
      pending: 1,
      cancel: 2,
      pass: 3,
      skipping: 4,
    };
    const checks = [...data.checks].sort(
      (a, b) => order[a.bucket] - order[b.bucket],
    );
    let keep = checks.length;
    const at = (n: number): WatchProbeResult => ({
      ...result,
      truncated: true,
      data: {
        ...data,
        title: cutBytes(data.title, 1024),
        checks: checks.slice(0, n),
      },
    });
    while (keep > 0 && size(at(keep)) > WATCH_RESULT_CAP)
      keep = Math.floor(keep * 0.75);
    return at(keep);
  }
  return {
    ...result,
    truncated: true,
    error: cutBytes(result.error ?? "", WATCH_RESULT_CAP / 2),
  };
}

function finish(
  result: WatchProbeResult,
  secrets: readonly string[],
): WatchProbeResult {
  return fit(redactDeep(result, secrets));
}

// ---- The adapters ---------------------------------------------------------------------------

export async function probeGithubPr(
  deps: WatchAdapterDeps,
  input: GithubPrInput,
  options: ProbeOptions = {},
): Promise<WatchProbeResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const token = (await deps.githubToken())?.trim() || undefined;
  const via = token !== undefined ? "api" : "gh";
  const secrets = token === undefined ? [] : [token];
  const done = (
    rest: Pick<WatchProbeResult, "ok" | "error" | "timedOut"> & {
      data: GithubPrData | null;
    },
  ): WatchProbeResult =>
    finish(
      {
        adapter: "github_pr",
        via,
        truncated: false,
        elapsedMs: now() - started,
        ...rest,
      },
      secrets,
    );
  if (
    !REPO.test(input.repo) ||
    !Number.isSafeInteger(input.number) ||
    input.number < 1
  )
    return done({
      ok: false,
      data: null,
      error: "a pull request is owner/name and a positive number",
    });
  try {
    if (token !== undefined)
      return done({
        ok: true,
        data: await prOverApi(deps.fetch ?? fetch, token, input, options),
      });
    if (deps.transport === undefined)
      return done({
        ok: false,
        data: null,
        error:
          "no GitHub token on the host, and no machine to run gh on: set GH_TOKEN or save a token under Settings, Update",
      });
    return done({
      ok: true,
      data: await prOverGh(deps.transport(), input, options),
    });
  } catch (error) {
    return done({
      ok: false,
      data: null,
      error: reason(error),
      ...(error instanceof ProbeError && error.timedOut
        ? { timedOut: true }
        : {}),
    });
  }
}

/** The address as it may be shown: no user, and no value of a parameter named like a secret. */
function shownUrl(url: URL): string {
  const shown = new URL(url.href);
  shown.username = "";
  shown.password = "";
  return shown.href;
}

export async function probeHttp(
  deps: Pick<WatchAdapterDeps, "fetch" | "now">,
  input: HttpInput,
  options: ProbeOptions = {},
): Promise<WatchProbeResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  let url: URL;
  try {
    url = new URL(input.url);
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw new Error("only http and https");
  } catch (error) {
    return finish(
      {
        adapter: "http",
        ok: false,
        truncated: false,
        elapsedMs: 0,
        data: null,
        error: `not an address to GET: ${reason(error)}`,
      },
      [],
    );
  }
  // What the address itself carries is never repeated back.
  const secrets = [
    decodeURIComponent(url.username),
    decodeURIComponent(url.password),
  ].filter((value) => value !== "");
  const shown = shownUrl(url);
  const { signal, timedOut } = deadline(options);
  try {
    const response = await (deps.fetch ?? fetch)(url.href, {
      method: "GET",
      signal,
      redirect: "follow",
      headers: { "user-agent": "eta-watch" },
    });
    const body = await readCapped(response, signal);
    return finish(
      {
        adapter: "http",
        ok: response.ok,
        truncated: body.cut,
        elapsedMs: now() - started,
        data: {
          url: shown,
          status: response.status,
          contentType: response.headers.get("content-type"),
          body: body.text,
        },
        ...(response.ok ? {} : { error: `answered ${response.status}` }),
      },
      secrets,
    );
  } catch (error) {
    const late = timedOut();
    return finish(
      {
        adapter: "http",
        ok: false,
        truncated: false,
        elapsedMs: now() - started,
        data: null,
        error: late ? `${shown} did not answer in time` : reason(error),
        ...(late ? { timedOut: true } : {}),
      },
      secrets,
    );
  }
}

/** The body, read no further than the cap (a body may be endless), then decoded. */
async function readCapped(
  response: Response,
  signal: AbortSignal,
): Promise<{ text: string; cut: boolean }> {
  if (response.body === null) return { text: "", cut: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let cut = false;
  try {
    for (;;) {
      if (signal.aborted) throw signal.reason;
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.byteLength;
      if (length > WATCH_RESULT_CAP) {
        cut = true;
        break;
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const all = Buffer.concat(chunks);
  const text = cutBytes(all.toString("utf8"), WATCH_RESULT_CAP);
  return { text, cut };
}

/**
 * When a `github_pr` watch wakes with at least one failing check while other checks are still
 * pending, surface the failing and pending checks explicitly and guide the choice between acting
 * now vs. waiting for the full CI run to finish (using `pending === 0` so a follow-up watch does
 * not immediately re-trigger on the existing failure).
 */
export function partialCiFailureGuidance(
  result: unknown,
  toolName: "wait_for" | "wait_external",
): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const r = result as Record<string, unknown>;
  if (r.ok === false || r.adapter !== "github_pr") return undefined;
  const data = r.data;
  if (!data || typeof data !== "object") return undefined;
  const d = data as Record<string, unknown>;
  const summary = d.summary;
  if (!summary || typeof summary !== "object") return undefined;
  const s = summary as Record<string, unknown>;
  const fail = typeof s.fail === "number" ? s.fail : 0;
  const pending = typeof s.pending === "number" ? s.pending : 0;
  if (fail <= 0 || pending <= 0) return undefined;

  const checks = Array.isArray(d.checks) ? d.checks : [];
  const namesOf = (bucket: "fail" | "pending"): string[] => {
    const names: string[] = [];
    for (const entry of checks) {
      if (!entry || typeof entry !== "object") continue;
      const c = entry as Record<string, unknown>;
      if (c.bucket !== bucket || typeof c.name !== "string") continue;
      const wf =
        typeof c.workflow === "string" && c.workflow.trim() !== ""
          ? `${c.workflow} / `
          : "";
      names.push(`${wf}${c.name}`);
    }
    return names;
  };
  const fmtNames = (names: string[], total: number): string => {
    if (names.length === 0) return "";
    const shown = names.slice(0, 5).join(", ");
    const extra = total > 5 ? `, +${total - 5} more` : "";
    return ` (${shown}${extra})`;
  };

  const failedNames = namesOf("fail");
  const pendingNames = namesOf("pending");
  const failLabel = fail === 1 ? "1 check failed" : `${fail} checks failed`;
  const pendingLabel =
    pending === 1
      ? "1 check is still pending"
      : `${pending} checks are still pending`;

  return [
    "## CI failure while checks are still running",
    "",
    `${failLabel}${fmtNames(failedNames, fail)}, while ${pendingLabel}${fmtNames(pendingNames, pending)}.`,
    "",
    "Choose how to proceed:",
    "- **Handle now**: inspect the failed job logs and fix or rerun immediately (best for clear lint/typecheck/code errors or known transient runner failures).",
    `- **Wait for the full run**: if remaining jobs may report additional failures to fix together, call \`${toolName}\` again waiting on \`data.summary.pending == 0\` (do **not** reuse \`data.summary.fail > 0\` alone or the new watch will wake immediately).`,
  ].join("\n");
}
