/**
 * The `diagnostics` plugin: the host's log, its runs' timings and their export, for the settings
 * page.
 *
 * The entries are read by calls, a page at a time; the state only says what the newest are, so a
 * page that shows them knows when to read again.
 */
import type {
  DataSpace,
  DiagnosticsSettings,
  DiagnosticsStatus,
  ExportSettings,
  LogEntry,
  LogQuery,
} from "@eta/client-contracts";
import type { CallFrame } from "@eta/client-wire-proto";
import type { Exporter } from "./exporter";
import type { DiagnosticsStore } from "./store";
import { Buffer } from "node:buffer";
import { LOG_LEVELS } from "@eta/client-contracts";
import { spaceOf } from "../data-plugin";
import { Args, productPlugin, publish } from "../wire";
import {
  bundleChoiceOf,
  BundlePieces,
  bundleSessions,
  diagnosticBundle,
} from "./bundle";
import { KEEP_DAYS } from "./store";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a bundle reuses the data directory's space: measuring walks the whole directory. */
const SPACE_REUSE_MS = 60 * 1000;
const MAX_SEARCH = 200;
/** How much of each a report holds. */
const REPORT_LIFECYCLE = 30;
const REPORT_RUNS = 50;
const REPORT_WARNINGS = 50;

export interface DiagnosticsPluginDeps {
  store: DiagnosticsStore;
  exporter: Exporter;
  /** Where the bundle reads the backups, the database and the space from. */
  dataDir: string;
  /** What a copied report says about the host. */
  about: () => string[];
  version: string;
}

function queryOf(args: Args): LogQuery {
  const level = args.optionalString("level");
  const known = LOG_LEVELS.find((one) => one === level);
  if (level !== undefined && known === undefined)
    throw new Error("diagnostics.logs: no such level");
  const search = args.optionalString("search");
  if (search !== undefined && search.length > MAX_SEARCH)
    throw new Error("diagnostics.logs: that search is too long");
  const fingerprint = args.optionalString("fingerprint");
  const source = args.optionalString("source");
  const traceId = args.optionalString("traceId");
  const since = args.optionalInteger("since");
  const before = args.optionalInteger("before");
  const limit = args.optionalInteger("limit");
  return {
    ...(known === undefined ? {} : { level: known }),
    ...(search === undefined ? {} : { search }),
    ...(fingerprint === undefined ? {} : { fingerprint }),
    ...(source === undefined ? {} : { source }),
    ...(traceId === undefined ? {} : { traceId }),
    ...(since === undefined ? {} : { since }),
    ...(before === undefined ? {} : { before }),
    ...(limit === undefined ? {} : { limit }),
  };
}

function exportOf(args: Args): Partial<ExportSettings> {
  const change: Partial<ExportSettings> = {};
  const endpoint = args.optionalString("endpoint");
  if (endpoint !== undefined) change.endpoint = endpoint;
  for (const key of ["enabled", "logs", "traces"] as const) {
    const value = args.optionalBoolean(key);
    if (value !== undefined) change[key] = value;
  }
  return change;
}

const reportLines = (entry: LogEntry): string =>
  [
    `${new Date(entry.at).toISOString()} ${entry.level.toUpperCase()} [${entry.source}] ${entry.message}${
      Object.keys(entry.attributes).length === 0
        ? ""
        : ` ${JSON.stringify(entry.attributes)}`
    }`,
    ...(entry.detail === null
      ? []
      : entry.detail.split("\n").map((line) => `    ${line}`)),
  ].join("\n");

/** The host, how it came and went, the runs that failed, and its warnings: text to paste. */
export function reportOf({
  store,
  about,
}: Pick<DiagnosticsPluginDeps, "store" | "about">): string {
  const failed = store
    .runs({ limit: REPORT_RUNS })
    .runs.filter((run) => run.status === "failed" || run.toolErrors > 0);
  const host = store.lifecycle(REPORT_LIFECYCLE);
  const listed = new Set(host.map((entry) => entry.id));
  const section = (title: string, lines: string[]): string[] =>
    lines.length === 0 ? [] : ["", `## ${title}`, ...lines];
  return [
    ...about(),
    ...section("Host", host.map(reportLines)),
    ...section(
      "Runs that failed or had tool errors",
      failed.map(
        (run) =>
          `${new Date(run.startedAt).toISOString()} ${run.status} ${run.endedAt - run.startedAt} ms, ${run.modelCalls} model calls, ${run.toolErrors}/${run.toolCalls} tool errors, trace ${run.traceId}`,
      ),
    ),
    ...section(
      "Warnings and errors",
      store
        .logs({ level: "warn", limit: REPORT_WARNINGS })
        .entries.filter((entry) => !listed.has(entry.id))
        .map(reportLines),
    ),
  ].join("\n");
}

export function diagnosticsPlugin(
  deps: DiagnosticsPluginDeps,
  applied: () => void,
) {
  const { store, exporter } = deps;
  return productPlugin(
    "diagnostics",
    ({ wire }) => {
      // Reused while the user picks what goes in: each choice they change makes a bundle again.
      const pieces = new BundlePieces();
      let space: { at: number; measured: Promise<DataSpace> } | undefined;
      const recentSpace = (): Promise<DataSpace> => {
        if (space === undefined || Date.now() - space.at > SPACE_REUSE_MS) {
          const measured = spaceOf(deps.dataDir);
          space = { at: Date.now(), measured };
          measured.catch(() => {
            if (space?.measured === measured) space = undefined;
          });
        }
        return space.measured;
      };
      const bundleFor = (call: CallFrame) => {
        const args = new Args(call);
        return diagnosticBundle({
          dataDir: deps.dataDir,
          store,
          about: deps.about(),
          space: recentSpace,
          pieces,
          choice: bundleChoiceOf(
            {
              parts: args.optionalStrings("parts"),
              since: args.optionalInteger("since"),
              sessions: args.optionalStrings("sessions"),
              redactions: args.optionalStrings("redactions"),
            },
            deps.dataDir,
          ),
        });
      };
      const offs = [
        // Paced: a burst of entries is a bounded number of frames.
        store.onChange(() => wire.push("diagnostics")),
        publish(wire, "diagnostics", {
          settings: (): DiagnosticsSettings => ({
            export: exporter.settings,
            headers: exporter.headerNames,
          }),
          status: (): DiagnosticsStatus => ({
            host: { version: deps.version, ...store.run() },
            lastLogId: store.lastId("log"),
            lastSpanId: store.lastId("span"),
            errors: store.errorsSince(Date.now() - DAY_MS),
            bytes: store.bytes(),
            keepDays: KEEP_DAYS,
            export: exporter.status(),
          }),
        }),
        wire.handle("diagnostics", "logs", (call) => ({
          result: store.logs(queryOf(new Args(call))),
        })),
        wire.handle("diagnostics", "sources", () => ({
          result: store.sources(),
        })),
        wire.handle("diagnostics", "problems", () => ({
          result: store.problems(),
        })),
        wire.handle("diagnostics", "runs", (call) => {
          const args = new Args(call);
          return {
            result: store.runs({
              before: args.optionalInteger("before"),
              limit: args.optionalInteger("limit"),
            }),
          };
        }),
        wire.handle("diagnostics", "trace", (call) => ({
          result: store.trace(new Args(call).string("traceId")),
        })),
        wire.handle("diagnostics", "report", () => ({
          result: { text: reportOf(deps) },
        })),
        wire.handle("diagnostics", "bundle", async (call) => ({
          result: await bundleFor(call),
        })),
        // The size alone, while the user picks: the text is asked for to be shown or saved.
        wire.handle("diagnostics", "bundleSize", async (call) => ({
          result: { bytes: Buffer.byteLength((await bundleFor(call)).text) },
        })),
        wire.handle("diagnostics", "bundleSessions", (call) => ({
          result: bundleSessions(
            store,
            deps.dataDir,
            new Args(call).integer("since"),
          ),
        })),
        wire.handle("diagnostics", "clear", () => {
          store.clear();
          wire.pushNow("diagnostics");
          return { result: {} };
        }),
        wire.handle("diagnostics", "setExport", (call) => ({
          result: exporter.set(exportOf(new Args(call))),
        })),
        wire.handle("diagnostics", "setHeader", (call) => {
          const args = new Args(call);
          const value = args.nullableString("value");
          if (value === undefined)
            throw new Error("diagnostics.setHeader needs value");
          return {
            result: { headers: exporter.setHeader(args.string("name"), value) },
          };
        }),
        wire.handle("diagnostics", "testExport", async () => ({
          result: await exporter.test(),
        })),
      ];
      return () => {
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
