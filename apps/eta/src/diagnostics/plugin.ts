/**
 * The `diagnostics` plugin: the host's log, for the settings page.
 *
 * The entries are read by calls, a page at a time; the state only says what the newest are, so a
 * page that shows them knows when to read again.
 */
import type {
  DiagnosticsStatus,
  LogEntry,
  LogQuery,
} from "@eta/client-contracts";
import type { DiagnosticsStore } from "./store";
import { LOG_LEVELS } from "@eta/client-contracts";
import { Args, productPlugin, publish } from "../wire";
import { KEEP_DAYS } from "./store";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_SEARCH = 200;
/** How much of each a report holds. */
const REPORT_LIFECYCLE = 30;
const REPORT_WARNINGS = 50;

export interface DiagnosticsPluginDeps {
  store: DiagnosticsStore;
  /** What a copied report says about the host. */
  about: () => string[];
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
  const before = args.optionalInteger("before");
  const limit = args.optionalInteger("limit");
  return {
    ...(known === undefined ? {} : { level: known }),
    ...(search === undefined ? {} : { search }),
    ...(fingerprint === undefined ? {} : { fingerprint }),
    ...(before === undefined ? {} : { before }),
    ...(limit === undefined ? {} : { limit }),
  };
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

/** The host, how it came and went, and its warnings: text to paste. */
function reportOf({ store, about }: DiagnosticsPluginDeps): string {
  const host = store.lifecycle(REPORT_LIFECYCLE);
  const listed = new Set(host.map((entry) => entry.id));
  const section = (title: string, lines: string[]): string[] =>
    lines.length === 0 ? [] : ["", `## ${title}`, ...lines];
  return [
    ...about(),
    ...section("Host", host.map(reportLines)),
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
  const { store } = deps;
  return productPlugin(
    "diagnostics",
    ({ wire }) => {
      const offs = [
        // Paced: a burst of entries is a bounded number of frames.
        store.onChange(() => wire.push("diagnostics")),
        publish(wire, "diagnostics", {
          status: (): DiagnosticsStatus => ({
            lastLogId: store.lastId("log"),
            errors: store.errorsSince(Date.now() - DAY_MS),
            bytes: store.bytes(),
            keepDays: KEEP_DAYS,
          }),
        }),
        wire.handle("diagnostics", "logs", (call) => ({
          result: store.logs(queryOf(new Args(call))),
        })),
        wire.handle("diagnostics", "problems", () => ({
          result: store.problems(),
        })),
        wire.handle("diagnostics", "report", () => ({
          result: { text: reportOf(deps) },
        })),
        wire.handle("diagnostics", "clear", () => {
          store.clear();
          wire.pushNow("diagnostics");
          return { result: {} };
        }),
      ];
      return () => {
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
