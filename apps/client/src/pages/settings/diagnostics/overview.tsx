import type {
  BackupSettings,
  DataBackups,
  DatabaseCheck,
  DiagnosticsSettings,
  DiagnosticsStatus,
  ProblemGroup,
  RunTrace,
} from "@eta/client-contracts";
import { Button, colors, grow, SmoothScroll } from "../../../components";
import { StatusDot } from "../../../components/status-dot";
import { control } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { ListRow } from "../../../ui";
import { SectionHeader } from "../section";
import { onThisMachine, when } from "./format";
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
 * look, the runs that failed lately, and what to send the eta team.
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
  onBundle?: () => void;
  onReport: () => void;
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
    const found: { title: string; detail?: string; target: OverviewTarget }[] =
      [];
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

  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <ListRow
        title={uiText(local() ? "overviewHostLocal" : "overviewHostRemote")}
        detail={[
          host.address()?.origin.replace(/^https?:\/\//, ""),
          ...(run()
            ? [
                uiText("overviewHostRun", {
                  version: run()!.version,
                  for: lasted(Date.now() - run()!.startedAt),
                }),
              ]
            : []),
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      <If when={previous()}>
        {(end) => (
          <ListRow
            title={uiText("overviewLastEnd")}
            detail={
              end().kind === "stopped"
                ? uiText("overviewStopped", { at: when(end().at ?? 0) })
                : end().at === null
                  ? uiText("overviewUncleanUnknown")
                  : uiText("overviewUnclean", { at: when(end().at!) })
            }
            leading={
              <If when={end().kind === "unclean"}>
                <StatusDot color={c().warningInk} />
              </If>
            }
            chevron
            onPress={() => props.onOpen("logs")}
          />
        )}
      </If>

      <SectionHeader title={uiText("overviewAttention")} phone={props.phone} />
      <If
        when={items().length + groups().length > 0}
        else={<ListRow title={uiText("overviewAllGood")} />}
      >
        <Each of={items()}>
          {(item) => (
            <ListRow
              title={item().title}
              detail={item().detail}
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

      <If when={failed().length}>
        <SectionHeader
          title={uiText("overviewFailedRuns")}
          phone={props.phone}
        />
        <Each of={failed()} key={(one) => String(one.id)}>
          {(one) => (
            <RunRow
              run={one()}
              phone={props.phone}
              onPress={() => props.onRun(one().traceId)}
            />
          )}
        </Each>
      </If>

      <SectionHeader title={uiText("overviewShare")} phone={props.phone} />
      <If when={props.onBundle}>
        {(save) => (
          <ListRow
            title={uiText("overviewBundle")}
            detail={uiText("overviewBundleHint")}
            trailing={
              <Button
                label={uiText("overviewBundleSave")}
                tone="primary"
                size={props.phone ? control.md : control.sm}
                onPress={() => save()()}
              />
            }
          />
        )}
      </If>
      <ListRow
        title={uiText("overviewReport")}
        detail={uiText("overviewReportHint")}
        trailing={
          <Button
            label={uiText("copy")}
            size={props.phone ? control.md : control.sm}
            onPress={props.onReport}
          />
        }
      />
    </SmoothScroll>
  );
}
