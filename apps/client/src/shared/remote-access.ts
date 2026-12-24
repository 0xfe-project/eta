import type {
  MachineInstallView,
  MachineResults,
  MachineRouteKind,
  MachineRouteView,
  MachineView,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
import type { HostAddress } from "../services/host";
import { AUTH_SESSION_PATH } from "@eta/client-contracts";
import { platform, UrlScheme } from "nsh";
import qrCode from "qrcode-generator";
import { uiText } from "../i18n";
import { addressFrom } from "../services/host";

const DEFAULT_TAILSCALE_SERVE_PORT = 443;
const FALLBACK_TAILSCALE_SERVE_PORT = 8443;
const SESSION_SYNC_ATTEMPTS = 3;
const SESSION_SYNC_RETRY_DELAY_MS = 200;

export interface LocalSessionAuthHost {
  address: () => HostAddress | null;
  setToken: (token: string) => void;
}

export interface SyncLocalSessionAuthOptions {
  os?: string;
  origin?: string;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  attempts?: number;
  retryDelayMs?: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveWebOrigin(
  host: Pick<LocalSessionAuthHost, "address">,
  override?: string,
): string | undefined {
  if (override) return override;
  const hostOrigin = host.address()?.origin;
  if (hostOrigin) return hostOrigin;
  const currentUrl = UrlScheme.url();
  if (!currentUrl) return undefined;
  try {
    return new URL(currentUrl).origin;
  } catch {
    return undefined;
  }
}

export async function syncLocalSessionAuth(
  host: LocalSessionAuthHost,
  accessToken: string | undefined,
  options: SyncLocalSessionAuthOptions = {},
): Promise<boolean> {
  if (!accessToken) return false;
  const os = options.os ?? platform.os;
  if (os !== "web") {
    host.setToken(accessToken);
    return true;
  }
  const origin = resolveWebOrigin(host, options.origin);
  if (!origin) return false;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== "function") return false;
  const sleep = options.sleep ?? defaultSleep;
  const maxAttempts = Math.max(1, options.attempts ?? SESSION_SYNC_ATTEMPTS);
  const retryDelayMs = options.retryDelayMs ?? SESSION_SYNC_RETRY_DELAY_MS;
  const url = `${origin}${AUTH_SESSION_PATH}`;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const response = await fetchFn(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (response.ok) return true;
    } catch {
      // Transient network error; retry below.
    }
    if (attempt + 1 < maxAttempts) {
      await sleep(retryDelayMs);
    }
  }
  return false;
}

/**
 * Tailscale Serve setup (`readStatus`, `readServeRootHolder`, `ensureServe`, up to 44s HTTPS
 * verification probe, and potential rollback `disableServe`) can take up to ~78s in the worst case,
 * exceeding Wire's 30s default call timeout.
 */
export const TAILSCALE_SERVE_CALL_TIMEOUT_MS = 90_000;

export function tailscaleHttpsUrl(
  magicDnsName: string,
  port = DEFAULT_TAILSCALE_SERVE_PORT,
): string {
  return port && port !== DEFAULT_TAILSCALE_SERVE_PORT
    ? `https://${magicDnsName}:${port}`
    : `https://${magicDnsName}`;
}

export function setTailscaleServeArgs(
  enabled: boolean,
  port?: number,
): { enabled: boolean; port?: number } {
  if (
    port !== undefined &&
    (enabled || port !== DEFAULT_TAILSCALE_SERVE_PORT)
  ) {
    return { enabled, port };
  }
  return { enabled };
}

function isTailscaleServeStillActive(
  status: TailscaleServeStatusView | undefined,
): boolean {
  return (
    !!status &&
    (status.holderStatus === "ours" ||
      (status.enabled && status.holderStatus !== "none"))
  );
}

export function isLoopbackUrl(raw: string): boolean {
  try {
    const hostname = new URL(raw).hostname.toLowerCase();
    return /^(?:localhost|::1|\[::1\]|0\.0\.0\.0|127(?:\.\d+){3})$/.test(
      hostname,
    );
  } catch {
    return false;
  }
}

export function normalizeCustomHostUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; reason: "invalid" | "loopback" } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: "invalid" };
  try {
    const url = addressFrom(trimmed);
    if (isLoopbackUrl(url)) return { ok: false, reason: "loopback" };
    return { ok: true, url };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

function routeKindLabel(kind: MachineRouteKind): string {
  switch (kind) {
    case "public":
      return uiText("phoneRoutePublic");
    case "tailscale_https":
      return uiText("phoneRouteTailscaleHttps");
    case "tailnet":
      return uiText("phoneRouteTailnet");
    case "lan":
      return uiText("phoneRouteLan");
    case "loopback":
      return "localhost";
    default:
      return String(kind);
  }
}

export function routeChipLabel(
  route: MachineRouteView,
  routes: readonly MachineRouteView[],
): string {
  const base = routeKindLabel(route.kind);
  const sameKind = routes.filter((entry) => entry.kind === route.kind).length;
  if (sameKind <= 1) return base;
  try {
    const host = new URL(route.url).hostname;
    return host ? `${base} · ${host}` : base;
  } catch {
    return base;
  }
}

export function alternateTailscalePort(
  status: TailscaleServeStatusView | undefined,
): number | undefined {
  if (!status || status.diagnostic !== "port-occupied") return undefined;
  const port = status.attemptedPort ?? status.port;
  return port === FALLBACK_TAILSCALE_SERVE_PORT
    ? undefined
    : FALLBACK_TAILSCALE_SERVE_PORT;
}

/** Return non-default Tailscale port to retry when a previous HTTPS probe failed. */
export function retrySameTailscalePort(
  status: TailscaleServeStatusView | undefined,
): number | undefined {
  if (!status || status.diagnostic !== "probe-failed") return undefined;
  const port = status.attemptedPort ?? status.port;
  return port && port !== DEFAULT_TAILSCALE_SERVE_PORT ? port : undefined;
}

export function tailscaleDiagnosticText(
  status: TailscaleServeStatusView | undefined,
): string | undefined {
  if (!status) return undefined;
  switch (status.diagnostic) {
    case "not-installed":
      return uiText("tailscaleDiagNotInstalled");
    case "not-running":
      return uiText("tailscaleDiagNotRunning");
    case "not-logged-in":
      return uiText("tailscaleDiagNotLoggedIn");
    case "magic-dns-missing":
      return uiText("tailscaleDiagMagicDnsMissing");
    case "https-disabled":
      return uiText("tailscaleDiagHttpsDisabled");
    case "permission-denied":
      return uiText("tailscaleDiagPermissionDenied");
    case "port-occupied":
      return uiText("tailscaleDiagPortOccupied", {
        port: status.attemptedPort ?? status.port,
      });
    case "unsupported-target":
      return uiText("tailscaleDiagUnsupportedTarget");
    case "probe-failed": {
      const port =
        (status.attemptedPort ?? status.port) || DEFAULT_TAILSCALE_SERVE_PORT;
      return isTailscaleServeStillActive(status)
        ? uiText("tailscaleDiagProbeFailedActive", { port })
        : uiText("tailscaleDiagProbeFailed", { port });
    }
    case "unknown":
      return status.error || uiText("tailscaleDiagUnknown");
    case undefined:
      return status.error || undefined;
  }
}

export function mergeTailscaleServeResult(
  prev: MachineResults["addresses"] | undefined,
  result: MachineResults["setTailscaleServe"],
): MachineResults["addresses"] {
  const tailnet =
    result.tailscaleServe.activeUrl ??
    result.routes.find(
      (route) => route.kind === "tailscale_https" || route.kind === "tailnet",
    )?.url ??
    null;
  return {
    tailnet,
    routes: result.routes,
    preferredUrl: result.preferredUrl,
    listeningHost: prev?.listeningHost ?? "127.0.0.1",
    port: prev?.port ?? 0,
    tailscaleServe: result.tailscaleServe,
    ...(result.accessToken === undefined
      ? {}
      : { accessToken: result.accessToken }),
  };
}

/** Turning LAN access on can wait for a UAC prompt, which Windows leaves open for two minutes. */
export const LAN_ACCESS_CALL_TIMEOUT_MS = 180_000;

/**
 * What to say about a Windows host's firewall beside its LAN switch, and whether pressing Allow
 * can change it. `asking` while the switch is being turned on, `refused` when that ended with a no.
 */
export function lanFirewallNotice(
  lan: MachineResults["addresses"]["lan"],
  turn: { asking: boolean; refused: boolean },
): { text: string; canAllow: boolean } | undefined {
  const say = (key: Parameters<typeof uiText>[0], canAllow = false) => ({
    text: uiText(key),
    canAllow,
  });
  if (lan?.firewall === "blocked") {
    if (turn.asking) return say("lanFirewallAsking");
    if (lan.enabled) return say("lanFirewallBlocked", true);
    return turn.refused ? say("lanFirewallRefused") : undefined;
  }
  if (!lan?.enabled) return undefined;
  if (lan.firewall === "no-desktop") return say("lanFirewallNoDesktop");
  if (lan.firewall === "public-network") return say("lanFirewallPublicNetwork");
  return undefined;
}

/** The addresses after `machines.setLanAccess`: its LAN state, routes and the token it asks for. */
export function mergeLanAccessResult(
  prev: MachineResults["addresses"],
  result: MachineResults["setLanAccess"],
): MachineResults["addresses"] {
  const { accessToken: _previous, ...rest } = prev;
  return {
    ...rest,
    lan: result.lan,
    routes: result.routes,
    preferredUrl: result.preferredUrl,
    ...(result.accessToken === undefined
      ? {}
      : { accessToken: result.accessToken }),
  };
}

/** The addresses other devices on the network dial this host at. */
export function lanUrls(addresses: MachineResults["addresses"]): string[] {
  return addresses.routes
    .filter((route) => route.kind === "lan")
    .map((route) => route.url);
}

/** Generate a QR code SVG data URI for the given pairing link or token URL. */
export function qrCodeSvgDataUri(text: string): string {
  const image = qrCode(0, "M");
  image.addData(text);
  image.make();
  return `data:image/svg+xml;base64,${btoa(image.createSvgTag(4, 16))}`;
}

/** Localized machine status label respecting `pending` before `offline`/`outdated`/`updating`. */
export function machineStatus(item: MachineView): string {
  if (item.status === "pending") return uiText("machinePending");
  if (item.status === "offline") return uiText("machineOffline");
  if (item.build === "outdated") return uiText("machineNeedsUpdate");
  if (item.build === "updating") return uiText("updating");
  return uiText("machineOnline");
}

/** Friendly OS name for a machine record. */
export function machineSystem(os: string | null): string | null {
  if (os === "darwin") return "macOS";
  if (os === "linux") return "Linux";
  if (os === "win32" || os === "windows") return "Windows";
  return os;
}

/** Whether a daemon service machine is currently online and eligible for remote upgrade. */
export function isMachineUpdatable(item: MachineView): boolean {
  return (
    item.kind === "daemon" &&
    item.install === "service" &&
    item.status === "online" &&
    (item.build === "outdated" || !!item.updateError)
  );
}

/** Mapping from SSH install pipeline step to localized status label key. */
export const MACHINE_INSTALL_STAGES = {
  connect: "machineInstallConnecting",
  send: "machineInstallSending",
  register: "machineInstallRegistering",
  service: "machineInstallService",
  done: "machineInstallConnected",
  failed: "machineInstallFailed",
} as const satisfies Record<
  MachineInstallView["step"],
  Parameters<typeof uiText>[0]
>;
