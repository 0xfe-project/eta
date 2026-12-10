import { run } from "process";
/**
 * What the app does itself for the host on this computer that stopped at its database: it runs
 * that host's own `restore` and `diagnose`, the commands shown beside these buttons, then starts
 * the host again.
 */
import { canRunRepairArgs } from "@eta/client-contracts/host-launcher";
import { platform, signal, View } from "nsh";
import { Button, Label, Modal, row } from "../../components";
import { showToast } from "../../components/toast";
import { control, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { logProblem, problemText } from "../../services/problem-text";
import { ConfirmDialog, ListRow } from "../../ui";
import { namedDownloadDir } from "../chat/artifacts/system-downloads";
import { revealSaved } from "../chat/artifacts/system-save";
import { formatFileSize } from "../chat/files/format";

/** A backup as `eta-host restore --json` lists it. */
interface ListedBackup {
  name: string;
  at: number;
  reason: string;
  version: string;
  bytes: number;
  check: string | null;
}

/** A restore runs the migrations a backup lacks; a bundle reads the log. */
const RUN_MS = 120_000;

const when = (at: number): string =>
  new Date(at).toLocaleString([], {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

/**
 * The host's own words, then these; the last line it wrote to stderr when it fails. The app may
 * start only the commands `nsh.json` names, by their exact text, and the host's path is not one of
 * them, so it goes through the same trampoline the launcher does (`host-launcher.ts`).
 */
async function host(argv: readonly string[], args: string[]): Promise<string> {
  if (!canRunRepairArgs(platform.os, args))
    throw new Error(
      "This path cannot be passed through cmd.exe. Run the command in PowerShell instead.",
    );
  const done =
    platform.os === "windows"
      ? await run("cmd.exe", ["/d", "/c", "call", ...argv, ...args], {
          timeoutMs: RUN_MS,
        })
      : await run("env", [...argv, ...args], { timeoutMs: RUN_MS });
  if (done.code !== 0)
    throw new Error(
      done.stderr.trim().split("\n").at(-1) ||
        `${args[0]} ended with ${String(done.code)}`,
    );
  return done.stdout;
}

export function DatabaseRepair(props: {
  argv: readonly string[];
  /** Starts the host again. */
  onRestored: () => void;
}) {
  const listed = signal<ListedBackup[] | undefined>(undefined);
  const chosen = signal<ListedBackup | undefined>(undefined);
  const working = signal(false);
  const failed = signal("");

  async function attempt(work: () => Promise<void>) {
    if (working()) return;
    working.set(true);
    failed.set("");
    try {
      await work();
    } catch (error) {
      logProblem(error);
      failed.set(problemText(error));
    } finally {
      working.set(false);
    }
  }
  const list = () =>
    attempt(async () => {
      const said = JSON.parse(
        await host(props.argv, ["restore", "--json"]),
      ) as { backups: ListedBackup[] };
      listed.set(
        said.backups.filter((one) => one.check === null || one.check === "ok"),
      );
    });
  const restore = (one: ListedBackup) =>
    attempt(async () => {
      await host(props.argv, ["restore", one.name, "--yes"]);
      chosen.set(undefined);
      listed.set(undefined);
      props.onRestored();
    });
  const bundle = () =>
    attempt(async () => {
      const folder = (await namedDownloadDir()) ?? undefined;
      const name = `eta-diagnostics-${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}.json`;
      const path = folder === undefined ? name : `${folder}/${name}`;
      await host(props.argv, ["diagnose", "--bundle", path]);
      showToast({
        title: uiText("diagnosticsBundleSaved"),
        body: path,
        ...(folder === undefined
          ? {}
          : {
              action: {
                label: uiText("diagnosticsRevealSaved"),
                onPress: () => void revealSaved(path).catch(logProblem),
              },
            }),
      });
    });

  return (
    <View style={{ gap: space[8] }}>
      <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
        <Button
          label={uiText("connectRestoreBackup")}
          tone="primary"
          size={control.sm}
          disabled={working()}
          onPress={() => void list()}
        />
        <Button
          label={uiText("connectSaveBundle")}
          size={control.sm}
          disabled={working()}
          onPress={() => void bundle()}
        />
      </View>
      <If when={failed()}>
        <Label variant="small" tone="red">
          {failed()}
        </Label>
      </If>
      <If when={listed()}>
        {(backups) => (
          <Modal
            title={uiText("connectChooseBackup")}
            compact
            onClose={() => listed.set(undefined)}
          >
            <If
              when={backups().length > 0}
              else={
                <Label variant="small" tone="muted">
                  {uiText("connectNoBackups")}
                </Label>
              }
            >
              <Each of={backups()}>
                {(one) => (
                  <ListRow
                    title={when(one().at)}
                    detail={[
                      one().reason,
                      one().version,
                      formatFileSize(one().bytes),
                    ].join(" · ")}
                    onPress={() => chosen.set(one())}
                  />
                )}
              </Each>
            </If>
          </Modal>
        )}
      </If>
      <If when={chosen()}>
        {(one) => (
          <ConfirmDialog
            title={uiText("dataRestoreTitle", { at: when(one().at) })}
            description={uiText("dataRestoreBody", { at: when(one().at) })}
            confirmLabel={uiText("dataRestoreNow")}
            tone="danger"
            phone={false}
            busy={working()}
            onConfirm={() => void restore(one())}
            onClose={() => chosen.set(undefined)}
          />
        )}
      </If>
    </View>
  );
}
