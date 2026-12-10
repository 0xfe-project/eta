import type { Layout } from "../../components";
import type { HostAddress } from "../../services/host";
import type { ConnectionFailure } from "./diagnostics";
import { canRunRepairArgs } from "@eta/client-contracts/host-launcher";
import { platform, View } from "nsh";
import {
  Button,
  colors,
  Fonts,
  grow,
  Header,
  Label,
  monoFontFamily,
  row,
} from "../../components";
import { control, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { CopyButton } from "../../ui";
import { DatabaseRepair } from "./database-repair";
import { cardWidth } from "./visuals";

function Mono(props: { children?: string; lines?: number }) {
  const fonts = Fonts();
  return (
    <Label
      variant="small"
      tone="muted"
      lines={props.lines}
      style={{ fontFamily: monoFontFamily(fonts()) }}
    >
      {props.children}
    </Label>
  );
}

/** The host the app runs, as a terminal reaches it. */
/** Where the desktop app keeps its host, for a host too old to say how it was started. */
const desktopHost = (): string =>
  platform.os === "windows"
    ? '& "$env:USERPROFILE\\.eta\\desktop\\host\\eta-host.exe"'
    : "~/.eta/desktop/host/eta-host";

/** What a host that stopped at its database can be helped with, from a terminal. */
function DatabaseCommands(props: { program?: string }) {
  const program = () => props.program ?? desktopHost();
  const command = (text: string, label: string) => (
    <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Mono>{text}</Mono>
      </View>
      <CopyButton
        label={label}
        tooltip={label}
        value={text}
        size={control.sm}
        iconOnly
      />
    </View>
  );
  return (
    <View style={{ gap: space[8] }}>
      {command(`${program()} restore`, uiText("connectCopyBackups"))}
      {command(`${program()} diagnose --bundle`, uiText("connectCopyBundle"))}
    </View>
  );
}

function lastSeen(address?: HostAddress, lastOnline?: number | null) {
  const host = address?.origin ? new URL(address.origin).host : "";
  return lastOnline
    ? host +
        uiText("lastOnline", {
          toLocaleTimeString: new Date(lastOnline).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }),
        })
    : host;
}

/** What the connection page says of a host that stopped at its database, by the kind it named. */
export function databaseMessage(kind: string | undefined): readonly string[] {
  return [
    uiText("connectStartFailed"),
    uiText(
      kind === "migration"
        ? "connectDatabaseMigration"
        : kind === "disk"
          ? "connectDatabaseDisk"
          : kind === "rolledback"
            ? "connectDatabaseRolledBack"
            : "connectDatabaseDamaged",
    ),
  ];
}

interface RetryProps {
  address?: HostAddress;
  onRetry: () => void;
  onChange: () => void;
}

export function ConnectionError(
  props: RetryProps & {
    message: readonly string[];
    problem?: ConnectionFailure;
    error: string;
    /** How to run the host that stopped, as it said. */
    program?: string;
    /** The same as words: the app runs its `restore` itself. */
    argv?: readonly string[];
    /** The host that stopped is on another computer: the commands are for there. */
    remote?: boolean;
    layout: Layout;
    tablet: boolean;
    lastOnline: number | null;
  },
) {
  const c = colors();
  const lost = () => props.tablet && props.problem === "lost";
  return (
    <View
      style={{
        width: "100%",
        maxWidth: cardWidth,
        borderWidth: 1,
        borderColor: c().strong,
        backgroundColor: c().canvas,
      }}
    >
      <Header
        title={lost() ? uiText("lostTheConnectionToTheHost") : props.message[0]}
        layout={props.layout}
        inset={space[16]}
        dialog
      />
      <View style={{ padding: space[16], gap: lost() ? space[8] : space[12] }}>
        <If
          when={lost()}
          else={
            <If
              when={
                (props.problem === "address" ||
                  props.problem === "not-eta" ||
                  props.problem === "lost" ||
                  props.remote) &&
                props.address
              }
            >
              <Mono>{props.address?.origin}</Mono>
            </If>
          }
        >
          <Label tone="muted">
            {lastSeen(props.address, props.lastOnline)}
          </Label>
        </If>
        <Label tone="mutedInk">
          {lost() ? uiText("agentsKeepRunningOnTheHost") : props.message[1]}
        </Label>
        <If
          when={
            (props.problem === "local" ||
              props.problem === "unknown" ||
              props.problem === "database") &&
            props.error
          }
        >
          <Mono lines={props.problem === "unknown" ? 3 : undefined}>
            {props.error}
          </Mono>
        </If>
        <If when={props.problem === "database"}>
          <If
            when={
              props.argv && canRunRepairArgs(platform.os, props.argv)
                ? props.argv
                : undefined
            }
            else={
              <>
                <If when={props.remote}>
                  <Label variant="small" tone="mutedInk">
                    {uiText("connectRemoteDatabaseWhere")}
                  </Label>
                </If>
                <DatabaseCommands program={props.program} />
              </>
            }
          >
            {(argv) => (
              <DatabaseRepair argv={argv()} onRestored={props.onRetry} />
            )}
          </If>
        </If>
      </View>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          borderTopWidth: 1,
          borderColor: c().border,
          gap: space[8],
          padding: space[12],
          paddingHorizontal: space[16],
        }}
      >
        <If
          when={lost()}
          else={
            <>
              <Button
                label={uiText("retry")}
                tone="primary"
                size={control.sm}
                style={{ paddingHorizontal: space[12] }}
                onPress={props.onRetry}
              />
              <Button
                label={uiText("changeConnection")}
                size={control.sm}
                style={{ paddingHorizontal: space[12] }}
                onPress={props.onChange}
              />
            </>
          }
        >
          <Button
            label={uiText("useAnotherHost")}
            size={control.touch}
            labelVariant="body"
            style={{ paddingHorizontal: space[24] }}
            onPress={props.onChange}
          />
          <Button
            label={uiText("retry")}
            tone="primary"
            size={control.touch}
            labelVariant="body"
            style={{ paddingHorizontal: space[24] }}
            onPress={props.onRetry}
          />
        </If>
      </View>
    </View>
  );
}

export function LostPhoneConnection(
  props: RetryProps & { lastOnline: number | null },
) {
  return (
    <View style={{ ...grow, width: "100%" }}>
      <View
        style={{
          ...grow,
          justifyContent: "flex-end",
          gap: space[8],
          paddingHorizontal: space[16],
          paddingBottom: space[32],
        }}
      >
        <Label tracking="tight" variant="display">
          ETA
        </Label>
        <Label tracking="tight" variant="title">
          {uiText("lostTheConnectionToTheHost")}
        </Label>
        <Label tone="muted">{lastSeen(props.address, props.lastOnline)}</Label>
        <Label tone="muted">{uiText("agentsKeepRunningOnTheHost")}</Label>
      </View>
      <View
        style={{
          paddingHorizontal: space[16],
          paddingTop: space[8],
          paddingBottom: space[32],
          gap: space[8],
        }}
      >
        <Button
          label={uiText("retry")}
          tone="primary"
          size={control.touch}
          labelVariant="body"
          onPress={props.onRetry}
        />
        <Button
          label={uiText("useAnotherHost")}
          size={control.touch}
          labelVariant="body"
          onPress={props.onChange}
        />
      </View>
    </View>
  );
}
