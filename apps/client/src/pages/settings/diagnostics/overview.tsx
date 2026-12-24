import type {
  BackupSettings,
  DataBackups,
  DatabaseCheck,
  DiagnosticsSettings,
  DiagnosticsStatus,
  ProblemGroup,
  RunTrace,
} from "@eta/client-contracts";
import { View } from "nsh";
import { colors, grow, Label, SmoothScroll } from "../../../components";
import { StatusDot } from "../../../components/status-dot";
import { space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { ListRow } from "../../../ui";
import { onThisMachine, when } from "./format";
import { Group } from "./group";
import { ProblemRow, useProblems } from "./problems";
import { RunRow } from "./runs";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const RECENT_FAILED = 3;

/** How long, in the largest unit that says it. */
function lasted(ms: number) {
  if (ms >= DAY_MS)
    return uiText("overviewDays", { count: String(Math.floor(ms / DAY_MS)) });
  if (ms >= HOUR_MS)
    return uiText("overviewHours", { count: String(Math.floor(ms / HOUR_MS)) });
  return uiText("overviewMinutes", {
    count: String(Math.max(1, Math.floor(ms / MINUTE_MS))),
  });
}

/** Where the overview sends someone to look further. */
export type OverviewTarget = "logs" | "data" | "telemetry";

/**
 * Settings › Logs & debugging › Overview: which host this is and how it is doing, what needs a
 * look, and the runs that failed lately.
 */
export function OverviewPage(props: {
  status: DiagnosticsStatus | undefined;
  runs: readonly RunTrace[];
  moved: () => number | undefined;
  cleared: () => number;
  phone: boolean;
  onOpen: (target: OverviewTarget) => void;
  onProblem: (problem: ProblemGroup) => void;
  onRun: (traceId: string) => void;
}) {
  const c = colors();
  const host = useHost();
  const data = () => host.can("data.backupNow");
  follow(() => (data() ? "data" : undefined));
  const backups = () => host.section<DataBackups>("data", "backups");
  const daily = () => host.section<BackupSettings>("data", "settings");
  const check = () => host.section<DatabaseCheck>("data", "check");
  const problems = useProblems(props.moved, props.cleared);
  const exporting = () =>
    host.section<DiagnosticsSettings>("diagnostics", "settings")?.export
      .enabled === true;
  const run = () => props.status?.host;
  const local = () => onThisMachine(host.address());
  const previous = () => run()?.previous ?? null;

  /** Each thing that wants a look, as a line that leads to where it is dealt with. */
  const items = () => {
    const found: {
      title: string;
      detail?: string;
      warning?: boolean;
      target: OverviewTarget;
    }[] = [];
    const end = previous();
    if (end?.kind === "unclean")
      found.push({
        title:
          end.at === null
            ? uiText("overviewUncleanUnknown")
            : uiText("overviewUnclean", { at: when(end.at) }),
        warning: true,
        target: "logs",
      });
    if (data() && check() !== undefined) {
      const { at, ahead } = check()!;
      if (ahead !== undefined && ahead.length > 0)
        found.push({
          title: uiText("overviewDatabaseAhead"),
          detail: uiText("overviewDatabaseAheadDetail", {
            count: String(ahead.length),
            last: ahead.at(-1)!,
          }),
          target: "data",
        });
      if (at === null)
        found.push({ title: uiText("overviewNeverChecked"), target: "data" });
      else if (Date.now() - at > 7 * DAY_MS)
        found.push({
          title: uiText("overviewCheckOld", { at: when(at) }),
          target: "data",
        });
    }
    if (data() && backups() !== undefined) {
      const { backups: all, failed, copyFailed } = backups()!;
      const newest = all[0];
      const damaged = all.filter(
        (one) => one.check !== null && one.check !== "ok",
      ).length;
      if (failed)
        found.push({
          title: uiText("overviewBackupFailed", { at: when(failed.at) }),
          detail: failed.message,
          target: "data",
        });
      // With the daily backups turned off, how old the newest is was chosen.
      else if (daily()?.auto !== false && newest === undefined)
        found.push({ title: uiText("overviewNoBackups"), target: "data" });
      else if (
        daily()?.auto !== false &&
        newest !== undefined &&
        Date.now() - newest.at > 2 * DAY_MS
      )
        found.push({
          title: uiText("overviewBackupOld", { at: when(newest.at) }),
          target: "data",
        });
      if (copyFailed)
        found.push({
          title: uiText("overviewCopyFailed", { at: when(copyFailed.at) }),
          detail: copyFailed.message,
          target: "data",
        });
      if (damaged > 0)
        found.push({
          title: uiText("overviewBackupsDamaged", { count: String(damaged) }),
          target: "data",
        });
    }
    const error = props.status?.export.error;
    if (exporting() && error)
      found.push({
        title: uiText("overviewExportFailing", { error }),
        target: "telemetry",
      });
    return found;
  };
  const failed = () =>
    props.runs
      .filter((one) => one.status === "failed" || one.toolErrors > 0)
      .slice(0, RECENT_FAILED);
  const groups = () => problems.value() ?? [];

  const address = () => host.address()?.origin.replace(/^https?:\/\//, "");
  /** The version and how long it has run, and when the run before it stopped. */
  const summary = () => {
    const end = previous();
    return [
      ...(run()
        ? [
            uiText("overviewHostRun", {
              version: run()!.version,
              for: lasted(Date.now() - run()!.startedAt),
            }),
          ]
        : []),
      ...(end?.kind === "stopped"
        ? [uiText("overviewStopped", { at: when(end.at ?? 0) })]
        : []),
    ].join(" · ");
  };

  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <View
        style={{
          flexShrink: 0,
          gap: space[2],
          padding: space[16],
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label weight={weight.strong}>
          {[
            uiText(local() ? "overviewHostLocal" : "overviewHostRemote"),
            address(),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Label>
        <If when={summary()}>
          <Label variant="small" tone="muted">
            {summary()}
          </Label>
        </If>
      </View>

      <Group
        title={uiText("overviewAttention")}
        count={items().length + groups().length || undefined}
      >
        <If
          when={items().length + groups().length > 0}
          else={
            <ListRow
              title={
                problems.value()
                  ? uiText("overviewAllGood")
                  : problems.problem() === undefined
                    ? uiText("loadingEllipsis")
                    : problemText(problems.problem())
              }
            />
          }
        >
          <Each of={items()}>
            {(item) => (
              <ListRow
                title={item().title}
                detail={item().detail}
                leading={
                  <If when={item().warning}>
                    <StatusDot color={c().warningInk} />
                  </If>
                }
                chevron
                onPress={() => props.onOpen(item().target)}
              />
            )}
          </Each>
          <Each of={groups()} key={(group) => group.fingerprint}>
            {(group) => (
              <ProblemRow
                problem={group()}
                onPress={() => props.onProblem(group())}
              />
            )}
          </Each>
        </If>
      </Group>

      <If when={failed().length}>
        <Group title={uiText("overviewFailedRuns")} count={failed().length}>
          <Each of={failed()} key={(one) => String(one.id)}>
            {(one) => (
              <RunRow
                run={one()}
                phone={props.phone}
                onPress={() => props.onRun(one().traceId)}
              />
            )}
          </Each>
        </Group>
      </If>
    </SmoothScroll>
  );
}
