import type { JSX } from "nsh";
import type { Layout } from "../../components";
import type { HostAddress } from "../../services/host";
import type { NearbyHost } from "../../services/nearby-hosts";
import type { ConnectionFailure, Diagnosis } from "./diagnostics";
import { parseConnectLink } from "@eta/client-contracts/connect-link";
import { cleanup, effect, platform, signal, View } from "nsh";
import {
  needsLocalHostStart,
  normalizeHostOrigin,
  useSavedHosts,
} from "../../app/saved-hosts";
import { Button, colors, grow, Header, Label, row } from "../../components";
import { CloseButton } from "../../components/navigation-buttons";
import { control, icon, opacity, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { isFlatpak } from "../../services/flatpak";
import { addressFrom, useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { registerBackHandler } from "../../shared/back-handler";
import {
  ConnectionError,
  databaseMessage,
  LostPhoneConnection,
} from "./connection-errors";
import { diagnose } from "./diagnostics";
import { DownloadStatus } from "./download-progress";
import { HostFields } from "./host-fields";
import {
  canStartHost,
  isDesktopPlatform,
  LocalHostError,
  localProgress,
  startLocalHost,
} from "./local-host";
import { NearbyHostsList } from "./nearby-hosts-list";
import { PhoneConnectionForm } from "./phone-form";
import { SavedHostsList } from "./saved-hosts-list";
import { Scanner } from "./scanner";
import { cardWidth, ConnectionMessage, LocationOption } from "./visuals";
import { WorkspaceSkeleton } from "./workspace-skeleton";
export { WorkspaceSkeleton } from "./workspace-skeleton";

const failureText = {
  address: ["connectCannotReach", "connectCheckAddress"],
  "not-eta": ["connectWrongHost", "connectCheckPort"],
  unknown: ["connectNotOpened", "connectNotOpenedDetail"],
  local: ["connectStartFailed", "connectFixOrSwitch"],
  database: ["connectStartFailed", "connectDatabaseDamaged"],
  offline: ["connectDownloadOffline", "connectRetryNetwork"],
  checksum: ["connectChecksumFailure", "connectChecksumDetails"],
  lost: ["connectLostTitle", "connectAgentsContinue"],
} as const;

/** What a phone or tablet says when the host it was given doesn't let it in. */
const remoteText = {
  address: ["connectCannotReach", "connectUnreachableDetail"],
  "no-token": ["connectNoToken", "connectNoTokenDetail"],
  token: ["connectTokenRefused", "connectTokenRefusedDetail"],
  "not-eta": ["connectWrongHost", "connectCheckPort"],
  unknown: ["connectNotOpened", "connectNotOpenedDetail"],
} as const;

function shownAddress(origin?: string) {
  if (!origin) return "";
  try {
    const url = new URL(origin);
    return url.protocol === "http:" ? url.host : origin;
  } catch {
    return origin;
  }
}

export function Connection(props: {
  initial: HostAddress | null;
  layout: Layout;
  resuming: boolean;
  openingWeb?: boolean;
  flatpak?: boolean;
  choosingHost?: boolean;
  activeOrigin?: string;
  activeConnected?: boolean;
  backdrop?: JSX.Element;
  onCancel?: () => void;
  /** The local host was started from "Run on this computer"; the first-setup flow follows. */
  onLocalLaunch?: () => void;
  onConnect: (address: HostAddress) => void;
}) {
  const c = colors();
  const host = useHost();
  const savedHosts = useSavedHosts();
  const inFlatpak = props.flatpak ?? isFlatpak;
  const allowLocalHost = canStartHost && !inFlatpak;
  const draft = signal(shownAddress(props.initial?.origin));
  const token = signal(props.initial?.token ?? "");
  const remote = signal(
    Boolean(props.initial?.origin) ||
      Boolean(props.choosingHost) ||
      !allowLocalHost,
  );
  const scanned = signal(false);
  registerBackHandler({
    priority: "overlay",
    enabled: () => !scanned() && Boolean(props.onCancel),
    onBack: () => {
      props.onCancel?.();
      return true;
    },
  });
  const scanFailure = signal<"unavailable" | "invalid" | undefined>(undefined);
  const unavailable = () => uiText("connectScannerUnavailable");
  const starting = signal(false);
  const error = signal("");
  /** Why the local host stopped at its database, when it did. */
  const databaseKind = signal<string | undefined>(undefined);
  const databaseProgram = signal<string | undefined>(undefined);
  const databaseArgv = signal<readonly string[] | undefined>(undefined);
  /** The host that stopped is on another computer, and said so itself. */
  const databaseRemote = signal(false);
  const problem = signal<ConnectionFailure | undefined>(
    host.paused() && !props.choosingHost ? "lost" : undefined,
  );
  /** What the host or the network answered on the failed attempt, as received. */
  const detail = signal("");
  const attempt = signal<HostAddress | undefined>(
    host.paused() && !props.choosingHost
      ? (host.address() ?? undefined)
      : undefined,
  );
  const phone = () => props.layout === "phone" && !isDesktopPlatform;
  const desktop = () => props.layout === "desktop" || isDesktopPlatform;
  const tablet = () => !phone() && !desktop();
  const remoteFailure = () =>
    !desktop() &&
    (["token", "address", "not-eta", "unknown"].includes(problem() ?? "") ||
      (problem() === "database" && databaseRemote()));
  /** A 401 to an attempt that carried no token is a missing token, not a wrong one. */
  const remoteMessage = () => {
    const next = problem();
    return remoteText[
      next === "token" && !attempt()?.token
        ? "no-token"
        : next === "token" || next === "not-eta" || next === "unknown"
          ? next
          : "address"
    ];
  };
  const remoteDatabase = () => problem() === "database" && databaseRemote();
  const remoteTitle = () =>
    remoteDatabase()
      ? uiText("connectRemoteDatabase")
      : uiText(remoteMessage()[0]);
  const remoteReason = () =>
    remoteDatabase()
      ? databaseMessage(databaseKind())[1]!
      : uiText(remoteMessage()[1]);
  const scanNotice = () =>
    scanFailure() === "invalid"
      ? uiText("connectNotAConnectCode")
      : unavailable();
  const connecting = () =>
    props.openingWeb ||
    (!props.choosingHost &&
      !!host.address() &&
      !host.hasConnected() &&
      host.failures() === 0);
  const localBusy = () => starting() || props.resuming;
  const busy = () => connecting() || localBusy();
  const failure = () => {
    const next = problem();
    if (next === "database")
      return databaseRemote()
        ? [uiText("connectRemoteDatabase"), databaseMessage(databaseKind())[1]!]
        : databaseMessage(databaseKind());
    return next && next !== "token"
      ? failureText[next].map((key) => uiText(key))
      : undefined;
  };
  let generation = 0;

  effect(() => {
    if (props.initial) {
      draft.set(shownAddress(props.initial.origin));
      token.set(props.initial.token ?? "");
      remote.set(true);
    }
  });
  effect(() => {
    const next = host.address();
    if (host.failures() !== 1 || !next || host.hasConnected()) return;
    const revision = ++generation;
    void diagnose(next).then((diagnosis) => {
      if (
        revision !== generation ||
        host.address() !== next ||
        host.hasConnected()
      )
        return;
      show(next, diagnosis);
      if (diagnosis.failure === "token") host.start(null);
    });
  });

  // A host that went away, or one that stopped at its database, is asked again until it is back.
  effect(() => {
    const address = attempt();
    const waitingFor = problem();
    if ((waitingFor !== "lost" && !remoteDatabase()) || !address) return;
    let waiting = false;
    const timer = setInterval(() => {
      if (waiting) return;
      waiting = true;
      void diagnose(address)
        .then((diagnosis) => {
          if (problem() !== waitingFor || diagnosis.failure === "address")
            return;
          if (diagnosis.failure !== "database") begin(address);
          else if (waitingFor === "lost") show(address, diagnosis);
        })
        .finally(() => {
          waiting = false;
        });
    }, 5000);
    cleanup(() => clearInterval(timer));
  });

  /** What a failed attempt at a host on an address turned out to be. */
  function show(address: HostAddress, diagnosis: Diagnosis) {
    attempt.set(address);
    detail.set(diagnosis.detail);
    databaseRemote.set(diagnosis.database !== undefined);
    if (diagnosis.database !== undefined) {
      databaseKind.set(diagnosis.database.kind);
      // On its computer the host is `eta-host`, when it did not say more.
      databaseProgram.set(diagnosis.database.program ?? "eta-host");
      databaseArgv.set(undefined);
    }
    problem.set(diagnosis.failure);
  }

  function begin(address: HostAddress) {
    generation++;
    error.set("");
    scanFailure.set(undefined);
    problem.set(undefined);
    detail.set("");
    attempt.set(address);
    props.onConnect(address);
  }

  function connect() {
    if (busy() || !draft().trim()) return;
    try {
      const link = parseConnectLink(draft());
      begin({
        origin: addressFrom(link?.address ?? draft()),
        token: (link ? link.token : token().trim()) || undefined,
      });
    } catch (cause) {
      error.set(problemText(cause));
    }
  }

  async function launch() {
    if (busy() || !allowLocalHost) return;
    generation++;
    host.start(null);
    error.set("");
    problem.set(undefined);
    databaseRemote.set(false);
    starting.set(true);
    try {
      begin({ ...(await startLocalHost()), local: true });
      props.onLocalLaunch?.();
    } catch (cause) {
      error.set(problemText(cause));
      const kind = cause instanceof LocalHostError ? cause.kind : "start";
      databaseKind.set(
        cause instanceof LocalHostError ? cause.database : undefined,
      );
      databaseProgram.set(
        cause instanceof LocalHostError ? cause.program : undefined,
      );
      databaseArgv.set(
        cause instanceof LocalHostError ? cause.argv : undefined,
      );
      problem.set(
        kind === "checksum"
          ? "checksum"
          : kind === "database"
            ? "database"
            : kind === "offline" || kind === "interrupted"
              ? "offline"
              : "local",
      );
    } finally {
      starting.set(false);
    }
  }

  function change() {
    generation++;
    host.start(null);
    problem.set(undefined);
    error.set("");
  }

  function code(text: string) {
    scanned.set(false);
    try {
      const link = parseConnectLink(text);
      if (!link) throw new Error("Not a connect code");
      const origin = addressFrom(link.address);
      draft.set(origin);
      token.set(link.token);
      begin({ origin, token: link.token || undefined });
    } catch {
      scanFailure.set("invalid");
    }
  }

  function edit(set: (value: string) => void, value: string) {
    set(value);
    if (error()) error.set("");
    if (scanFailure()) scanFailure.set(undefined);
    if (problem() === "token") problem.set(undefined);
  }

  function retryConnection() {
    if (remoteDatabase() && attempt()) begin(attempt()!);
    else if (
      ["local", "offline", "checksum", "database"].includes(problem() ?? "") ||
      attempt()?.local
    )
      void launch();
    else if (attempt()) begin(attempt()!);
  }

  function useAnotherHost() {
    change();
    draft.set("");
    token.set("");
  }

  const activeOrigin = () =>
    props.activeOrigin
      ? (normalizeHostOrigin(props.activeOrigin) ?? props.activeOrigin)
      : undefined;

  function connectSaved(address: HostAddress) {
    if (busy()) return;
    draft.set(shownAddress(address.origin));
    token.set(address.token ?? "");
    remote.set(true);
    if (
      needsLocalHostStart({
        address,
        activeOrigin: activeOrigin(),
        activeOpen: Boolean(props.activeConnected),
        canStartHost: allowLocalHost,
      })
    ) {
      void launch();
      return;
    }
    begin(address);
  }

  const savedSection = (boxed: boolean) => (
    <If when={savedHosts.hosts().length}>
      <If
        when={boxed}
        else={
          <View style={{ paddingBottom: space[16] }}>
            <Label
              variant="caption"
              tone="muted"
              tracking="caps"
              style={{
                paddingHorizontal: space[16],
                paddingTop: space[12],
                paddingBottom: space[8],
              }}
            >
              {uiText("savedHosts")}
            </Label>
            <SavedHostsList
              hosts={savedHosts.hosts()}
              activeOrigin={props.activeOrigin}
              activeConnected={props.activeConnected}
              phone
              busy={Boolean(busy())}
              onConnect={connectSaved}
              onRename={(origin, name) => savedHosts.rename(origin, name)}
              onRemove={(origin) => savedHosts.remove(origin)}
            />
          </View>
        }
      >
        <SavedHostsList
          hosts={savedHosts.hosts()}
          activeOrigin={props.activeOrigin}
          activeConnected={props.activeConnected}
          phone={false}
          boxed
          busy={Boolean(busy())}
          onConnect={connectSaved}
          onRename={(origin, name) => savedHosts.rename(origin, name)}
          onRemove={(origin) => savedHosts.remove(origin)}
        />
      </If>
    </If>
  );

  /** A host found on this network: its address in the field, the token still to enter. */
  function pickNearby(host: NearbyHost) {
    if (busy()) return;
    draft.set(shownAddress(host.origin));
    token.set("");
    remote.set(true);
    error.set("");
    problem.set(undefined);
  }

  const nearbySection = (boxed: boolean) => (
    <NearbyHostsList
      saved={savedHosts.hosts().map((host) => host.origin)}
      phone={!boxed}
      boxed={boxed}
      busy={Boolean(busy())}
      onPick={pickNearby}
    />
  );

  const scanLabel = () =>
    remoteFailure() ? uiText("scanAgain") : uiText("scanTheCodeOnYourComputer");
  return (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
      <If when={!phone()}>
        {props.backdrop ?? <WorkspaceSkeleton layout={props.layout} backdrop />}
      </If>
      <View
        style={{
          ...grow,
          justifyContent: phone() ? "flex-start" : "center",
          alignItems: "center",
          padding: phone() ? 0 : space[24],
        }}
      >
        <If when={failure() && !phone() && !remoteFailure()}>
          <ConnectionError
            layout={props.layout}
            tablet={tablet()}
            message={failure()!}
            problem={problem()}
            address={attempt()}
            error={error() || detail()}
            program={databaseProgram()}
            argv={databaseArgv()}
            remote={databaseRemote()}
            lastOnline={host.lastOnline()}
            onRetry={retryConnection}
            onChange={
              tablet() && problem() === "lost" ? useAnotherHost : change
            }
          />
        </If>
        <If when={phone() && problem() === "lost"}>
          <LostPhoneConnection
            address={attempt()}
            lastOnline={host.lastOnline()}
            onRetry={retryConnection}
            onChange={useAnotherHost}
          />
        </If>
        <If when={localProgress()}>
          <DownloadStatus layout={props.layout} />
        </If>
        <If
          when={
            !localProgress() &&
            (!failure() || remoteFailure() || (phone() && problem() !== "lost"))
          }
        >
          <View
            style={{
              width: "100%",
              ...(phone()
                ? grow
                : {
                    maxWidth: cardWidth,
                    borderWidth: 1,
                    borderColor: c().strong,
                  }),
              backgroundColor: c().canvas,
            }}
          >
            <If when={desktop()}>
              <Header
                title={
                  props.onCancel
                    ? uiText("switchHost")
                    : uiText("whereShouldEtaRun")
                }
                layout={props.layout}
                inset={space[16]}
                end={space[12]}
                dialog
              >
                <If when={props.onCancel}>
                  <View style={grow} />
                  <CloseButton
                    size={control.sm}
                    iconSize={icon.md}
                    style={{ paddingHorizontal: 0 }}
                    onPress={props.onCancel!}
                  />
                </If>
              </Header>
            </If>
            <If when={tablet()}>
              <Header
                title={
                  remoteFailure()
                    ? remoteTitle()
                    : props.onCancel
                      ? uiText("switchHost")
                      : uiText("connectToOneHostReachEvery")
                }
                layout={props.layout}
                inset={space[16]}
                end={space[12]}
                dialog
              >
                <If when={props.onCancel}>
                  <View style={grow} />
                  <CloseButton
                    size={control.sm}
                    iconSize={icon.md}
                    style={{ paddingHorizontal: 0 }}
                    onPress={props.onCancel!}
                  />
                </If>
              </Header>
            </If>
            <If when={phone()}>
              <PhoneConnectionForm
                saved={
                  <>
                    {savedSection(false)}
                    {nearbySection(false)}
                  </>
                }
                address={draft()}
                remoteFailure={remoteFailure()}
                remoteTitle={remoteTitle()}
                remoteReason={remoteReason()}
                remoteDetail={detail()}
                connecting={Boolean(connecting())}
                busy={Boolean(busy())}
                scanFailure={Boolean(scanFailure())}
                scanNotice={scanNotice()}
                scanLabel={scanLabel()}
                error={error()}
                onCancel={props.onCancel}
                onConnect={connect}
                onDismissScan={() => scanFailure.set(undefined)}
                onScan={scan}
              >
                <HostFields
                  plain
                  address={draft()}
                  token={token()}
                  onAddress={(value) => edit(draft.set, value)}
                  onToken={(value) => edit(token.set, value)}
                  onSubmit={connect}
                />
              </PhoneConnectionForm>
            </If>
            <If when={!phone()}>
              <View
                style={{
                  padding: space[16],
                  gap: tablet() ? space[16] : space[12],
                }}
              >
                {savedSection(true)}
                {nearbySection(true)}
                <If
                  when={desktop()}
                  else={
                    <View style={{ gap: space[4] }}>
                      <Label tone="mutedInk">
                        {remoteFailure()
                          ? remoteReason()
                          : uiText("thePhoneIsOnlyAScreen")}
                      </Label>
                      <If when={remoteFailure() && detail()}>
                        <Label variant="caption" tone="muted" lines={3}>
                          {detail()}
                        </Label>
                      </If>
                    </View>
                  }
                >
                  <View style={{ gap: space[8] }}>
                    <LocationOption
                      title={
                        localBusy()
                          ? uiText("starting")
                          : uiText("runOnThisComputer")
                      }
                      description={
                        inFlatpak
                          ? uiText("flatpakLocalHostUnavailable")
                          : uiText("theHostAndItsDataStay")
                      }
                      selected={false}
                      disabled={!allowLocalHost || busy()}
                      onPress={() => void launch()}
                    />
                    <LocationOption
                      title={uiText("connectToAnExistingHost")}
                      description={uiText("thisComputerIsOnlyAScreen")}
                      selected={remote() && !localBusy()}
                      disabled={busy()}
                      onPress={() => remote.set(true)}
                    />
                  </View>
                </If>
                <If when={remote() || !desktop()}>
                  <HostFields
                    address={draft()}
                    token={token()}
                    tablet={tablet()}
                    tokenWrong={tablet() && problem() === "token"}
                    onAddress={(value) => edit(draft.set, value)}
                    onToken={(value) => edit(token.set, value)}
                    onSubmit={connect}
                  />
                  <ConnectionMessage
                    error={
                      error() ||
                      (desktop() && problem() === "token" ? remoteTitle() : "")
                    }
                    detail={
                      desktop() && problem() === "token"
                        ? uiText("connectTokenWhere")
                        : undefined
                    }
                  />
                </If>
              </View>
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  borderTopWidth: 1,
                  borderColor: c().border,
                  gap: tablet() ? space[8] : space[12],
                  padding: space[12],
                  paddingHorizontal: space[16],
                }}
              >
                <If when={tablet()}>
                  <Button
                    label={scanLabel()}
                    size={control.touch}
                    labelVariant="body"
                    style={{ flex: 1, paddingHorizontal: space[12] }}
                    onPress={scan}
                    disabled={busy()}
                    dimDisabled={false}
                  />
                </If>
                <If when={desktop()}>
                  <Label variant="small" tone="muted" style={{ flex: 1 }}>
                    {inFlatpak
                      ? uiText("flatpakLocalHostFooter")
                      : uiText("theTwoKeepSeparateDataSwitching")}
                  </Label>
                </If>
                <View style={{ ...row, gap: space[8] }}>
                  <If when={props.onCancel}>
                    <Button
                      label={uiText("cancel")}
                      size={tablet() ? control.touch : undefined}
                      style={{ paddingHorizontal: space[12] }}
                      onPress={props.onCancel!}
                    />
                  </If>
                  <If when={remote() || !desktop()}>
                    <Button
                      label={
                        remoteFailure() ? uiText("retry") : uiText("connect")
                      }
                      tone="primary"
                      size={tablet() ? control.touch : undefined}
                      style={
                        tablet()
                          ? {
                              paddingHorizontal: space[24],
                              opacity:
                                !draft().trim() || localBusy()
                                  ? opacity.disabled
                                  : 1,
                            }
                          : { paddingHorizontal: space[12] }
                      }
                      disabled={!draft().trim() || localBusy()}
                      busy={connecting()}
                      onPress={connect}
                    />
                  </If>
                </View>
              </View>
            </If>
          </View>
        </If>
      </View>
      <If when={scanned()}>
        <Scanner
          onCode={code}
          onClose={() => scanned.set(false)}
          onUnavailable={() => {
            scanned.set(false);
            reportUnavailable();
          }}
        />
      </If>
    </View>
  );

  function scan() {
    error.set("");
    scanFailure.set(undefined);
    if (platform.os === "web") {
      reportUnavailable();
      return;
    }
    scanned.set(true);
  }

  function reportUnavailable() {
    if (phone()) scanFailure.set("unavailable");
    else error.set(unavailable());
  }
}
