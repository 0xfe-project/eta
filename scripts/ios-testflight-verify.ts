import { Buffer } from "node:buffer";
import { createSign } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export type TestFlightVerificationState =
  | "ios_job_not_executed"
  | "ios_job_cancelled"
  | "ipa_not_uploaded"
  | "processing"
  | "processed_valid"
  | "processing_failed"
  | "testflight_available";

export type UploadStatus = "uploaded" | "not_uploaded" | "failed" | "cancelled";

export interface IosUploadStateFile {
  status: UploadStatus;
  reason?: string;
  missingSecrets?: string[];
  tagVersion?: string;
  shortVersion?: string;
  buildNumber?: string;
  uploadedAt?: string;
}

export interface BetaLocalizationInfo {
  locale: string;
  hasWhatsNew: boolean;
}

export interface AppStoreBuildSnapshot {
  buildId: string;
  buildNumber: string;
  shortVersion: string | null;
  uploadedDate: string | null;
  processingState: string;
  expired: boolean;
  usesNonExemptEncryption: boolean | null;
  internalBuildState: string | null;
  externalBuildState: string | null;
  autoNotifyEnabled: boolean | null;
  betaBuildLocalizations: BetaLocalizationInfo[];
}

export interface StateTransition {
  at: string;
  state: TestFlightVerificationState;
  processingState: string | null;
  internalBuildState: string | null;
  externalBuildState: string | null;
  detail: string;
}

export interface VerificationResult {
  state: TestFlightVerificationState;
  exitCode: number;
  summary: string;
  detail: string;
  timedOut: boolean;
  tagVersion?: string;
  shortVersion?: string;
  buildNumber?: string;
  missingSecrets?: string[];
  snapshot?: AppStoreBuildSnapshot | null;
  transitions: StateTransition[];
  polls: number;
  elapsedMs: number;
}

export interface AppStoreConnectCredentials {
  appId: string;
  issuerId: string;
  keyId: string;
  privateKeyPem: string;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface VerifyOptions {
  prepareJobResult?: string;
  buildJobResult?: string;
  uploadState?: IosUploadStateFile | null;
  tagVersion?: string;
  shortVersion?: string;
  buildNumber?: string;
  credentials?: Partial<AppStoreConnectCredentials>;
  apiBaseUrl?: string;
  pollIntervalMs?: number;
  timeoutMs?: number;
  maxConsecutiveErrors?: number;
  fetchFn?: FetchLike;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  log?: (line: string) => void;
}

interface JsonApiResource {
  type?: unknown;
  id?: unknown;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: unknown } | undefined>;
}

interface JsonApiBuildsResponse {
  data?: JsonApiResource[];
  included?: JsonApiResource[];
  errors?: Array<{
    status?: string;
    code?: string;
    title?: string;
    detail?: string;
  }>;
}

export const DEFAULT_ASC_API_BASE_URL = "https://api.appstoreconnect.apple.com";
export const DEFAULT_POLL_INTERVAL_MS = 30_000;
export const DEFAULT_TIMEOUT_MS = 30 * 60_000;
export const DEFAULT_MAX_CONSECUTIVE_ERRORS = 5;
const JWT_MAX_TTL_SECONDS = 1200;
const JWT_REFRESH_AFTER_MS = 10 * 60_000;

export const STATE_LABELS: Record<TestFlightVerificationState, string> = {
  ios_job_not_executed: "Skipped — iOS job not executed",
  ios_job_cancelled: "Cancelled — iOS job cancelled",
  ipa_not_uploaded: "Not uploaded — IPA not uploaded to App Store Connect",
  processing: "Processing — IPA uploaded, waiting for Apple processing",
  processed_valid:
    "Processed (VALID) — Apple processing succeeded, not yet available in TestFlight",
  processing_failed: "Failed — Apple processing failed",
  testflight_available: "Available — Build is available in TestFlight",
};

const TESTFLIGHT_READY_INTERNAL_STATES = new Set([
  "READY_FOR_BETA_TESTING",
  "IN_BETA_TESTING",
]);

const TESTFLIGHT_READY_EXTERNAL_STATES = new Set(["IN_BETA_TESTING"]);

const PROCESSING_FAILED_STATES = new Set(["FAILED", "INVALID"]);

export function deriveIosShortVersion(
  version: string | undefined,
): string | undefined {
  if (!version) return undefined;
  const trimmed = version.trim();
  if (!trimmed) return undefined;
  const dashIndex = trimmed.indexOf("-");
  return dashIndex === -1 ? trimmed : trimmed.slice(0, dashIndex);
}

export function normalizePrivateKeyPem(rawKey: string): string {
  const normalized = rawKey.includes("\\n")
    ? rawKey.replace(/\\n/g, "\n")
    : rawKey;
  return `${normalized.trim()}\n`;
}

export function createAppStoreConnectJwt(options: {
  issuerId: string;
  keyId: string;
  privateKeyPem: string;
  nowSeconds?: number;
  ttlSeconds?: number;
}): string {
  const iat = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.min(
    Math.max(1, options.ttlSeconds ?? JWT_MAX_TTL_SECONDS),
    JWT_MAX_TTL_SECONDS,
  );
  const header = Buffer.from(
    JSON.stringify({ alg: "ES256", kid: options.keyId, typ: "JWT" }),
    "utf8",
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: options.issuerId,
      iat,
      exp: iat + ttl,
      aud: "appstoreconnect-v1",
    }),
    "utf8",
  ).toString("base64url");
  const signingInput = `${header}.${payload}`;
  const signer = createSign("SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign({
    key: normalizePrivateKeyPem(options.privateKeyPem),
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${signature.toString("base64url")}`;
}

export function buildAppStoreConnectBuildsUrl(options: {
  apiBaseUrl?: string;
  appId: string;
  shortVersion?: string;
  buildNumber: string;
}): string {
  const base = (options.apiBaseUrl ?? DEFAULT_ASC_API_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const url = new URL(`${base}/v1/builds`);
  url.searchParams.set("filter[app]", options.appId);
  if (options.shortVersion) {
    url.searchParams.set(
      "filter[preReleaseVersion.version]",
      options.shortVersion,
    );
  }
  url.searchParams.set("filter[version]", options.buildNumber);
  url.searchParams.set(
    "include",
    "buildBetaDetail,preReleaseVersion,betaBuildLocalizations",
  );
  url.searchParams.set("sort", "-uploadedDate");
  url.searchParams.set("limit", "5");
  return url.toString();
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function parseBuildSnapshot(
  body: unknown,
  expectedBuildNumber: string,
): AppStoreBuildSnapshot | null {
  const response = asRecord(body) as JsonApiBuildsResponse | null;
  if (
    !response ||
    !Array.isArray(response.data) ||
    response.data.length === 0
  ) {
    return null;
  }

  const build =
    response.data.find(
      (item) => asString(item.attributes?.version) === expectedBuildNumber,
    ) ?? response.data[0];

  if (!build || typeof build.id !== "string") {
    return null;
  }

  const included = Array.isArray(response.included) ? response.included : [];
  const findIncluded = (
    type: string,
    id: string | null,
  ): JsonApiResource | undefined => {
    if (!id) return undefined;
    return included.find((res) => res.type === type && res.id === id);
  };

  const betaDetailRel = asRecord(build.relationships?.buildBetaDetail?.data);
  const betaDetail = findIncluded(
    "buildBetaDetails",
    asString(betaDetailRel?.id),
  );

  const preReleaseRel = asRecord(build.relationships?.preReleaseVersion?.data);
  const preRelease = findIncluded(
    "preReleaseVersions",
    asString(preReleaseRel?.id),
  );

  const localizationRels = Array.isArray(
    build.relationships?.betaBuildLocalizations?.data,
  )
    ? build.relationships.betaBuildLocalizations.data
    : [];
  const betaBuildLocalizations: BetaLocalizationInfo[] = [];
  for (const rel of localizationRels) {
    const relRec = asRecord(rel);
    const loc = findIncluded("betaBuildLocalizations", asString(relRec?.id));
    const locale = asString(loc?.attributes?.locale);
    if (locale) {
      const whatsNew = asString(loc?.attributes?.whatsNew);
      betaBuildLocalizations.push({
        locale,
        hasWhatsNew: whatsNew !== null && whatsNew.trim().length > 0,
      });
    }
  }

  const attrs = build.attributes ?? {};
  const betaAttrs = betaDetail?.attributes ?? {};

  return {
    buildId: build.id,
    buildNumber: asString(attrs.version) ?? expectedBuildNumber,
    shortVersion: asString(preRelease?.attributes?.version),
    uploadedDate: asString(attrs.uploadedDate),
    processingState: asString(attrs.processingState) ?? "UNKNOWN",
    expired: asBoolean(attrs.expired) ?? false,
    usesNonExemptEncryption: asBoolean(attrs.usesNonExemptEncryption),
    internalBuildState: asString(betaAttrs.internalBuildState),
    externalBuildState: asString(betaAttrs.externalBuildState),
    autoNotifyEnabled: asBoolean(betaAttrs.autoNotifyEnabled),
    betaBuildLocalizations,
  };
}

export interface SnapshotEvaluation {
  state: TestFlightVerificationState;
  terminal: boolean;
  exitCode: number;
  detail: string;
}

export function evaluateBuildSnapshot(
  snapshot: AppStoreBuildSnapshot | null,
): SnapshotEvaluation {
  if (!snapshot) {
    return {
      state: "processing",
      terminal: false,
      exitCode: 1,
      detail:
        "IPA uploaded; waiting for the build to appear in App Store Connect.",
    };
  }

  const processing = snapshot.processingState.toUpperCase();
  const internalState = snapshot.internalBuildState?.toUpperCase() ?? null;
  const externalState = snapshot.externalBuildState?.toUpperCase() ?? null;

  if (PROCESSING_FAILED_STATES.has(processing)) {
    return {
      state: "processing_failed",
      terminal: true,
      exitCode: 1,
      detail: `App Store Connect reported build processingState=${processing}.`,
    };
  }

  if (processing !== "VALID") {
    return {
      state: "processing",
      terminal: false,
      exitCode: 1,
      detail: `Apple is still processing the build (processingState=${processing}).`,
    };
  }

  if (snapshot.expired || internalState === "EXPIRED") {
    return {
      state: "processing_failed",
      terminal: true,
      exitCode: 1,
      detail: "Build is marked expired in App Store Connect.",
    };
  }

  if (
    internalState === "PROCESSING_EXCEPTION" ||
    externalState === "PROCESSING_EXCEPTION"
  ) {
    return {
      state: "processing_failed",
      terminal: true,
      exitCode: 1,
      detail: `App Store Connect reported a TestFlight processing exception (internal=${internalState ?? "unknown"}, external=${externalState ?? "unknown"}).`,
    };
  }

  if (
    internalState === "MISSING_EXPORT_COMPLIANCE" ||
    externalState === "MISSING_EXPORT_COMPLIANCE"
  ) {
    return {
      state: "processed_valid",
      terminal: true,
      exitCode: 1,
      detail: `Apple processing succeeded (VALID), but TestFlight is blocked on Export Compliance (internal=${internalState ?? "unknown"}, external=${externalState ?? "unknown"}, usesNonExemptEncryption=${String(snapshot.usesNonExemptEncryption)}).`,
    };
  }

  if (
    (internalState !== null &&
      TESTFLIGHT_READY_INTERNAL_STATES.has(internalState)) ||
    (externalState !== null &&
      TESTFLIGHT_READY_EXTERNAL_STATES.has(externalState))
  ) {
    return {
      state: "testflight_available",
      terminal: true,
      exitCode: 0,
      detail: `Build is available in TestFlight (processingState=VALID, internal=${internalState ?? "unknown"}, external=${externalState ?? "unknown"}).`,
    };
  }

  return {
    state: "processed_valid",
    terminal: false,
    exitCode: 1,
    detail: `Apple processing succeeded (VALID); waiting for TestFlight beta state to become ready (internal=${internalState ?? "pending"}, external=${externalState ?? "pending"}).`,
  };
}

function listMissingAscSecrets(
  credentials?: Partial<AppStoreConnectCredentials>,
): string[] {
  const missing: string[] = [];
  if (!credentials?.appId?.trim()) missing.push("NSH_APP_STORE_APP_ID");
  if (!credentials?.issuerId?.trim()) missing.push("NSH_APP_STORE_ISSUER_ID");
  if (!credentials?.keyId?.trim()) missing.push("NSH_APP_STORE_KEY_ID");
  if (!credentials?.privateKeyPem?.trim())
    missing.push("NSH_APP_STORE_PRIVATE_KEY");
  return missing;
}

function formatApiErrorDetail(status: number, body: unknown): string {
  const parsed = asRecord(body) as JsonApiBuildsResponse | null;
  const firstError = Array.isArray(parsed?.errors)
    ? parsed.errors[0]
    : undefined;
  if (firstError) {
    const parts = [firstError.code, firstError.title, firstError.detail].filter(
      Boolean,
    );
    if (parts.length > 0) {
      return `HTTP ${status}: ${parts.join(" — ")}`;
    }
  }
  return `HTTP ${status}`;
}

export async function verifyTestFlightBuild(
  options: VerifyOptions,
): Promise<VerificationResult> {
  const nowFn = options.nowFn ?? Date.now;
  const sleepFn =
    options.sleepFn ??
    ((ms: number) =>
      new Promise<void>((resolvePromise) => setTimeout(resolvePromise, ms)));
  const fetchFn = options.fetchFn ?? fetch;
  const log =
    options.log ?? ((line: string) => process.stdout.write(`${line}\n`));

  const startMs = nowFn();
  const tagVersion = options.uploadState?.tagVersion ?? options.tagVersion;
  const shortVersion =
    options.uploadState?.shortVersion ??
    options.shortVersion ??
    deriveIosShortVersion(tagVersion);
  const buildNumber = options.uploadState?.buildNumber ?? options.buildNumber;

  const makeImmediateResult = (
    state: TestFlightVerificationState,
    exitCode: number,
    detail: string,
    extra?: { missingSecrets?: string[] },
  ): VerificationResult => ({
    state,
    exitCode,
    summary: STATE_LABELS[state],
    detail,
    timedOut: false,
    tagVersion,
    shortVersion,
    buildNumber,
    missingSecrets: extra?.missingSecrets,
    snapshot: null,
    transitions: [],
    polls: 0,
    elapsedMs: Math.max(0, nowFn() - startMs),
  });

  // 1. Check job execution / cancellation / upload state before hitting App Store Connect.
  const uploadState = options.uploadState;
  const buildResult = options.buildJobResult?.trim().toLowerCase();
  const prepareResult = options.prepareJobResult?.trim().toLowerCase();

  if (uploadState) {
    if (uploadState.status === "cancelled") {
      return makeImmediateResult(
        "ios_job_cancelled",
        0,
        uploadState.reason ||
          "The iOS build job was cancelled before TestFlight upload completed.",
      );
    }

    if (uploadState.status === "not_uploaded") {
      if (uploadState.reason === "missing_secrets") {
        const missing = uploadState.missingSecrets ?? [];
        const list = missing.length > 0 ? ` (${missing.join(", ")})` : "";
        return makeImmediateResult(
          "ipa_not_uploaded",
          0,
          `iOS signing or App Store Connect credentials were not configured${list}; the IPA was attached to the GitHub release only.`,
          { missingSecrets: missing },
        );
      }
      return makeImmediateResult(
        "ipa_not_uploaded",
        1,
        uploadState.reason ||
          "The iOS IPA was not uploaded to App Store Connect.",
      );
    }

    if (uploadState.status === "failed") {
      return makeImmediateResult(
        "ipa_not_uploaded",
        1,
        uploadState.reason ||
          "The iOS build or TestFlight upload step failed before completion.",
      );
    }
  } else {
    if (
      buildResult === "skipped" ||
      prepareResult === "failure" ||
      prepareResult === "skipped"
    ) {
      return makeImmediateResult(
        "ios_job_not_executed",
        0,
        `The iOS build job did not execute (prepare=${prepareResult ?? "unknown"}, build=${buildResult ?? "unknown"}).`,
      );
    }

    if (buildResult === "cancelled" || prepareResult === "cancelled") {
      return makeImmediateResult(
        "ios_job_cancelled",
        0,
        `The iOS build job was cancelled (prepare=${prepareResult ?? "unknown"}, build=${buildResult ?? "unknown"}).`,
      );
    }

    if (buildResult === "failure") {
      return makeImmediateResult(
        "ipa_not_uploaded",
        1,
        "The build job failed and did not produce an iOS TestFlight upload record.",
      );
    }

    return makeImmediateResult(
      "ios_job_not_executed",
      0,
      "No iOS upload record was found for this workflow run.",
    );
  }

  // 2. Upload succeeded — validate credentials & build metadata before polling.
  const missingAsc = listMissingAscSecrets(options.credentials);
  if (missingAsc.length > 0) {
    return makeImmediateResult(
      "ipa_not_uploaded",
      1,
      `IPA upload was recorded, but App Store Connect verification credentials are missing (${missingAsc.join(", ")}).`,
      { missingSecrets: missingAsc },
    );
  }

  if (!buildNumber) {
    return makeImmediateResult(
      "processing_failed",
      1,
      "Cannot query App Store Connect without an iOS build number.",
    );
  }

  const creds: AppStoreConnectCredentials = {
    appId: options.credentials!.appId!.trim(),
    issuerId: options.credentials!.issuerId!.trim(),
    keyId: options.credentials!.keyId!.trim(),
    privateKeyPem: options.credentials!.privateKeyPem!,
  };

  const url = buildAppStoreConnectBuildsUrl({
    apiBaseUrl: options.apiBaseUrl,
    appId: creds.appId,
    shortVersion,
    buildNumber,
  });

  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxConsecutiveErrors =
    options.maxConsecutiveErrors ?? DEFAULT_MAX_CONSECUTIVE_ERRORS;

  let jwt = "";
  let jwtMintedAt = -Infinity;
  const getJwt = (): string => {
    const now = nowFn();
    if (!jwt || now - jwtMintedAt >= JWT_REFRESH_AFTER_MS) {
      jwt = createAppStoreConnectJwt({
        issuerId: creds.issuerId,
        keyId: creds.keyId,
        privateKeyPem: creds.privateKeyPem,
        nowSeconds: Math.floor(now / 1000),
      });
      jwtMintedAt = now;
    }
    return jwt;
  };

  const transitions: StateTransition[] = [];
  const recordTransition = (
    evaluation: SnapshotEvaluation,
    snapshot: AppStoreBuildSnapshot | null,
  ): void => {
    const prev = transitions[transitions.length - 1];
    const processingState = snapshot?.processingState ?? null;
    const internalBuildState = snapshot?.internalBuildState ?? null;
    const externalBuildState = snapshot?.externalBuildState ?? null;
    if (
      !prev ||
      prev.state !== evaluation.state ||
      prev.processingState !== processingState ||
      prev.internalBuildState !== internalBuildState ||
      prev.externalBuildState !== externalBuildState
    ) {
      const entry: StateTransition = {
        at: new Date(nowFn()).toISOString(),
        state: evaluation.state,
        processingState,
        internalBuildState,
        externalBuildState,
        detail: evaluation.detail,
      };
      transitions.push(entry);
      log(`[ios-testflight] ${entry.state}: ${entry.detail}`);
    }
  };

  let polls = 0;
  let consecutiveErrors = 0;
  let lastSnapshot: AppStoreBuildSnapshot | null = null;
  let lastEvaluation: SnapshotEvaluation = evaluateBuildSnapshot(null);

  while (true) {
    polls += 1;
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${getJwt()}`,
          Accept: "application/json",
        },
      });
    } catch (error) {
      consecutiveErrors += 1;
      const message = error instanceof Error ? error.message : String(error);
      log(
        `[ios-testflight] transient network error (${consecutiveErrors}/${maxConsecutiveErrors}): ${message}`,
      );
      if (consecutiveErrors >= maxConsecutiveErrors) {
        return {
          state: "processing_failed",
          exitCode: 1,
          summary: STATE_LABELS.processing_failed,
          detail: `App Store Connect API request failed after ${consecutiveErrors} consecutive network errors: ${message}`,
          timedOut: false,
          tagVersion,
          shortVersion,
          buildNumber,
          snapshot: lastSnapshot,
          transitions,
          polls,
          elapsedMs: Math.max(0, nowFn() - startMs),
        };
      }
      if (nowFn() - startMs >= timeoutMs) break;
      await sleepFn(pollIntervalMs);
      continue;
    }

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (response.status === 401 || response.status === 403) {
      return {
        state: "processing_failed",
        exitCode: 1,
        summary: STATE_LABELS.processing_failed,
        detail: `App Store Connect authentication failed (${formatApiErrorDetail(response.status, body)}).`,
        timedOut: false,
        tagVersion,
        shortVersion,
        buildNumber,
        snapshot: lastSnapshot,
        transitions,
        polls,
        elapsedMs: Math.max(0, nowFn() - startMs),
      };
    }

    if (!response.ok) {
      consecutiveErrors += 1;
      const detail = formatApiErrorDetail(response.status, body);
      log(
        `[ios-testflight] App Store Connect API error (${consecutiveErrors}/${maxConsecutiveErrors}): ${detail}`,
      );
      if (consecutiveErrors >= maxConsecutiveErrors) {
        return {
          state: "processing_failed",
          exitCode: 1,
          summary: STATE_LABELS.processing_failed,
          detail: `App Store Connect API returned errors ${consecutiveErrors} times in a row (${detail}).`,
          timedOut: false,
          tagVersion,
          shortVersion,
          buildNumber,
          snapshot: lastSnapshot,
          transitions,
          polls,
          elapsedMs: Math.max(0, nowFn() - startMs),
        };
      }
      if (nowFn() - startMs >= timeoutMs) break;
      await sleepFn(pollIntervalMs);
      continue;
    }

    consecutiveErrors = 0;
    lastSnapshot = parseBuildSnapshot(body, buildNumber);
    lastEvaluation = evaluateBuildSnapshot(lastSnapshot);
    recordTransition(lastEvaluation, lastSnapshot);

    if (lastEvaluation.terminal) {
      return {
        state: lastEvaluation.state,
        exitCode: lastEvaluation.exitCode,
        summary: STATE_LABELS[lastEvaluation.state],
        detail: lastEvaluation.detail,
        timedOut: false,
        tagVersion,
        shortVersion,
        buildNumber,
        snapshot: lastSnapshot,
        transitions,
        polls,
        elapsedMs: Math.max(0, nowFn() - startMs),
      };
    }

    const elapsed = nowFn() - startMs;
    if (elapsed >= timeoutMs) {
      break;
    }

    const remaining = timeoutMs - elapsed;
    await sleepFn(Math.min(pollIntervalMs, remaining));
  }

  const elapsedMs = Math.max(0, nowFn() - startMs);
  const timeoutMinutes = Math.round((timeoutMs / 60_000) * 10) / 10;
  const timeoutDetail =
    lastEvaluation.state === "processed_valid"
      ? `Timed out after ${timeoutMinutes}m: Apple processing succeeded (VALID), but TestFlight availability did not settle (${lastEvaluation.detail}).`
      : `Timed out after ${timeoutMinutes}m waiting for Apple to finish processing the uploaded build (${lastEvaluation.detail}).`;

  return {
    state: lastEvaluation.state,
    exitCode: 1,
    summary: `${STATE_LABELS[lastEvaluation.state]} (timed out)`,
    detail: timeoutDetail,
    timedOut: true,
    tagVersion,
    shortVersion,
    buildNumber,
    snapshot: lastSnapshot,
    transitions,
    polls,
    elapsedMs,
  };
}

export function formatStepSummaryMarkdown(result: VerificationResult): string {
  const lines: string[] = [
    "## iOS TestFlight Verification",
    "",
    `**Status:** ${result.summary} (\`${result.state}\`)`,
    "",
    `${result.detail}`,
    "",
    "| Field | Value |",
    "| --- | --- |",
    `| State | \`${result.state}\` |`,
  ];

  if (result.tagVersion) {
    lines.push(`| Release version | \`${result.tagVersion}\` |`);
  }
  if (result.shortVersion) {
    lines.push(`| iOS short version | \`${result.shortVersion}\` |`);
  }
  if (result.buildNumber) {
    lines.push(`| Build number | \`${result.buildNumber}\` |`);
  }
  if (result.missingSecrets && result.missingSecrets.length > 0) {
    lines.push(
      `| Missing secrets | ${result.missingSecrets.map((s) => `\`${s}\``).join(", ")} |`,
    );
  }

  if (result.snapshot) {
    const s = result.snapshot;
    lines.push(`| App Store Connect build ID | \`${s.buildId}\` |`);
    lines.push(`| Apple \`processingState\` | \`${s.processingState}\` |`);
    lines.push(
      `| TestFlight \`internalBuildState\` | \`${s.internalBuildState ?? "n/a"}\` |`,
    );
    lines.push(
      `| TestFlight \`externalBuildState\` | \`${s.externalBuildState ?? "n/a"}\` |`,
    );
    lines.push(
      `| Export compliance (\`usesNonExemptEncryption\`) | \`${s.usesNonExemptEncryption === null ? "unset" : String(s.usesNonExemptEncryption)}\` |`,
    );
    lines.push(
      `| Auto-notify testers | \`${s.autoNotifyEnabled === null ? "n/a" : String(s.autoNotifyEnabled)}\` |`,
    );
    const locs =
      s.betaBuildLocalizations.length > 0
        ? s.betaBuildLocalizations
            .map((l) => `${l.locale}${l.hasWhatsNew ? " (notes)" : ""}`)
            .join(", ")
        : "none";
    lines.push(`| Beta localizations | ${locs} |`);
  }

  if (result.polls > 0) {
    const elapsedSec = Math.round(result.elapsedMs / 1000);
    lines.push(`| Polls / elapsed | ${result.polls} polls (${elapsedSec}s) |`);
  }

  if (result.transitions.length > 0) {
    lines.push("", "### Observed Transitions", "");
    for (const t of result.transitions) {
      const states = [
        t.processingState ? `processing=${t.processingState}` : null,
        t.internalBuildState ? `internal=${t.internalBuildState}` : null,
        t.externalBuildState ? `external=${t.externalBuildState}` : null,
      ]
        .filter(Boolean)
        .join(", ");
      const suffix = states ? ` (${states})` : "";
      lines.push(`- \`${t.at}\` — \`${t.state}\`${suffix}: ${t.detail}`);
    }
  }

  lines.push("");
  return lines.join("\n");
}

function parseFlagArgs(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = "true";
    }
  }
  return flags;
}

export function loadUploadStateFile(
  filePath: string | undefined,
): IosUploadStateFile | null {
  if (!filePath || !existsSync(filePath)) return null;
  const raw = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  const rec = asRecord(parsed);
  if (!rec) return null;
  const status = asString(rec.status);
  if (
    status !== "uploaded" &&
    status !== "not_uploaded" &&
    status !== "failed" &&
    status !== "cancelled"
  ) {
    return null;
  }
  const missingSecrets = Array.isArray(rec.missingSecrets)
    ? rec.missingSecrets.filter(
        (item): item is string => typeof item === "string",
      )
    : undefined;
  return {
    status,
    reason: asString(rec.reason) ?? undefined,
    missingSecrets,
    tagVersion: asString(rec.tagVersion) ?? undefined,
    shortVersion: asString(rec.shortVersion) ?? undefined,
    buildNumber: asString(rec.buildNumber) ?? undefined,
    uploadedAt: asString(rec.uploadedAt) ?? undefined,
  };
}

export function writeUploadStateFile(
  filePath: string,
  state: IosUploadStateFile,
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function resolvePrivateKeyFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  const inline = env.NSH_APP_STORE_PRIVATE_KEY ?? env.PRIVATE_KEY;
  if (inline && inline.trim().length > 0) {
    if (inline.includes("BEGIN PRIVATE KEY")) {
      return inline;
    }
    if (existsSync(inline)) {
      return readFileSync(inline, "utf8");
    }
    return inline;
  }
  return undefined;
}

export async function runCli(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const command = argv[0] && !argv[0].startsWith("--") ? argv[0] : "verify";
  const flagArgs = command === argv[0] ? argv.slice(1) : argv;
  const flags = parseFlagArgs(flagArgs);

  if (command === "record-upload") {
    const output = flags.output;
    const status = flags.status as UploadStatus | undefined;
    if (
      !output ||
      (status !== "uploaded" &&
        status !== "not_uploaded" &&
        status !== "failed" &&
        status !== "cancelled")
    ) {
      process.stderr.write(
        "Usage: ios-testflight-verify.ts record-upload --output <file> --status <uploaded|not_uploaded|failed|cancelled> [--reason <text>] [--missing-secrets <a,b>] [--tag-version <v>] [--short-version <v>] [--build-number <n>]\n",
      );
      return 2;
    }
    const missingSecrets = flags["missing-secrets"]
      ? flags["missing-secrets"]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const tagVersion =
      flags["tag-version"] || env.ETA_DESKTOP_VERSION || undefined;
    const shortVersion =
      flags["short-version"] || deriveIosShortVersion(tagVersion);
    const buildNumber =
      flags["build-number"] || env.ETA_CLIENT_BUILD || undefined;
    writeUploadStateFile(output, {
      status,
      reason: flags.reason || undefined,
      missingSecrets:
        missingSecrets && missingSecrets.length > 0
          ? missingSecrets
          : undefined,
      tagVersion,
      shortVersion,
      buildNumber,
      uploadedAt: status === "uploaded" ? new Date().toISOString() : undefined,
    });
    return 0;
  }

  const uploadState = loadUploadStateFile(
    flags["upload-state"] ?? env.IOS_UPLOAD_STATE_FILE,
  );
  const pollIntervalMs = flags["poll-interval-ms"]
    ? Number(flags["poll-interval-ms"])
    : DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = flags["timeout-ms"]
    ? Number(flags["timeout-ms"])
    : DEFAULT_TIMEOUT_MS;

  const result = await verifyTestFlightBuild({
    prepareJobResult: flags["prepare-result"] ?? env.PREPARE_JOB_RESULT,
    buildJobResult: flags["build-result"] ?? env.BUILD_JOB_RESULT,
    uploadState,
    tagVersion: flags["tag-version"] ?? env.ETA_DESKTOP_VERSION,
    shortVersion: flags["short-version"],
    buildNumber: flags["build-number"] ?? env.ETA_CLIENT_BUILD,
    credentials: {
      appId: env.NSH_APP_STORE_APP_ID ?? env.APP_ID,
      issuerId: env.NSH_APP_STORE_ISSUER_ID ?? env.ISSUER_ID,
      keyId: env.NSH_APP_STORE_KEY_ID ?? env.KEY_ID,
      privateKeyPem: resolvePrivateKeyFromEnv(env),
    },
    apiBaseUrl: flags["api-base-url"] ?? env.ASC_API_BASE_URL,
    pollIntervalMs: Number.isFinite(pollIntervalMs)
      ? pollIntervalMs
      : DEFAULT_POLL_INTERVAL_MS,
    timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : DEFAULT_TIMEOUT_MS,
  });

  const markdown = formatStepSummaryMarkdown(result);
  const summaryPath = flags["summary-file"] ?? env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(summaryPath, markdown, "utf8");
  } else {
    process.stdout.write(`${markdown}\n`);
  }

  if (result.exitCode !== 0) {
    process.stdout.write(
      `::error::[iOS TestFlight] ${result.summary} — ${result.detail}\n`,
    );
  } else if (result.state !== "testflight_available") {
    process.stdout.write(
      `::warning::[iOS TestFlight] ${result.summary} — ${result.detail}\n`,
    );
  } else {
    process.stdout.write(
      `::notice::[iOS TestFlight] ${result.summary} — ${result.detail}\n`,
    );
  }

  return result.exitCode;
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((error) => {
      const message =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      process.stderr.write(`${message}\n`);
      process.exit(1);
    });
}
