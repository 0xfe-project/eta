import type {
  BackupReason,
  BackupSettings,
  CheckResult,
  DataBackups,
  DatabaseCheck,
  DataSpace,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import { signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  grow,
  Label,
  row,
  SmoothScroll,
} from "../../../components";
import { ToggleSwitch } from "../../../components/toggle-switch";
import { control, space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { logProblem, problemText } from "../../../services/problem-text";
import { ConfirmDialog, CopyButton } from "../../../ui";
import { formatFileSize } from "../../chat/files/format";
import { SectionHeader } from "../section";
import { stamp } from "./format";

const KEEP_DAILY = [3, 7, 14, 30] as const;
const MB = 1024 * 1024;
const MAX_BYTES = [500 * MB, 1024 * MB, 5 * 1024 * MB, null] as const;

const reasonText = (reason: BackupReason | "reset") =>
  uiText(
    (
      {
        upgrade: "dataReasonUpgrade",
        migration: "dataReasonMigration",
        daily: "dataReasonDaily",
        restore: "dataReasonRestore",
        manual: "dataReasonManual",
        reset: "dataReasonReset",
      } as const
    )[reason],
  );

/** One row of the list: what it is on the left, what can be done with it on the right. */
function Line(props: {
  phone: boolean;
  title: string;
  detail?: string;
  tone?: "red" | "warningInk";
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <View
      style={{
        ...row,
        minHeight: props.phone ? space[48] : space[40],
        gap: space[16],
        paddingHorizontal: space[16],
        paddingVertical: space[8],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
        <Label lines={1}>{props.title}</Label>
        <If when={props.detail}>
          <Label variant="small" tone={props.tone ?? "muted"} lines={2}>
            {props.detail}
          </Label>
        </If>
      </View>
      {props.children}
    </View>
  );
}

/** Settings › Logs & debugging › Data: the database, its backups, the space, starting over. */
export function DataPage(props: { phone: boolean }) {
  const host = useHost();
  follow(() => "data");
  const backups = () => host.section<DataBackups>("data", "backups");
  const settings = () => host.section<BackupSettings>("data", "settings");
  const check = () => host.section<DatabaseCheck>("data", "check");
  const busy = signal<string | undefined>(undefined);
  const problem = signal("");
  const checked = signal<CheckResult | undefined>(undefined);
  const space = signal<DataSpace | undefined>(undefined);
  const deleting = signal<string | undefined>(undefined);
  const size = () => (props.phone ? control.md : control.sm);

  /** Runs one action at a time; what went wrong is said under the list. */
  async function act(name: string, work: () => Promise<void>) {
    if (busy() !== undefined) return;
    busy.set(name);
    problem.set("");
    try {
      await work();
    } catch (error) {
      logProblem(error);
      problem.set(problemText(error));
    } finally {
      busy.set(undefined);
    }
  }
  const setSettings = (change: Partial<BackupSettings>) =>
    void act("settings", async () => {
      await host.call("data", "setSettings", change);
    });

  const backupDetail = (
    one: DataBackups["backups"][number],
  ): { text: string; tone?: "red" | "warningInk" } => {
    const parts = [
      reasonText(one.reason),
      one.version,
      formatFileSize(one.bytes),
    ];
    if (one.check !== null && one.check !== "ok")
      return {
        text: [...parts, uiText("dataDamaged")].join(" · "),
        tone: "red",
      };
    if (one.sameKey === false)
      return {
        text: [...parts, uiText("dataOtherKey")].join(" · "),
        tone: "warningInk",
      };
    return { text: parts.join(" · ") };
  };

  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <SectionHeader title={uiText("dataDatabase")} phone={props.phone}>
        <Button
          label={uiText("dataCheckNow")}
          size={size()}
          busy={busy() === "check"}
          onPress={() =>
            void act("check", async () => {
              checked.set(await host.call<CheckResult>("data", "check", {}));
            })
          }
        />
      </SectionHeader>
      <Line
        phone={props.phone}
        title={uiText("dataCheckedAt")}
        detail={
          checked()?.ok === false
            ? (checked() as { result: string }).result
            : check()?.at
              ? stamp(check()!.at!)
              : uiText("dataNeverChecked")
        }
        tone={checked()?.ok === false ? "red" : undefined}
      />

      <SectionHeader title={uiText("dataBackups")} phone={props.phone}>
        <Button
          label={uiText("dataBackupNow")}
          size={size()}
          busy={busy() === "backup"}
          onPress={() =>
            void act("backup", async () => {
              await host.call("data", "backupNow", {});
            })
          }
        />
      </SectionHeader>
      <If
        when={
          (backups()?.backups.length ?? 0) + (backups()?.resets.length ?? 0) > 0
        }
        else={<Line phone={props.phone} title={uiText("dataNoBackups")} />}
      >
        <Each of={backups()?.backups ?? []}>
          {(one) => (
            <Line
              phone={props.phone}
              title={stamp(one().at)}
              detail={backupDetail(one()).text}
              tone={backupDetail(one()).tone}
            >
              <CopyButton
                label={uiText("dataCopyRestore")}
                value={`eta-host restore ${one().name} --yes`}
                size={size()}
              />
              <Button
                label={uiText("dataDelete")}
                tone="ghost"
                size={size()}
                onPress={() => deleting.set(one().name)}
              />
            </Line>
          )}
        </Each>
        <Each of={backups()?.resets ?? []}>
          {(one) => (
            <Line
              phone={props.phone}
              title={stamp(one().at)}
              detail={reasonText("reset")}
            >
              <CopyButton
                label={uiText("dataCopyRestore")}
                value={`eta-host restore ${one().name} --yes`}
                size={size()}
              />
              <Button
                label={uiText("dataDelete")}
                tone="ghost"
                size={size()}
                onPress={() => deleting.set(one().name)}
              />
            </Line>
          )}
        </Each>
      </If>
      <Line phone={props.phone} title={uiText("dataRestoreHint")} />

      <If when={settings()}>
        {(current) => (
          <>
            <SectionHeader title={uiText("dataAuto")} phone={props.phone}>
              <ToggleSwitch
                label={uiText("dataAuto")}
                checked={current().auto}
                disabled={busy() !== undefined}
                onChange={(auto) => setSettings({ auto })}
              />
            </SectionHeader>
            <Line phone={props.phone} title={uiText("dataKeep")}>
              <ActionMenu
                label={uiText("dataKeep")}
                value={uiText("dataKeepCount", {
                  count: String(current().keepDaily),
                })}
              >
                <Each of={[...KEEP_DAILY]}>
                  {(choice) => (
                    <ActionItem
                      label={uiText("dataKeepCount", {
                        count: String(choice()),
                      })}
                      checked={choice() === current().keepDaily}
                      onSelect={() => setSettings({ keepDaily: choice() })}
                    />
                  )}
                </Each>
              </ActionMenu>
            </Line>
            <Line phone={props.phone} title={uiText("dataLimit")}>
              <ActionMenu
                label={uiText("dataLimit")}
                value={
                  current().maxBytes === null
                    ? uiText("dataNoLimit")
                    : formatFileSize(current().maxBytes!)
                }
              >
                <Each of={[...MAX_BYTES]}>
                  {(choice) => (
                    <ActionItem
                      label={
                        choice() === null
                          ? uiText("dataNoLimit")
                          : formatFileSize(choice()!)
                      }
                      checked={choice() === current().maxBytes}
                      onSelect={() => setSettings({ maxBytes: choice() })}
                    />
                  )}
                </Each>
              </ActionMenu>
            </Line>
          </>
        )}
      </If>

      <SectionHeader title={uiText("dataSpace")} phone={props.phone}>
        <Button
          label={uiText("dataMeasure")}
          size={size()}
          busy={busy() === "space"}
          onPress={() =>
            void act("space", async () => {
              space.set(await host.call<DataSpace>("data", "space", {}));
            })
          }
        />
      </SectionHeader>
      <If when={space()}>
        {(measured) => (
          <>
            <Line
              phone={props.phone}
              title={uiText("dataTotal")}
              detail={formatFileSize(measured().total)}
            />
            <Each of={measured().entries}>
              {(entry) => (
                <Line
                  phone={props.phone}
                  title={entry().name}
                  detail={formatFileSize(entry().bytes)}
                />
              )}
            </Each>
          </>
        )}
      </If>

      <SectionHeader title={uiText("dataReset")} phone={props.phone} />
      <Line phone={props.phone} title={uiText("dataResetHint")}>
        <CopyButton
          label={uiText("dataCopyReset")}
          value="eta-host reset --yes"
          size={size()}
        />
      </Line>
      <Line phone={props.phone} title={uiText("dataFactoryHint")}>
        <CopyButton
          label={uiText("dataCopyReset")}
          value="eta-host reset --factory --yes"
          size={size()}
        />
      </Line>

      <If when={problem()}>
        <Line phone={props.phone} title={problem()} />
      </If>
      <If when={deleting()}>
        {(name) => (
          <ConfirmDialog
            title={uiText("dataDeleteTitle", { name: name() })}
            description={uiText("dataDeleteBody")}
            confirmLabel={uiText("dataDeleteConfirm")}
            tone="danger"
            phone={props.phone}
            busy={busy() === "delete"}
            error={problem() || undefined}
            onConfirm={() =>
              void act("delete", async () => {
                await host.call("data", "delete", { name: name() });
                deleting.set(undefined);
              })
            }
            onClose={() => deleting.set(undefined)}
          />
        )}
      </If>
    </SmoothScroll>
  );
}
