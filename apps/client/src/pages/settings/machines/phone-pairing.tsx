import type {
  MachineResults,
  MachineRouteView,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { parseConnectLink } from "@eta/client-contracts/connect-link";
import {
  Clipboard,
  Image,
  openUrl,
  Overlay,
  signal,
  View,
  windowSize,
} from "nsh";
import qrCode from "qrcode-generator";
import { Button, colors, Field, Label, Modal, row } from "../../../components";
import { CloseButton } from "../../../components/navigation-buttons";
import { control, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { Callout, Chip, CopyButton } from "../../../ui";
import {
  alternateTailscalePort,
  isLoopbackUrl,
  mergeTailscaleServeResult,
  normalizeCustomHostUrl,
  routeChipLabel,
  setTailscaleServeArgs,
  syncLocalSessionAuth,
  TAILSCALE_SERVE_CALL_TIMEOUT_MS,
  tailscaleDiagnosticText,
  tailscaleHttpsUrl,
} from "./remote-access";

/** The pairing code, square, and the sheet or popover around it: narrower than any dialog. */
const qrWidth = { phone: 180, wide: 140 } as const;
const pairingWidth = 304;
const widePopoverThreshold = 1440;
const tailscaleDownloadUrl = "https://tailscale.com/download";
const tailscaleDnsUrl = "https://login.tailscale.com/admin/dns";

/**
 * What the dialog shows, from the host's own answers. A reachable route always wins: a host with a
 * public URL or a LAN listen pairs without Tailscale. Only with nothing reachable does Tailscale's
 * state pick the guidance.
 */
type PairingState =
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  | { kind: "tailscale-missing"; installed: boolean }
  | { kind: "local-only"; address: string }
  | { kind: "limited" }
  | { kind: "ready" };

/** An answer that lists the host's routes; a host on 0.5.0 gives its tailnet address alone. */
function withRoutes(answer: MachineResults["addresses"] | undefined) {
  return answer && "routes" in answer ? answer : undefined;
}

/** The note under a route: where a phone has to be for the address to work. */
function routeNote(kind: MachineRouteView["kind"] | "custom"): string {
  switch (kind) {
    case "lan":
      return uiText("phoneRouteNoteLan");
    case "tailnet":
      return uiText("phoneRouteNoteTailnet");
    case "tailscale_https":
      return uiText("phoneRouteNoteTailscaleHttps");
    case "custom":
      return uiText("phoneRouteNoteCustom");
    case "public":
    case "loopback":
      return "";
  }
}

/**
 * The pairing code. Beside the wide settings dialog it is a popover to its right; on a tablet it
 * drops from the Connect phone button (`anchor`); on a phone it is a sheet.
 */
export function PhonePairing(props: {
  phone: boolean;
  anchor?: ViewRef;
  initialAddresses?: MachineResults["addresses"];
  onAddressesChange?: (next: MachineResults["addresses"]) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const addresses = signal<MachineResults["addresses"] | undefined>(
    withRoutes(props.initialAddresses),
  );
  const discovery = signal<MachineResults["discover"] | undefined>(undefined);
  const tailscale = signal<TailscaleServeStatusView | undefined>(
    props.initialAddresses?.tailscaleServe,
  );
  /** Where a host that lists no routes listens, when that is this computer only. */
  const localAddress = signal("");
  const checking = signal(false);
  const checkProblem = signal("");
  const mode = signal<"route" | "custom">("route");
  const selectedUrl = signal("");
  const customInput = signal("");
  const customError = signal("");
  const qr = signal<
    { link: string; url: string; image: string; token: boolean } | undefined
  >(undefined);
  const qrError = signal("");
  const qrBusy = signal(false);
  const tailscaleBusy = signal<"" | "enabling" | "disabling">("");
  const copied = signal(false);
  let qrSeq = 0;
  let checkSeq = 0;

  const wide = () => windowSize().width >= widePopoverThreshold && !props.phone;
  const popover = () => wide() || (!props.phone && !!props.anchor);
  const reachableRoutes = () =>
    (addresses()?.routes ?? []).filter((route) => route.reachable);
  const ts = () => tailscale() ?? addresses()?.tailscaleServe;
  const tsDiagnostic = () => tailscaleDiagnosticText(ts());
  const retryPort = () => alternateTailscalePort(ts());
  const retrySamePort = () => {
    const status = ts();
    if (status?.diagnostic !== "probe-failed") return undefined;
    const port = status.attemptedPort ?? status.port;
    return port && port !== 443 ? port : undefined;
  };
  const canEnableTailscale = () => {
    const status = ts();
    return (
      host.can("machines.setTailscaleServe") &&
      !!status &&
      status.installed &&
      status.running &&
      !status.activeUrl
    );
  };
  /** Tailscale up on this host: `discover` says so when it ran, else the Serve status. */
  const tailscaleUp = () => {
    const found = discovery();
    if (found) return found.available;
    const status = ts();
    return !!status && status.installed && status.running;
  };
  const selectedKind = (): MachineRouteView["kind"] | "custom" =>
    mode() === "custom"
      ? "custom"
      : (reachableRoutes().find((route) => route.url === selectedUrl())?.kind ??
        "public");

  const state = (): PairingState => {
    if (checkProblem()) return { kind: "failed", problem: checkProblem() };
    const current = addresses();
    if (!current) {
      // A host that lists no routes gives only the code.
      if (checking() || qrBusy()) return { kind: "loading" };
      return localAddress()
        ? { kind: "local-only", address: localAddress() }
        : { kind: "ready" };
    }
    const preferred = reachableRoutes().find(
      (route) => route.url === current.preferredUrl,
    );
    if (preferred)
      return preferred.kind === "public" || preferred.kind === "tailscale_https"
        ? { kind: "ready" }
        : { kind: "limited" };
    if (reachableRoutes().length > 0) return { kind: "limited" };
    if (!tailscaleUp())
      return {
        kind: "tailscale-missing",
        installed: ts()?.installed ?? false,
      };
    return {
      kind: "local-only",
      address: `${current.listeningHost}:${current.port}`,
    };
  };

  async function generate(url?: string) {
    const seq = ++qrSeq;
    qrBusy.set(true);
    qrError.set("");
    qr.set(undefined);
    localAddress.set("");
    copied.set(false);
    if (url && isLoopbackUrl(url)) {
      qrBusy.set(false);
      return;
    }
    try {
      const link = await host.call<MachineResults["phoneLink"]>(
        "machines",
        "phoneLink",
        url ? { url } : {},
      );
      if (seq !== qrSeq) return;
      if (isLoopbackUrl(link.url)) {
        localAddress.set(new URL(link.url).host);
        return;
      }
      const image = qrCode(0, "M");
      image.addData(link.link);
      image.make();
      qr.set({
        ...link,
        image: `data:image/svg+xml;base64,${btoa(image.createSvgTag(4, 16))}`,
        token: !!parseConnectLink(link.link)?.token,
      });
    } catch {
      if (seq !== qrSeq) return;
      qrError.set(uiText("phoneCodeFailed"));
    } finally {
      if (seq === qrSeq) qrBusy.set(false);
    }
  }

  /** Ask the host again (`discover`, `addresses`, then `phoneLink`) and land on what it says now. */
  async function check() {
    const seq = ++checkSeq;
    if (!host.can("machines.addresses")) {
      await generate();
      return;
    }
    checking.set(true);
    qrSeq++;
    qrBusy.set(false);
    qr.set(undefined);
    qrError.set("");
    try {
      const [found, next] = await Promise.all([
        host.can("machines.discover")
          ? host
              .call<MachineResults["discover"]>("machines", "discover", {})
              .catch(() => undefined)
          : Promise.resolve(undefined),
        host.call<MachineResults["addresses"]>("machines", "addresses", {}),
      ]);
      if (seq !== checkSeq) return;
      checkProblem.set("");
      discovery.set(found);
      addresses.set(withRoutes(next));
      if (!withRoutes(next)) {
        tailscale.set(undefined);
        void generate();
        return;
      }
      tailscale.set(next.tailscaleServe);
      props.onAddressesChange?.(next);
      if (mode() === "custom" && selectedUrl()) {
        void generate(selectedUrl());
        return;
      }
      const reachable = next.routes.filter((route) => route.reachable);
      const url = reachable.some((route) => route.url === selectedUrl())
        ? selectedUrl()
        : (next.preferredUrl ?? reachable[0]?.url ?? "");
      mode.set("route");
      selectedUrl.set(url);
      if (url && !isLoopbackUrl(url)) void generate(url);
    } catch (err) {
      if (seq !== checkSeq) return;
      checkProblem.set(problemText(err));
    } finally {
      if (seq === checkSeq) checking.set(false);
    }
  }

  async function setTailscaleServe(enabled: boolean, port?: number) {
    if (tailscaleBusy()) return;
    tailscaleBusy.set(enabled ? "enabling" : "disabling");
    qrError.set("");
    try {
      const result = await host.call<MachineResults["setTailscaleServe"]>(
        "machines",
        "setTailscaleServe",
        setTailscaleServeArgs(enabled, port),
        { timeoutMs: TAILSCALE_SERVE_CALL_TIMEOUT_MS },
      );
      if (result.accessToken) {
        void syncLocalSessionAuth(host, result.accessToken);
      }
      const merged = mergeTailscaleServeResult(addresses(), result);
      addresses.set(merged);
      tailscale.set(result.tailscaleServe);
      props.onAddressesChange?.(merged);
      if (enabled && result.ok) {
        const nextUrl =
          result.tailscaleServe.activeUrl ??
          result.preferredUrl ??
          result.routes.find((route) => route.reachable)?.url ??
          "";
        if (nextUrl && !isLoopbackUrl(nextUrl)) {
          mode.set("route");
          selectedUrl.set(nextUrl);
          void generate(nextUrl);
        }
      }
    } catch (err) {
      qrError.set(problemText(err));
    } finally {
      tailscaleBusy.set("");
    }
  }

  function submitCustomUrl() {
    const parsed = normalizeCustomHostUrl(customInput());
    if (!parsed.ok) {
      customError.set(
        uiText(
          parsed.reason === "loopback"
            ? "phoneCustomUrlLoopback"
            : "phoneCustomUrlInvalid",
        ),
      );
      return;
    }
    customError.set("");
    mode.set("custom");
    selectedUrl.set(parsed.url);
    void generate(parsed.url);
  }

  void check();

  const buttonSize = () => (props.phone ? control.touch : control.md);

  const checkAgain = () => (
    <Button
      label={checking() ? uiText("phoneChecking") : uiText("phoneCheckAgain")}
      tone="plain"
      size={buttonSize()}
      busy={checking()}
      disabled={!!tailscaleBusy()}
      onPress={() => void check()}
    />
  );

  const steps = (items: string[]) => (
    <View style={{ gap: space[4] }}>
      <Each of={items} key={(item) => item}>
        {(item, index) => (
          <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
            <Label variant="small" tone="muted" style={{ minWidth: space[12] }}>
              {`${index() + 1}.`}
            </Label>
            <Label variant="small" style={{ flex: 1, minWidth: 0 }}>
              {item()}
            </Label>
          </View>
        )}
      </Each>
    </View>
  );

  /** Tailscale HTTPS: the one-click action, its diagnostics, and the ways out of a failure. */
  const tailscaleActions = () => (
    <View style={{ gap: space[8] }}>
      <If when={canEnableTailscale()}>
        <View style={{ gap: space[4] }}>
          <Button
            label={
              tailscaleBusy() === "enabling"
                ? uiText("tailscaleHttpsEnabling")
                : uiText("tailscaleHttpsEnable")
            }
            tone={state().kind === "local-only" ? "primary" : "plain"}
            size={props.phone ? control.touch : control.lg}
            busy={tailscaleBusy() === "enabling"}
            disabled={tailscaleBusy() === "disabling" || checking()}
            onPress={() => void setTailscaleServe(true, retrySamePort())}
          />
          <If when={ts()?.magicDnsName && !tsDiagnostic()}>
            <Label variant="caption" mono tone="muted" lines={1}>
              {tailscaleHttpsUrl(ts()!.magicDnsName!, ts()!.port)}
            </Label>
          </If>
        </View>
      </If>
      <If when={tsDiagnostic()}>
        {(detail) => (
          <View style={{ gap: space[8] }}>
            <Callout tone="warning" title={detail()} />
            <If when={retryPort()}>
              {(port) => (
                <Button
                  label={uiText("tailscaleHttpsRetryPort", { port: port() })}
                  size={buttonSize()}
                  busy={tailscaleBusy() === "enabling"}
                  disabled={tailscaleBusy() === "disabling" || checking()}
                  onPress={() => void setTailscaleServe(true, port())}
                />
              )}
            </If>
            <If
              when={
                host.can("machines.setTailscaleServe") &&
                (ts()?.enabled || ts()?.holderStatus === "ours")
              }
            >
              <Button
                label={
                  tailscaleBusy() === "disabling"
                    ? uiText("tailscaleHttpsDisabling")
                    : uiText("tailscaleHttpsDisable")
                }
                size={buttonSize()}
                busy={tailscaleBusy() === "disabling"}
                disabled={tailscaleBusy() === "enabling" || checking()}
                onPress={() => void setTailscaleServe(false, ts()?.port)}
              />
            </If>
            <If when={ts()?.enabled || ts()?.holderStatus === "ours"}>
              <Label variant="caption" tone="muted">
                {uiText("tailscaleHttpsTokenHint")}
              </Label>
            </If>
          </View>
        )}
      </If>
    </View>
  );

  /** Nothing reachable and no Tailscale: what to install and turn on. No code. */
  const tailscaleSetup = (installed: boolean) => (
    <View style={{ gap: space[12] }}>
      <Label variant="small" weight={weight.strong}>
        {installed
          ? uiText("phoneTailscaleNotRunning")
          : uiText("phoneTailscaleNotInstalled")}
      </Label>
      <Label variant="small" tone="mutedInk">
        {uiText("phoneCantReachThisAddress", {
          address: `${addresses()!.listeningHost}:${addresses()!.port}`,
        })}
      </Label>
      {steps([
        ...(installed ? [] : [uiText("phoneStepInstall")]),
        uiText("phoneStepConnect"),
        uiText("phoneStepDns"),
        uiText("phoneStepCheck"),
      ])}
      <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
        <If when={!installed}>
          <Button
            label={uiText("phoneDownloadTailscale")}
            tone="primary"
            size={buttonSize()}
            onPress={() =>
              void host.action(() => openUrl(tailscaleDownloadUrl))
            }
          />
        </If>
        <Button
          label={uiText("phoneTailscaleDnsSettings")}
          size={buttonSize()}
          onPress={() => void host.action(() => openUrl(tailscaleDnsUrl))}
        />
      </View>
    </View>
  );

  /** Tailscale up, but the host listens on this computer only: turn on Tailscale HTTPS. No code. */
  const localOnly = (address: string) => (
    <View style={{ gap: space[12] }}>
      <Label variant="small" weight={weight.strong}>
        {uiText("phoneCantReachThisAddress", { address })}
      </Label>
      <If when={host.can("machines.setTailscaleServe")}>
        <Label variant="small" tone="mutedInk">
          {uiText("phoneServeExplain")}
        </Label>
        {tailscaleActions()}
      </If>
      <Label variant="caption" tone="muted">
        {uiText("phoneListenHint")}
      </Label>
    </View>
  );

  const customForm = () => (
    <View style={{ gap: space[8] }}>
      <View style={{ ...row, gap: space[8] }}>
        <Field
          compact={!props.phone}
          label={uiText("phoneHostAddress")}
          value={customInput()}
          placeholder={uiText("phoneRoutePlaceholder")}
          invalid={!!customError()}
          style={{ flex: 1, minWidth: 0 }}
          onChange={(value) => {
            customInput.set(value);
            customError.set("");
          }}
          onSubmit={submitCustomUrl}
        />
        <Button
          label={uiText("generateCode")}
          tone="primary"
          size={buttonSize()}
          disabled={!customInput().trim()}
          busy={qrBusy()}
          onPress={submitCustomUrl}
        />
      </View>
      <If when={customError()}>
        <Label variant="caption" tone="red">
          {customError()}
        </Label>
      </If>
    </View>
  );

  /** A reachable route: the code, where the phone has to be for it, and whether it holds the token. */
  const pairingCode = () => (
    <View style={{ gap: space[12] }}>
      <If when={reachableRoutes().length > 0}>
        <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
          <Each of={reachableRoutes()} key={(route) => route.url}>
            {(route) => (
              <Chip
                label={routeChipLabel(route(), reachableRoutes())}
                selected={mode() === "route" && selectedUrl() === route().url}
                onPress={() => {
                  mode.set("route");
                  customError.set("");
                  if (selectedUrl() !== route().url || !qr()) {
                    selectedUrl.set(route().url);
                    void generate(route().url);
                  }
                }}
              />
            )}
          </Each>
          <Chip
            label={uiText("phoneRouteCustom")}
            selected={mode() === "custom"}
            onPress={() => {
              mode.set("custom");
              customError.set("");
            }}
          />
        </View>
      </If>
      <If when={addresses() ? routeNote(selectedKind()) : ""}>
        {(note) => (
          <Callout
            tone={state().kind === "limited" ? "warning" : "neutral"}
            alert={false}
            title={note()}
          />
        )}
      </If>
      <If when={mode() === "custom"}>{customForm()}</If>
      <If when={qr()}>
        <View
          role="button"
          accessibilityLabel={
            copied() ? uiText("connectLinkCopied") : uiText("copyConnectLink")
          }
          tooltip={uiText("copyConnectLink")}
          onPress={() => {
            const link = qr()?.link;
            if (link)
              void host.action(async () => {
                await Clipboard.writeText(link);
                copied.set(true);
              });
          }}
          style={{
            alignSelf: "center",
            backgroundColor: "#ffffff", // design-value: a QR code is read black on white in either theme
            borderWidth: 1,
            borderColor: c().border,
            padding: space[12],
            cursor: "pointer",
          }}
        >
          <Image
            src={qr()!.image}
            style={
              props.phone
                ? { width: qrWidth.phone, height: qrWidth.phone }
                : { width: qrWidth.wide, height: qrWidth.wide }
            }
            fadeDuration={0}
            accessibilityLabel={uiText("etaPairingCode")}
          />
        </View>
        <View
          style={{
            ...row,
            gap: space[8],
            justifyContent: "space-between",
          }}
        >
          <Label
            variant="caption"
            mono
            tone="muted"
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {qr()!.url}
          </Label>
          <CopyButton
            value={() => qr()?.link ?? ""}
            label={uiText("copyConnectLink")}
            copiedLabel={uiText("connectLinkCopied")}
            size={control.sm}
          />
        </View>
        <Label variant="caption" tone="mutedInk">
          {copied()
            ? qr()!.token
              ? uiText("connectLinkCopiedItContainsYour")
              : uiText("connectLinkCopied")
            : uiText("inEtaOnYourPhoneTap")}
        </Label>
        <Label variant="caption" tone={qr()!.token ? "muted" : "red"}>
          {qr()!.token
            ? uiText("phoneTokenIncluded")
            : uiText("phoneTokenMissing")}
        </Label>
        <If when={ts()?.enabled || ts()?.holderStatus === "ours"}>
          <Label variant="caption" tone="muted">
            {uiText("tailscaleHttpsTokenHint")}
          </Label>
        </If>
      </If>
      <If when={!qr() && (qrBusy() || checking())}>
        <Label variant="small" tone="muted">
          {uiText("generatingTheCode")}
        </Label>
      </If>
      <If when={state().kind === "limited"}>{tailscaleActions()}</If>
    </View>
  );

  const content = () => {
    const current = state();
    switch (current.kind) {
      case "loading":
        return (
          <Label variant="small" tone="muted">
            {uiText("generatingTheCode")}
          </Label>
        );
      case "failed":
        return (
          <Callout
            tone="warning"
            title={uiText("phoneAddressesFailed", {
              problem: current.problem,
            })}
          />
        );
      case "tailscale-missing":
        return tailscaleSetup(current.installed);
      case "local-only":
        return localOnly(current.address);
      case "limited":
      case "ready":
        return pairingCode();
    }
  };

  const body = () => (
    <View
      style={
        props.phone
          ? {
              gap: space[12],
              paddingHorizontal: space[16],
              paddingBottom: space[16],
            }
          : { gap: space[12], padding: space[16] }
      }
    >
      <If when={popover()}>
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Label variant="small" weight={weight.strong}>
            {uiText("scanWithYourPhone")}
          </Label>
          <CloseButton size={control.sm} onPress={props.onClose} />
        </View>
      </If>
      {content()}
      <If when={qrError()}>
        <Label variant="small" tone="red">
          {qrError()}
        </Label>
      </If>
      <If when={state().kind !== "loading"}>
        <View
          style={{
            ...row,
            justifyContent: "flex-end",
            borderTopWidth: 1,
            borderColor: c().border,
            paddingTop: space[8],
          }}
        >
          {checkAgain()}
        </View>
      </If>
    </View>
  );

  return (
    <If
      when={popover()}
      else={
        <Modal
          title={uiText("scanWithYourPhone")}
          phone={props.phone}
          sheet={props.phone}
          plainSheetHeader={props.phone}
          overPhoneNavigation={props.phone}
          width={pairingWidth}
          onClose={props.onClose}
        >
          {body()}
        </Modal>
      }
    >
      <Overlay
        anchor={
          wide()
            ? {
                x: (windowSize().width + 770) / 2 + 25,
                y: Math.max(0, (windowSize().height - 578) / 2),
              }
            : props.anchor
        }
        placement={wide() ? "right" : "bottom"}
        align={wide() ? "start" : "end"}
        offset={wide() ? 0 : 8}
        onCancel={props.onClose}
        onPressOutside={props.onClose}
        style={{ width: pairingWidth }}
      >
        <View
          role="dialog"
          accessibilityLabel={uiText("scanWithYourPhone")}
          style={{
            borderWidth: 1,
            borderColor: c().strong,
            backgroundColor: c().canvas,
          }}
        >
          {body()}
        </View>
      </Overlay>
    </If>
  );
}
