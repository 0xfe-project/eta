import { Buffer } from "node:buffer";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildAppStoreConnectBuildsUrl,
  createAppStoreConnectJwt,
  deriveIosShortVersion,
  evaluateBuildSnapshot,
  formatStepSummaryMarkdown,
  loadUploadStateFile,
  parseBuildSnapshot,
  runCli,
  verifyTestFlightBuild,
  writeUploadStateFile,
} from "../ios-testflight-verify";

const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
});

const TEST_PRIVATE_KEY_PEM = privateKey.export({
  type: "pkcs8",
  format: "pem",
}) as string;

const TEST_PUBLIC_KEY_PEM = publicKey.export({
  type: "spki",
  format: "pem",
}) as string;

const TEST_CREDENTIALS = {
  appId: "6740000000",
  issuerId: "11111111-2222-3333-4444-555555555555",
  keyId: "ABC1234567",
  privateKeyPem: TEST_PRIVATE_KEY_PEM,
};

function makeAscBuildsPayload(options: {
  buildId?: string;
  buildNumber?: string;
  shortVersion?: string;
  processingState?: string;
  expired?: boolean;
  usesNonExemptEncryption?: boolean | null;
  internalBuildState?: string | null;
  externalBuildState?: string | null;
  autoNotifyEnabled?: boolean | null;
  localizations?: Array<{ locale: string; whatsNew?: string }>;
}) {
  const buildId = options.buildId ?? "build-uuid-1";
  const detailId = "beta-detail-1";
  const prvId = "prv-1";
  const localizations = options.localizations ?? [
    { locale: "en-US", whatsNew: "Bug fixes" },
  ];

  const included: unknown[] = [
    {
      type: "preReleaseVersions",
      id: prvId,
      attributes: {
        version: options.shortVersion ?? "0.1.1",
        platform: "IOS",
      },
    },
  ];

  if (
    options.internalBuildState !== undefined ||
    options.externalBuildState !== undefined
  ) {
    included.push({
      type: "buildBetaDetails",
      id: detailId,
      attributes: {
        autoNotifyEnabled: options.autoNotifyEnabled ?? true,
        internalBuildState: options.internalBuildState ?? null,
        externalBuildState: options.externalBuildState ?? null,
      },
    });
  }

  for (const [idx, loc] of localizations.entries()) {
    included.push({
      type: "betaBuildLocalizations",
      id: `loc-${idx}`,
      attributes: {
        locale: loc.locale,
        whatsNew: loc.whatsNew ?? "",
      },
    });
  }

  return {
    data: [
      {
        type: "builds",
        id: buildId,
        attributes: {
          version: options.buildNumber ?? "42",
          uploadedDate: "2026-04-01T12:00:00Z",
          processingState: options.processingState ?? "VALID",
          expired: options.expired ?? false,
          usesNonExemptEncryption:
            options.usesNonExemptEncryption === undefined
              ? false
              : options.usesNonExemptEncryption,
        },
        relationships: {
          buildBetaDetail:
            options.internalBuildState !== undefined ||
            options.externalBuildState !== undefined
              ? { data: { type: "buildBetaDetails", id: detailId } }
              : { data: null },
          preReleaseVersion: {
            data: { type: "preReleaseVersions", id: prvId },
          },
          betaBuildLocalizations: {
            data: localizations.map((_, idx) => ({
              type: "betaBuildLocalizations",
              id: `loc-${idx}`,
            })),
          },
        },
      },
    ],
    included,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("ios-testflight-verify helpers", () => {
  it("derives App Store short version by stripping prerelease suffix", () => {
    expect(deriveIosShortVersion("0.1.1-rc.2")).toBe("0.1.1");
    expect(deriveIosShortVersion("1.2.3")).toBe("1.2.3");
    expect(deriveIosShortVersion("  ")).toBeUndefined();
    expect(deriveIosShortVersion(undefined)).toBeUndefined();
  });

  it("signs a valid ES256 JWT accepted by App Store Connect", () => {
    const escapedPem = TEST_PRIVATE_KEY_PEM.trim().replace(/\n/g, "\\n");
    const token = createAppStoreConnectJwt({
      issuerId: TEST_CREDENTIALS.issuerId,
      keyId: TEST_CREDENTIALS.keyId,
      privateKeyPem: escapedPem,
      nowSeconds: 1_700_000_000,
      ttlSeconds: 3600,
    });

    const parts = token.split(".");
    expect(parts).toHaveLength(3);

    const header = JSON.parse(
      Buffer.from(parts[0]!, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    const payload = JSON.parse(
      Buffer.from(parts[1]!, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(header).toEqual({
      alg: "ES256",
      kid: TEST_CREDENTIALS.keyId,
      typ: "JWT",
    });
    expect(payload).toEqual({
      iss: TEST_CREDENTIALS.issuerId,
      iat: 1_700_000_000,
      exp: 1_700_001_200,
      aud: "appstoreconnect-v1",
    });

    const verifier = createVerify("SHA256");
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const valid = verifier.verify(
      { key: TEST_PUBLIC_KEY_PEM, dsaEncoding: "ieee-p1363" },
      Buffer.from(parts[2]!, "base64url"),
    );
    expect(valid).toBe(true);
  });

  it("constructs the App Store Connect builds query URL with beta includes", () => {
    const url = new URL(
      buildAppStoreConnectBuildsUrl({
        appId: "6740000000",
        shortVersion: "0.1.1",
        buildNumber: "42",
      }),
    );
    expect(url.origin).toBe("https://api.appstoreconnect.apple.com");
    expect(url.pathname).toBe("/v1/builds");
    expect(url.searchParams.get("filter[app]")).toBe("6740000000");
    expect(url.searchParams.get("filter[preReleaseVersion.version]")).toBe(
      "0.1.1",
    );
    expect(url.searchParams.get("filter[version]")).toBe("42");
    expect(url.searchParams.get("include")).toBe(
      "buildBetaDetail,preReleaseVersion,betaBuildLocalizations",
    );
  });

  it("parses and evaluates build snapshots across processing and TestFlight states", () => {
    expect(parseBuildSnapshot({ data: [] }, "42")).toBeNull();
    expect(evaluateBuildSnapshot(null).state).toBe("processing");

    const invalid = parseBuildSnapshot(
      makeAscBuildsPayload({ processingState: "INVALID" }),
      "42",
    );
    expect(evaluateBuildSnapshot(invalid)).toMatchObject({
      state: "processing_failed",
      terminal: true,
      exitCode: 1,
    });

    const exportCompliance = parseBuildSnapshot(
      makeAscBuildsPayload({
        processingState: "VALID",
        internalBuildState: "MISSING_EXPORT_COMPLIANCE",
        externalBuildState: "MISSING_EXPORT_COMPLIANCE",
        usesNonExemptEncryption: null,
      }),
      "42",
    );
    expect(evaluateBuildSnapshot(exportCompliance)).toMatchObject({
      state: "processed_valid",
      terminal: true,
      exitCode: 1,
    });

    const ready = parseBuildSnapshot(
      makeAscBuildsPayload({
        processingState: "VALID",
        internalBuildState: "READY_FOR_BETA_TESTING",
        externalBuildState: "READY_FOR_BETA_SUBMISSION",
        localizations: [{ locale: "en-US", whatsNew: "Release notes" }],
      }),
      "42",
    );
    expect(ready?.betaBuildLocalizations).toEqual([
      { locale: "en-US", hasWhatsNew: true },
    ]);
    expect(evaluateBuildSnapshot(ready)).toMatchObject({
      state: "testflight_available",
      terminal: true,
      exitCode: 0,
    });
  });
});

describe("verifyTestFlightBuild workflow and polling states", () => {
  it("reports ios_job_not_executed when the build job was skipped", async () => {
    const result = await verifyTestFlightBuild({
      prepareJobResult: "failure",
      buildJobResult: "skipped",
      uploadState: null,
      log: () => {},
    });
    expect(result.state).toBe("ios_job_not_executed");
    expect(result.exitCode).toBe(0);
  });

  it("reports ios_job_cancelled when the iOS job or build job was cancelled", async () => {
    const fromArtifact = await verifyTestFlightBuild({
      buildJobResult: "cancelled",
      uploadState: { status: "cancelled", reason: "Run cancelled by user" },
      log: () => {},
    });
    expect(fromArtifact.state).toBe("ios_job_cancelled");
    expect(fromArtifact.exitCode).toBe(0);

    const withoutArtifact = await verifyTestFlightBuild({
      buildJobResult: "cancelled",
      uploadState: null,
      log: () => {},
    });
    expect(withoutArtifact.state).toBe("ios_job_cancelled");
    expect(withoutArtifact.exitCode).toBe(0);
  });

  it("reports ipa_not_uploaded with exit 0 when signing or App Store secrets are missing", async () => {
    const result = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "not_uploaded",
        reason: "missing_secrets",
        missingSecrets: ["ETA_IOS_SIGN_IDENTITY", "NSH_APP_STORE_APP_ID"],
        tagVersion: "0.1.1-rc.2",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      log: () => {},
    });
    expect(result.state).toBe("ipa_not_uploaded");
    expect(result.exitCode).toBe(0);
    expect(result.missingSecrets).toEqual([
      "ETA_IOS_SIGN_IDENTITY",
      "NSH_APP_STORE_APP_ID",
    ]);

    const summary = formatStepSummaryMarkdown(result);
    expect(summary).toContain("`ipa_not_uploaded`");
    expect(summary).toContain("`ETA_IOS_SIGN_IDENTITY`");
  });

  it("reports ipa_not_uploaded with exit 1 when iOS build or upload failed", async () => {
    const failedUpload = await verifyTestFlightBuild({
      buildJobResult: "failure",
      uploadState: {
        status: "failed",
        reason: "nsh publish ios exited with status 1",
      },
      log: () => {},
    });
    expect(failedUpload.state).toBe("ipa_not_uploaded");
    expect(failedUpload.exitCode).toBe(1);

    const missingArtifactOnFailure = await verifyTestFlightBuild({
      buildJobResult: "failure",
      uploadState: null,
      log: () => {},
    });
    expect(missingArtifactOnFailure.state).toBe("ipa_not_uploaded");
    expect(missingArtifactOnFailure.exitCode).toBe(1);
  });

  it("polls through not-indexed -> PROCESSING -> VALID -> testflight_available", async () => {
    let now = 1_700_000_000_000;
    const authHeaders: string[] = [];
    const responses = [
      jsonResponse({ data: [], included: [] }),
      jsonResponse(
        makeAscBuildsPayload({
          processingState: "PROCESSING",
          internalBuildState: "PROCESSING",
        }),
      ),
      jsonResponse(
        makeAscBuildsPayload({
          processingState: "VALID",
          internalBuildState: "PROCESSING",
        }),
      ),
      jsonResponse(
        makeAscBuildsPayload({
          processingState: "VALID",
          internalBuildState: "IN_BETA_TESTING",
          externalBuildState: "READY_FOR_BETA_SUBMISSION",
        }),
      ),
    ];

    let callIndex = 0;
    const fetchFn = async (
      _input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const headers = new Headers(init?.headers);
      authHeaders.push(headers.get("Authorization") ?? "");
      const res = responses[Math.min(callIndex, responses.length - 1)]!;
      callIndex += 1;
      return res;
    };

    const result = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "uploaded",
        tagVersion: "0.1.1-rc.2",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      credentials: TEST_CREDENTIALS,
      pollIntervalMs: 30_000,
      timeoutMs: 1_800_000,
      fetchFn,
      sleepFn: async (ms) => {
        now += ms;
      },
      nowFn: () => now,
      log: () => {},
    });

    expect(result.state).toBe("testflight_available");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.polls).toBe(4);
    expect(result.transitions.map((t) => t.state)).toEqual([
      "processing",
      "processing",
      "processed_valid",
      "testflight_available",
    ]);
    expect(authHeaders.every((h) => h.startsWith("Bearer "))).toBe(true);

    const summary = formatStepSummaryMarkdown(result);
    expect(summary).toContain("`testflight_available`");
    expect(summary).toContain("`IN_BETA_TESTING`");
    expect(summary).toContain("### Observed Transitions");
  });

  it("fails immediately when Apple reports FAILED or INVALID", async () => {
    const fetchFn = async () =>
      jsonResponse(
        makeAscBuildsPayload({
          processingState: "FAILED",
        }),
      );

    const result = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "uploaded",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      credentials: TEST_CREDENTIALS,
      fetchFn,
      sleepFn: async () => {},
      log: () => {},
    });

    expect(result.state).toBe("processing_failed");
    expect(result.exitCode).toBe(1);
    expect(result.polls).toBe(1);
  });

  it("fails with processed_valid when Export Compliance blocks TestFlight", async () => {
    const fetchFn = async () =>
      jsonResponse(
        makeAscBuildsPayload({
          processingState: "VALID",
          internalBuildState: "MISSING_EXPORT_COMPLIANCE",
          externalBuildState: "MISSING_EXPORT_COMPLIANCE",
          usesNonExemptEncryption: null,
        }),
      );

    const result = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "uploaded",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      credentials: TEST_CREDENTIALS,
      fetchFn,
      sleepFn: async () => {},
      log: () => {},
    });

    expect(result.state).toBe("processed_valid");
    expect(result.exitCode).toBe(1);
    expect(result.timedOut).toBe(false);
    expect(result.detail).toContain("Export Compliance");
  });

  it("times out cleanly while still PROCESSING vs VALID waiting for beta state", async () => {
    let now = 1_700_000_000_000;
    const processingResult = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "uploaded",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      credentials: TEST_CREDENTIALS,
      pollIntervalMs: 60_000,
      timeoutMs: 120_000,
      fetchFn: async () =>
        jsonResponse(makeAscBuildsPayload({ processingState: "PROCESSING" })),
      sleepFn: async (ms) => {
        now += ms;
      },
      nowFn: () => now,
      log: () => {},
    });
    expect(processingResult.state).toBe("processing");
    expect(processingResult.timedOut).toBe(true);
    expect(processingResult.exitCode).toBe(1);

    now = 1_700_000_000_000;
    const validPendingResult = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "uploaded",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      credentials: TEST_CREDENTIALS,
      pollIntervalMs: 60_000,
      timeoutMs: 120_000,
      fetchFn: async () =>
        jsonResponse(
          makeAscBuildsPayload({
            processingState: "VALID",
            internalBuildState: "IN_EXPORT_COMPLIANCE_REVIEW",
          }),
        ),
      sleepFn: async (ms) => {
        now += ms;
      },
      nowFn: () => now,
      log: () => {},
    });
    expect(validPendingResult.state).toBe("processed_valid");
    expect(validPendingResult.timedOut).toBe(true);
    expect(validPendingResult.exitCode).toBe(1);
  });

  it("fails fast on 401/403 and recovers from transient 503 errors", async () => {
    const authFail = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "uploaded",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      credentials: TEST_CREDENTIALS,
      fetchFn: async () =>
        jsonResponse(
          {
            errors: [
              { status: "401", code: "NOT_AUTHORIZED", title: "Bad token" },
            ],
          },
          401,
        ),
      sleepFn: async () => {},
      log: () => {},
    });
    expect(authFail.state).toBe("processing_failed");
    expect(authFail.exitCode).toBe(1);
    expect(authFail.polls).toBe(1);
    expect(authFail.detail).toContain("NOT_AUTHORIZED");

    let attempt = 0;
    const recovered = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "uploaded",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      credentials: TEST_CREDENTIALS,
      pollIntervalMs: 10,
      timeoutMs: 10_000,
      fetchFn: async () => {
        attempt += 1;
        if (attempt <= 2) {
          return jsonResponse(
            { errors: [{ title: "Service Unavailable" }] },
            503,
          );
        }
        return jsonResponse(
          makeAscBuildsPayload({
            processingState: "VALID",
            internalBuildState: "IN_BETA_TESTING",
          }),
        );
      },
      sleepFn: async () => {},
      log: () => {},
    });
    expect(recovered.state).toBe("testflight_available");
    expect(recovered.exitCode).toBe(0);
    expect(recovered.polls).toBe(3);
  });

  it("refreshes the JWT during long polling windows", async () => {
    let now = 1_700_000_000_000;
    const seenTokens = new Set<string>();
    let poll = 0;

    const result = await verifyTestFlightBuild({
      buildJobResult: "success",
      uploadState: {
        status: "uploaded",
        shortVersion: "0.1.1",
        buildNumber: "42",
      },
      credentials: TEST_CREDENTIALS,
      pollIntervalMs: 11 * 60_000,
      timeoutMs: 30 * 60_000,
      fetchFn: async (_url: string | URL | Request, init?: RequestInit) => {
        poll += 1;
        seenTokens.add(new Headers(init?.headers).get("Authorization") ?? "");
        if (poll === 1) {
          return jsonResponse(
            makeAscBuildsPayload({ processingState: "PROCESSING" }),
          );
        }
        return jsonResponse(
          makeAscBuildsPayload({
            processingState: "VALID",
            internalBuildState: "IN_BETA_TESTING",
          }),
        );
      },
      sleepFn: async (ms) => {
        now += ms;
      },
      nowFn: () => now,
      log: () => {},
    });

    expect(result.state).toBe("testflight_available");
    expect(seenTokens.size).toBe(2);
  });
});

describe("cli record-upload and verify summary writing", () => {
  it("records upload state JSON and renders GITHUB_STEP_SUMMARY", async () => {
    const dir = mkdtempSync(join(tmpdir(), "eta-ios-tf-"));
    tempDirs.push(dir);
    const stateFile = join(dir, "ios-upload-state.json");
    const summaryFile = join(dir, "summary.md");

    const recordCode = await runCli([
      "record-upload",
      "--output",
      stateFile,
      "--status",
      "not_uploaded",
      "--reason",
      "missing_secrets",
      "--missing-secrets",
      "NSH_APP_STORE_APP_ID,NSH_APP_STORE_KEY_ID",
      "--tag-version",
      "0.2.0-rc.1",
      "--build-number",
      "99",
    ]);
    expect(recordCode).toBe(0);

    const loaded = loadUploadStateFile(stateFile);
    expect(loaded).toEqual({
      status: "not_uploaded",
      reason: "missing_secrets",
      missingSecrets: ["NSH_APP_STORE_APP_ID", "NSH_APP_STORE_KEY_ID"],
      tagVersion: "0.2.0-rc.1",
      shortVersion: "0.2.0",
      buildNumber: "99",
      uploadedAt: undefined,
    });

    const verifyCode = await runCli(
      ["verify", "--upload-state", stateFile, "--summary-file", summaryFile],
      { BUILD_JOB_RESULT: "success" },
    );
    expect(verifyCode).toBe(0);

    const summary = readFileSync(summaryFile, "utf8");
    expect(summary).toContain("## iOS TestFlight Verification");
    expect(summary).toContain("`ipa_not_uploaded`");
    expect(summary).toContain("`0.2.0-rc.1`");
    expect(summary).toContain("`0.2.0`");
    expect(summary).toContain("`99`");

    writeUploadStateFile(stateFile, {
      status: "cancelled",
      reason: "Cancelled by user",
    });
    expect(loadUploadStateFile(stateFile)?.status).toBe("cancelled");
  });
});
