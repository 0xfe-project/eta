import type {
  DataBackups,
  DatabaseCheck,
  DiagnosticsStatus,
} from "@eta/client-contracts";
import { grow, SmoothScroll } from "../../../components";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { ListRow } from "../../../ui";
import { stamp } from "./format";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Each part of the host's health in a line; a line leads to where it is looked into. */
export function OverviewPage(props: {
  status: DiagnosticsStatus | undefined;
  onOpen: (tab: "problems" | "data") => void;
}) {
  const host = useHost();
  const data = () => host.can("data.backupNow");
  follow(() => (data() ? "data" : undefined));
  const backups = () => host.section<DataBackups>("data", "backups");
  const check = () => host.section<DatabaseCheck>("data", "check");
  const newest = () => backups()?.backups[0];
  const errors = () => props.status?.errors ?? 0;
  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <ListRow
        title={uiText("overviewProblems")}
        detail={
          errors() === 0
            ? uiText("overviewNoProblems")
            : uiText("overviewErrors", { count: String(errors()) })
        }
        chevron
        onPress={() => props.onOpen("problems")}
      />
      <If when={data()}>
        <ListRow
          title={uiText("dataDatabase")}
          detail={
            check() === undefined
              ? uiText("loadingEllipsis")
              : check()!.at
                ? uiText("overviewChecked", { at: stamp(check()!.at!) })
                : uiText("dataNeverChecked")
          }
          chevron
          onPress={() => props.onOpen("data")}
        />
        <ListRow
          title={uiText("dataBackups")}
          detail={
            backups() === undefined
              ? uiText("loadingEllipsis")
              : newest() === undefined
                ? uiText("dataNoBackups")
                : Date.now() - newest()!.at > 2 * DAY_MS
                  ? uiText("overviewBackupOld", { at: stamp(newest()!.at) })
                  : uiText("overviewBackup", { at: stamp(newest()!.at) })
          }
          chevron
          onPress={() => props.onOpen("data")}
        />
      </If>
    </SmoothScroll>
  );
}
