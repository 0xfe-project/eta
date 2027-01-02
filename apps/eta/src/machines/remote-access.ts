import type {
  LanAccessView,
  LanFirewallState,
  MachineResults,
  MachineRouteView,
  TailscaleServeDiagnostic,
  TailscaleServeHolderStatus,
  TailscaleServeStatusView,
} from "@eta/client-contracts";
/**
 * Remote access & smart route discovery for the primary host.
 *
 * Keeps the Tailscale HTTPS (`tailscale serve`) preference in SQLite (`setting` table), enforces
 * the security invariant that Tailscale Serve ALWAYS turns on the Token Gate before exposing the
 * loopback port, verifies reachability against `/.well-known/eta/host`, and computes the ordered
 * list of reachable routes (`public` > `tailscale_https` > `tailnet` > `lan` > `loopback`).
 *
 * Shutdown/upgrade intentionally does NOT tear down a persisted Tailscale Serve route so upgrades
 * do not drop remote connections; only an explicit disable removes it.
 */
import type { WireListener } from "@eta/server";
import type { Access } from "../access";
import type { SettingStore } from "../settings/store";
import type { Advertise, Advertisement } from "./advertise";
import type { Tailscale } from "./tailscale";
import type { WindowsFirewall } from "./windows-firewall";
import net from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { WELL_KNOWN_HOST_PATH } from "@eta/client-contracts";
import {
  formatHostForUrl,
  isLoopbackHost,
  isWildcardHost,
  normalizeHostname,
  probeCloudMetadata,
  resolveDirectEndpoints,
} from "./direct-endpoints";
import {
  buildTailscaleHttpsBaseUrl,
  DEFAULT_TAILSCALE_SERVE_PORT,
  probeHttpsEndpoint,
  TAILSCALE_PROBE_ATTEMPTS,
  TAILSCALE_PROBE_RETRY_DELAY_MS,
  TAILSCALE_PROBE_TIMEOUT_MS,
  tailscaleDiagnosticMessage,
  TailscaleError,
} from "./tailscale";

export const TAILSCALE_SERVE_SETTING_KEY = "remote.tailscaleServe";
/**
 * The Serve ports this host has asked Tailscale to publish and has not yet seen removed. Kept apart
 * from the preference: the preference is what the user wants, this is what may still be exposed.
 * Written before `tailscale serve` runs and cleared only once a route is confirmed gone, so a
 * restart, a crash or a failed rollback can never leave a route that forwards to an ungated host.
 */
const TAILSCALE_SERVE_PUBLISHED_KEY = "remote.tailscaleServePublished";

interface TailscaleServePreference {
  enabled: boolean;
  port: number;
}

/**
 * Whether this host also listens on every interface, and on which port. The port stays when it is
 * turned off, so turning it on again gives other devices the same address.
 */
const LAN_ACCESS_SETTING_KEY = "remote.lan";
/**
 * The mDNS host name the LAN listener's address records go under: one of its own, never the
 * computer's (`studio.local`). The system's responder answers for the computer's name, and a second
 * answer for it from this process is a conflict that makes macOS rename the computer.
 */
function lanHostName(hostId: string | undefined): string {
  const id = (hostId ?? "")
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 8)
    .toLowerCase();
  return `eta-${id || "host"}.local`;
}

function canonicalUrlHost(rawHostname: string): string | undefined {
  const clean = normalizeHostname(rawHostname).split("%", 1)[0] ?? "";
  if (clean === "" || clean === "0.0.0.0" || clean === "::") return undefined;
  const hostPart = clean.includes(":") ? `[${clean}]` : clean;
  try {
    return new URL(`http://${hostPart}`).hostname;
  } catch {
    return undefined;
  }
}

function isCanonicalLoopback(canonicalHostname: string): boolean {
  return (
    canonicalHostname === "localhost" ||
    /^127(?:\.\d{1,3}){3}$/.test(canonicalHostname) ||
    canonicalHostname === "[::1]" ||
    /^\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]$/.test(canonicalHostname)
  );
}

/** The port tried first; one already taken gives way to any free port, which is then kept. */
const DEFAULT_LAN_PORT = 8787;

interface LanAccessPreference {
  enabled: boolean;
  port: number | null;
}

function readLanAccessPreference(settings: SettingStore): LanAccessPreference {
  const raw = settings.get(LAN_ACCESS_SETTING_KEY);
  if (typeof raw !== "object" || raw === null)
    return { enabled: false, port: null };
  const record = raw as { enabled?: unknown; port?: unknown };
  const port =
    typeof record.port === "number" &&
    Number.isInteger(record.port) &&
    record.port >= 1 &&
    record.port <= 65_535
      ? record.port
      : null;
  return { enabled: record.enabled === true, port };
}

export type TailscaleProbe = (input: {
  baseUrl: string;
  expectedHostId: string;
  tailnetIpv4?: string;
  path?: string;
  attempts?: number;
  delayMs?: number;
  timeoutMs?: number;
}) => Promise<boolean>;

export function readTailscaleServePreference(
  settings: SettingStore,
): TailscaleServePreference {
  const raw = settings.get(TAILSCALE_SERVE_SETTING_KEY);
  if (typeof raw !== "object" || raw === null) {
    return { enabled: false, port: DEFAULT_TAILSCALE_SERVE_PORT };
  }
  const record = raw as { enabled?: unknown; port?: unknown };
  const port =
    typeof record.port === "number" &&
    Number.isInteger(record.port) &&
    record.port >= 1 &&
    record.port <= 65_535
      ? record.port
      : DEFAULT_TAILSCALE_SERVE_PORT;
  return { enabled: record.enabled === true, port };
}

const isServePort = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= 65_535;

/** The Serve ports that may still forward to this host (see `TAILSCALE_SERVE_PUBLISHED_KEY`). */
function readPublishedServePorts(settings: SettingStore): number[] {
  const raw = settings.get(TAILSCALE_SERVE_PUBLISHED_KEY);
  return Array.isArray(raw) ? [...new Set(raw.filter(isServePort))] : [];
}

/** Whether a start must turn the token gate on before it listens. */
export function tailscaleServeNeedsGate(settings: SettingStore): boolean {
  return (
    readTailscaleServePreference(settings).enabled ||
    readPublishedServePorts(settings).length > 0
  );
}

function normalizeHttpOrigin(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.origin
      : undefined;
  } catch {
    return undefined;
  }
}

function localTargetHostOf(bound: string): string {
  const trimmed = bound.trim();
  if (
    trimmed === "" ||
    trimmed === "0.0.0.0" ||
    trimmed.toLowerCase() === "localhost"
  ) {
    return "127.0.0.1";
  }
  if (trimmed === "::" || trimmed === "::1" || trimmed === "[::1]") {
    return "::1";
  }
  return normalizeHostname(trimmed);
}

function loopbackUrlOf(bound: string, port: number): string {
  const normalized = normalizeHostname(bound);
  const host =
    normalized === "::" || normalized === "::1" ? "[::1]" : "127.0.0.1";
  return `http://${host}:${port}`;
}

function boundFallbackUrlOf(bound: string, port: number): string {
  if (isWildcardHost(bound)) return `http://${hostname()}:${port}`;
  return `http://${formatHostForUrl(normalizeHostname(bound))}:${port}`;
}

function diagnosticFromError(error: unknown): TailscaleServeDiagnostic {
  if (error instanceof TailscaleError) {
    if (error.code === "https-disabled") return "https-disabled";
    if (error.code === "not-installed") return "not-installed";
    if (error.diagnostic !== undefined) {
      switch (error.diagnostic) {
        case "not-logged-in":
        case "not-running":
        case "permission-denied":
        case "unsupported-target":
          return error.diagnostic;
        case "no-existing-handler":
        case "unknown":
          return "unknown";
      }
    }
  }
  return "unknown";
}

function messageForDiagnostic(
  diagnostic: TailscaleServeDiagnostic,
  options: {
    servePort: number;
    localHost: string;
    holderStatus?: TailscaleServeHolderStatus;
    rollbackFailed?: boolean;
  },
): string {
  if (diagnostic === "probe-failed") {
    if (options.holderStatus === "ours") {
      return options.rollbackFailed
        ? `Tailscale Serve is still active on HTTPS port ${options.servePort} (rollback failed), and ${WELL_KNOWN_HOST_PATH} could not be verified. Check Tailscale permissions, then retry or turn Tailscale HTTPS off.`
        : `Tailscale Serve is active on HTTPS port ${options.servePort}, but ${WELL_KNOWN_HOST_PATH} could not be verified. Ensure HTTPS certificates are enabled on your tailnet, then retry or turn Tailscale HTTPS off.`;
    }
    return `Tailscale HTTPS verification failed on port ${options.servePort} (${WELL_KNOWN_HOST_PATH} could not be reached), so Tailscale Serve was rolled back. Ensure HTTPS certificates are enabled on your tailnet and try again.`;
  }
  return tailscaleDiagnosticMessage(diagnostic, options);
}

export interface RemoteAccessOptions {
  settings: SettingStore;
  hostname: string;
  port: () => number;
  hostId: () => string | undefined;
  publicUrl?: string | undefined;
  tunnelUrl?: (() => string | undefined) | undefined;
  tailscale?: Tailscale | undefined;
  access?: Access | undefined;
  initialEnabled?: boolean | undefined;
  initialPort?: number | undefined;
  probe?: TailscaleProbe | undefined;
  onCloudVm?: boolean | undefined;
  /** Open one more listener beside the host's own (`WireServer.listen`); without it there is no LAN switch. */
  listen?:
    | ((options: { hostname: string; port: number }) => WireListener)
    | undefined;
  /** Say on the local network that the LAN listener is here (`_eta._tcp`). */
  advertise?: Advertise | undefined;
  /** The firewall that may keep other devices from the LAN listener (Windows). */
  firewall?: WindowsFirewall | undefined;
  changed: () => void;
  warn: (message: string) => void;
}

export class RemoteAccess {
  readonly #settings: SettingStore;
  readonly #hostname: string;
  readonly #port: () => number;
  readonly #hostId: () => string | undefined;
  readonly #explicitPublicUrl: string | undefined;
  readonly #tunnelUrl: (() => string | undefined) | undefined;
  readonly #tailscale: Tailscale | undefined;
  readonly #access: Access | undefined;
  readonly #probe: TailscaleProbe;
  readonly #changed: () => void;
  readonly #warn: (message: string) => void;
  readonly #listen:
    | ((options: { hostname: string; port: number }) => WireListener)
    | undefined;
  readonly #advertise: Advertise | undefined;
  readonly #firewall: WindowsFirewall | undefined;
  #lan: LanAccessPreference;
  #lanListener: WireListener | undefined;
  #advertisement: Advertisement | undefined;
  #lanError: string | undefined;
  #firewallState: LanFirewallState | undefined;
  /** Counts the turns of the LAN switch, so one that waited for an answer knows of a later one. */
  #lanTurns = 0;

  #enabled: boolean;
  #servePort: number;
  #activeUrl: string | null = null;
  #lastHolderStatus: TailscaleServeHolderStatus | undefined;
  #lastDiagnostic: TailscaleServeDiagnostic | undefined;
  #lastError: string | undefined;
  #cloudVmPromise: Promise<boolean> | undefined;
  #cloudVmFixed: boolean | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #published: Set<number>;
  #closed = false;

  constructor(options: RemoteAccessOptions) {
    this.#settings = options.settings;
    this.#hostname = options.hostname;
    this.#port = options.port;
    this.#hostId = options.hostId;
    this.#explicitPublicUrl = normalizeHttpOrigin(options.publicUrl);
    this.#tunnelUrl = options.tunnelUrl;
    this.#tailscale = options.tailscale;
    this.#access = options.access;
    this.#probe =
      options.probe ?? (async (input) => await probeHttpsEndpoint(input));
    this.#changed = options.changed;
    this.#warn = options.warn;
    this.#cloudVmFixed = options.onCloudVm;
    this.#listen = options.listen;
    this.#advertise = options.advertise;
    this.#firewall = options.firewall;
    this.#lan = readLanAccessPreference(options.settings);

    const pref = readTailscaleServePreference(options.settings);
    this.#enabled = options.initialEnabled ?? pref.enabled;
    this.#servePort = options.initialPort ?? pref.port;
    this.#published = new Set(readPublishedServePorts(options.settings));
  }

  /** Stop publishing: a reconcile still running when the host closes must not expose it after. */
  close(): void {
    this.#closed = true;
    this.#closeLan();
  }

  /** Advertise the LAN listener that just opened, with the host's id in its TXT record. */
  #openedLan(listener: WireListener): void {
    this.#lanListener = listener;
    const hostId = this.#hostId();
    try {
      this.#advertisement = this.#advertise?.({
        // The computer's name as people know it: macOS's ends in `.local`.
        name: hostname().replace(/\.local$/i, ""),
        host: lanHostName(hostId),
        port: listener.port,
        txt: hostId === undefined ? {} : { hostId },
      });
    } catch (error) {
      // Listed or not, the host answers at its address: a failed advertisement is only said.
      this.#warn(
        `[eta] LAN access: could not advertise on the local network: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  #closeLan(): void {
    this.#advertisement?.stop();
    this.#advertisement = undefined;
    this.#lanListener?.stop();
    this.#lanListener = undefined;
  }

  /** There is a switch only for a host that listens on this computer alone. */
  #lanAvailable(): boolean {
    return this.#listen !== undefined && isLoopbackHost(this.#hostname);
  }

  /** Read what the firewall does, or ask it; unknown when that fails, which holds nothing back. */
  async #readFirewall(
    read: (firewall: WindowsFirewall) => Promise<LanFirewallState> = (
      firewall,
    ) => firewall.state(),
  ): Promise<void> {
    if (this.#firewall === undefined || !this.#lanAvailable()) return;
    try {
      this.#firewallState = await read(this.#firewall);
    } catch (error) {
      this.#firewallState = undefined;
      this.#warn(
        `[eta] LAN access: could not read the Windows firewall: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  #lanView(): LanAccessView {
    return {
      available: this.#lanAvailable(),
      enabled: this.#lan.enabled,
      port: this.#lanListener?.port ?? this.#lan.port,
      ...(this.#lanError === undefined ? {} : { error: this.#lanError }),
      ...(this.#firewallState === undefined
        ? {}
        : { firewall: this.#firewallState }),
    };
  }

  /** Listen on every interface at `port`, or at any free port when it is taken and `fallback`. */
  #openLan(port: number, fallback: boolean): WireListener {
    const listen = this.#listen;
    if (listen === undefined) throw new Error("this host cannot open a port");
    try {
      return listen({ hostname: "0.0.0.0", port });
    } catch (error) {
      if (!fallback) throw error;
      return listen({ hostname: "0.0.0.0", port: 0 });
    }
  }

  /** Turn LAN listening back on at start, when it was on; a taken port is reported, not fatal. */
  restoreLanAccess(): void {
    if (!this.#lan.enabled || !this.#lanAvailable()) return;
    this.#access?.setDynamicGate(true);
    try {
      this.#openedLan(this.#openLan(this.#lan.port ?? DEFAULT_LAN_PORT, false));
      this.#lanError = undefined;
    } catch (error) {
      this.#lanError = `Port ${this.#lan.port ?? DEFAULT_LAN_PORT} could not be opened: ${error instanceof Error ? error.message : String(error)}`;
      this.#warn(`[eta] LAN access: ${this.#lanError}`);
    } finally {
      this.#syncGate();
    }
  }

  /** Listen on every interface (with the token gate on), or on this computer alone again. */
  async setLanAccess(input: {
    enabled: boolean;
  }): Promise<MachineResults["setLanAccess"]> {
    if (!this.#lanAvailable())
      throw new Error(
        `this host listens on ${this.#hostname}, set where it was started`,
      );
    this.#lanError = undefined;
    this.#lanTurns += 1;
    const turn = this.#lanTurns;
    if (input.enabled) {
      await this.#readFirewall();
      // Before the port opens: Windows shows a prompt of its own for a program that listens
      // without a rule.
      if (this.#firewallState === "blocked")
        await this.#readFirewall((firewall) => firewall.allow());
      // Turned again while Windows asked: that turn decides, and this one only says how it stands.
      if (turn !== this.#lanTurns) return await this.#lanResult();
      if (
        this.#lanListener === undefined &&
        !this.#closed &&
        this.#firewallState !== "blocked"
      ) {
        this.#access?.setDynamicGate(true);
        try {
          this.#openedLan(
            this.#openLan(this.#lan.port ?? DEFAULT_LAN_PORT, true),
          );
        } catch (error) {
          this.#lanError = `No port could be opened: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    } else {
      this.#closeLan();
    }
    this.#lan = {
      enabled: input.enabled && this.#lanListener !== undefined,
      port: this.#lanListener?.port ?? this.#lan.port,
    };
    this.#settings.set(LAN_ACCESS_SETTING_KEY, this.#lan);
    this.#syncGate();
    this.#changed();
    return await this.#lanResult();
  }

  async #lanResult(): Promise<MachineResults["setLanAccess"]> {
    const status = await this.#tailscale?.status().catch(() => undefined);
    const addr = await this.#buildAddresses(status);
    return {
      lan: this.#lanView(),
      routes: addr.routes,
      preferredUrl: addr.preferredUrl,
      ...this.#activeAccessToken(),
    };
  }

  /**
   * Returns the canonical origin to bind into a relocation HMAC proof only when the request's
   * `Host` matches a configured external origin or one of this machine's own interface addresses,
   * loopback names, or hostnames on an active listening port.
   */
  resolveProofOrigin(
    request: Request,
    interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
  ): string | undefined {
    let reqUrl: URL;
    try {
      reqUrl = new URL(request.url);
    } catch {
      return undefined;
    }

    const rawHost = request.headers.has("host")
      ? request.headers.get("host")!
      : reqUrl.host;
    if (
      rawHost === "" ||
      rawHost !== rawHost.trim() ||
      /[/\\?#@\s]/.test(rawHost)
    ) {
      return undefined;
    }

    const rawForwardedProto = request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      .toLowerCase();
    if (
      rawForwardedProto !== undefined &&
      rawForwardedProto !== "" &&
      rawForwardedProto !== "http" &&
      rawForwardedProto !== "https"
    ) {
      return undefined;
    }
    const reqScheme = reqUrl.protocol.replace(":", "").toLowerCase();
    if (reqScheme !== "http" && reqScheme !== "https") return undefined;
    const askedScheme = rawForwardedProto || reqScheme;

    let askedUrl: URL;
    try {
      askedUrl = new URL(`${askedScheme}://${rawHost}`);
    } catch {
      return undefined;
    }
    if (
      askedUrl.username !== "" ||
      askedUrl.password !== "" ||
      askedUrl.pathname !== "/"
    ) {
      return undefined;
    }

    const externalOrigins = [
      this.#explicitPublicUrl,
      this.#activeUrl ?? undefined,
      this.#activeTunnelUrl(),
    ];
    if (externalOrigins.includes(askedUrl.origin)) {
      return askedUrl.origin;
    }

    if (
      rawForwardedProto !== undefined &&
      rawForwardedProto !== "" &&
      rawForwardedProto !== reqScheme
    ) {
      return undefined;
    }

    let directUrl: URL;
    try {
      directUrl = new URL(`${reqScheme}://${rawHost}`);
    } catch {
      return undefined;
    }
    if (
      directUrl.username !== "" ||
      directUrl.password !== "" ||
      directUrl.pathname !== "/"
    ) {
      return undefined;
    }
    const candidateHost = directUrl.hostname;
    if (candidateHost === "0.0.0.0" || candidateHost === "[::]") {
      return undefined;
    }
    const effectivePort =
      directUrl.port === ""
        ? reqScheme === "https"
          ? 443
          : 80
        : Number(directUrl.port);

    const listeners: { bindHost: string; port: number }[] = [];
    const primaryPort = this.#port();
    if (primaryPort > 0) {
      listeners.push({ bindHost: this.#hostname, port: primaryPort });
    }
    if (this.#lanListener !== undefined && this.#lanListener.port > 0) {
      listeners.push({ bindHost: "0.0.0.0", port: this.#lanListener.port });
    }
    const matchingListeners = listeners.filter(
      (listener) => listener.port === effectivePort,
    );
    if (matchingListeners.length === 0) return undefined;

    const interfaceHosts = new Set<string>();
    for (const entries of Object.values(interfaces)) {
      if (entries === undefined) continue;
      for (const entry of entries) {
        const canonical = canonicalUrlHost(entry.address);
        if (canonical !== undefined) interfaceHosts.add(canonical);
        if (net.isIPv4(entry.address)) {
          const mapped = canonicalUrlHost(`::ffff:${entry.address}`);
          if (mapped !== undefined) interfaceHosts.add(mapped);
        }
      }
    }

    const machineHostnames = new Set<string>();
    const osHost = hostname().trim();
    const osShort = osHost.replace(/\.local$/i, "");
    const hostId = this.#hostId();
    for (const candidate of [
      osHost,
      osShort,
      osShort ? `${osShort}.local` : "",
      ...(hostId === undefined ? [] : [lanHostName(hostId)]),
    ]) {
      const canonical = canonicalUrlHost(candidate);
      if (canonical !== undefined) machineHostnames.add(canonical);
    }

    const accepted = matchingListeners.some((listener) => {
      if (isWildcardHost(listener.bindHost)) {
        return (
          isCanonicalLoopback(candidateHost) ||
          interfaceHosts.has(candidateHost) ||
          machineHostnames.has(candidateHost)
        );
      }
      if (isLoopbackHost(listener.bindHost)) {
        return isCanonicalLoopback(candidateHost);
      }
      const boundCanonical = canonicalUrlHost(listener.bindHost);
      const rawBound =
        normalizeHostname(listener.bindHost).split("%", 1)[0] ?? "";
      const boundIsIp = net.isIP(rawBound) !== 0;
      return (
        candidateHost === boundCanonical ||
        (!boundIsIp &&
          (isCanonicalLoopback(candidateHost) ||
            interfaceHosts.has(candidateHost) ||
            machineHostnames.has(candidateHost)))
      );
    });

    return accepted ? directUrl.origin : undefined;
  }

  /** Settles once every queued Serve change (the startup reconcile included) is done. */
  async idle(): Promise<void> {
    await this.#queue;
  }

  #publish(port: number): void {
    if (this.#published.has(port)) return;
    this.#published.add(port);
    this.#settings.set(TAILSCALE_SERVE_PUBLISHED_KEY, [...this.#published]);
  }

  #unpublish(port: number): void {
    if (!this.#published.delete(port)) return;
    if (this.#published.size === 0)
      this.#settings.delete(TAILSCALE_SERVE_PUBLISHED_KEY);
    else
      this.#settings.set(TAILSCALE_SERVE_PUBLISHED_KEY, [...this.#published]);
  }

  /**
   * The one rule for the dynamic gate: on while Tailscale HTTPS is wanted, any route this host
   * published may still forward to it, or the LAN listener is open. Every path that changes any of
   * these calls this, so no path can turn the gate off while exposure remains.
   */
  #syncGate(): void {
    this.#access?.setDynamicGate(
      this.#enabled ||
        this.#published.size > 0 ||
        this.#lanListener !== undefined,
    );
  }

  /** True only when Tailscale confirms the root of `port` does not forward here; unknown is false. */
  async #confirmedNotOurs(port: number): Promise<boolean> {
    if (this.#tailscale === undefined) return false;
    try {
      const holder = await this.#tailscale.readServeRootHolder(port, {
        host: localTargetHostOf(this.#hostname),
        port: this.#port(),
      });
      return holder !== "ours";
    } catch {
      return false;
    }
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(work, work);
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Verified Tailscale HTTPS origin, or null when inactive. */
  get activeUrl(): string | null {
    return this.#activeUrl;
  }

  /** Reconcile persisted or CLI-requested Tailscale Serve once the HTTP server is listening. */
  async reconcileStartup(options: { persist?: boolean } = {}): Promise<void> {
    await this.#enqueue(async () => {
      // Fail-closed: the gate stays on while Serve is wanted or a route may still be published.
      this.#syncGate();
      // Forget the published ports Tailscale confirms no longer forward here (removed by hand,
      // taken over by another server). A port that still does keeps the gate on until a disable
      // removes it; a start never removes a route on its own.
      for (const port of [...this.#published]) {
        if (await this.#confirmedNotOurs(port)) this.#unpublish(port);
      }
      this.#syncGate();
      if (!this.#enabled) return;
      const result = await this.#applyTailscaleServe({
        enabled: true,
        port: this.#servePort,
        persist: options.persist ?? true,
        keepIntentOnFailure: true,
      });
      if (!result.ok) {
        this.#warn(
          `[eta] Tailscale HTTPS could not be started on port ${this.#servePort}: ${result.tailscaleServe.error ?? result.tailscaleServe.diagnostic ?? "unknown error"}`,
        );
      }
    });
  }

  /** Discover all routes, current Tailscale HTTPS status, and the access token when gated. */
  async addresses(): Promise<MachineResults["addresses"]> {
    // Let unexpected `tailscale.status()` rejections propagate (e.g. broken mock in TUI tests).
    const [status] = await Promise.all([
      this.#tailscale?.status(),
      this.#readFirewall(),
    ]);
    return {
      ...(await this.#buildAddresses(status)),
      ...this.#activeAccessToken(),
    };
  }

  /** Replace the access token (see `Access.rotateToken`). */
  rotateAccessToken(): MachineResults["rotateAccessToken"] {
    if (this.#access === undefined)
      throw new Error("this host has no token gate");
    return { accessToken: this.#access.rotateToken() };
  }

  /** Best default URL for phone pairing when no explicit URL was passed. */
  async defaultPhoneUrl(): Promise<string> {
    const info = await this.addresses();
    return (
      info.preferredUrl ?? boundFallbackUrlOf(this.#hostname, this.#port())
    );
  }

  #activeTunnelUrl(): string | undefined {
    return normalizeHttpOrigin(this.#tunnelUrl?.());
  }

  /** The LAN address of the LAN listener, when it is open and this computer has a LAN address. */
  #lanDaemonUrl(): string | undefined {
    const port = this.#lanListener?.port;
    if (port === undefined) return undefined;
    return resolveDirectEndpoints({ host: "0.0.0.0", port }).find(
      (endpoint) => endpoint.kind === "lan",
    )?.url;
  }

  /**
   * Best default URL for daemon enrollment / SSH install when no explicit URL was passed.
   *
   * On non-loopback binds this preserves direct tailnet / bound HTTP addressing so Tailscale
   * `whois` own-node identification keeps working (Tailscale Serve proxies from 127.0.0.1).
   * On loopback binds, falls back to `--public-url`, active Tailscale Serve, or active managed
   * tunnel so remote daemons get a reachable address instead of `127.0.0.1`.
   */
  async defaultDaemonUrl(): Promise<string> {
    const port = this.#port();
    const bound = this.#hostname;
    if (isLoopbackHost(bound)) {
      return (
        this.#explicitPublicUrl ??
        this.#activeUrl ??
        this.#activeTunnelUrl() ??
        this.#lanDaemonUrl() ??
        boundFallbackUrlOf(bound, port)
      );
    }
    const status = await this.#tailscale?.status();
    if (
      status !== undefined &&
      (isWildcardHost(bound) ||
        status.self.addresses.includes(normalizeHostname(bound)))
    ) {
      const name = status.self.dnsName || status.self.addresses[0];
      if (name !== undefined && name !== "") {
        return `http://${formatHostForUrl(name)}:${port}`;
      }
    }
    return boundFallbackUrlOf(bound, port);
  }

  #activeAccessToken(): { accessToken: string } | Record<string, never> {
    if (this.#access?.gated && this.#access.token !== undefined) {
      return { accessToken: this.#access.token };
    }
    return {};
  }

  /** Enable or disable Tailscale HTTPS (`tailscale serve`) and persist the choice. */
  async setTailscaleServe(input: {
    enabled: boolean;
    port?: number;
    persist?: boolean;
    keepIntentOnFailure?: boolean;
  }): Promise<MachineResults["setTailscaleServe"]> {
    return await this.#enqueue(() => this.#applyTailscaleServe(input));
  }

  async #applyTailscaleServe(input: {
    enabled: boolean;
    port?: number;
    persist?: boolean;
    keepIntentOnFailure?: boolean;
  }): Promise<MachineResults["setTailscaleServe"]> {
    const servePort =
      input.port ?? this.#servePort ?? DEFAULT_TAILSCALE_SERVE_PORT;
    if (!Number.isInteger(servePort) || servePort < 1 || servePort > 65_535) {
      throw new Error(
        "machines.setTailscaleServe: port must be an integer between 1 and 65535",
      );
    }

    if (!input.enabled) {
      return await this.#disable(servePort);
    }
    return await this.#enable(servePort, {
      persist: input.persist ?? true,
      keepIntentOnFailure: input.keepIntentOnFailure === true,
    });
  }

  async #enable(
    servePort: number,
    options: { persist: boolean; keepIntentOnFailure: boolean },
  ): Promise<MachineResults["setTailscaleServe"]> {
    const localHost = localTargetHostOf(this.#hostname);
    const localPort = this.#port();
    const prevEnabled = this.#enabled;
    const prevActiveUrl = this.#activeUrl;
    const prevPort = this.#servePort;

    const fail = async (
      diagnostic: TailscaleServeDiagnostic,
      details: {
        installed: boolean;
        running: boolean;
        magicDnsName: string | null;
        httpsCapable: boolean | null;
        holderStatus?: TailscaleServeHolderStatus;
        rollbackFailed?: boolean;
        error?: string;
      },
    ): Promise<MachineResults["setTailscaleServe"]> => {
      const error =
        details.error ??
        messageForDiagnostic(diagnostic, {
          servePort,
          localHost,
          ...(details.holderStatus === undefined
            ? {}
            : { holderStatus: details.holderStatus }),
          ...(details.rollbackFailed === undefined
            ? {}
            : { rollbackFailed: details.rollbackFailed }),
        });
      if (options.keepIntentOnFailure) {
        this.#lastDiagnostic = diagnostic;
        this.#lastError = error;
        this.#lastHolderStatus = details.holderStatus;
      } else if (
        diagnostic === "probe-failed" &&
        details.holderStatus === "ours"
      ) {
        this.#lastDiagnostic = diagnostic;
        this.#lastError = error;
        this.#lastHolderStatus = "ours";
        if (!prevEnabled && this.#activeUrl === null) {
          this.#servePort = servePort;
        }
      }
      const status = details.running
        ? await this.#tailscale?.status().catch(() => undefined)
        : undefined;
      const addr = await this.#buildAddresses(status);
      const tailscaleServe: TailscaleServeStatusView = {
        installed: details.installed,
        running: details.running,
        magicDnsName: details.magicDnsName,
        httpsCapable: details.httpsCapable,
        enabled: this.#enabled,
        activeUrl: this.#activeUrl,
        port: this.#servePort,
        ...(servePort === this.#servePort ? {} : { attemptedPort: servePort }),
        ...(details.holderStatus === undefined
          ? {}
          : { holderStatus: details.holderStatus }),
        diagnostic,
        error,
      };
      return {
        ok: false,
        tailscaleServe,
        routes: addr.routes,
        preferredUrl: addr.preferredUrl,
        ...this.#activeAccessToken(),
      };
    };

    if (this.#tailscale === undefined || !this.#tailscale.installed) {
      return await fail("not-installed", {
        installed: false,
        running: false,
        magicDnsName: null,
        httpsCapable: null,
      });
    }

    let parsed;
    try {
      parsed = await this.#tailscale.readStatus();
    } catch (error) {
      const diagnostic = diagnosticFromError(error);
      return await fail(diagnostic, {
        installed: true,
        running: false,
        magicDnsName: null,
        httpsCapable: null,
      });
    }

    if (parsed.running !== true) {
      return await fail("not-running", {
        installed: true,
        running: false,
        magicDnsName: parsed.magicDnsName,
        httpsCapable: parsed.httpsServeEnabled,
      });
    }

    if (parsed.magicDnsName === null || parsed.magicDnsName === "") {
      return await fail("magic-dns-missing", {
        installed: true,
        running: true,
        magicDnsName: null,
        httpsCapable: parsed.httpsServeEnabled,
      });
    }

    if (parsed.httpsServeEnabled === false) {
      return await fail("https-disabled", {
        installed: true,
        running: true,
        magicDnsName: parsed.magicDnsName,
        httpsCapable: false,
      });
    }

    let holder: TailscaleServeHolderStatus;
    try {
      holder = await this.#tailscale.readServeRootHolder(servePort, {
        host: localHost,
        port: localPort,
      });
    } catch (error) {
      const diagnostic = diagnosticFromError(error);
      return await fail(diagnostic, {
        installed: true,
        running: true,
        magicDnsName: parsed.magicDnsName,
        httpsCapable: parsed.httpsServeEnabled,
      });
    }

    if (holder === "other") {
      return await fail("port-occupied", {
        installed: true,
        running: true,
        magicDnsName: parsed.magicDnsName,
        httpsCapable: parsed.httpsServeEnabled,
        holderStatus: "other",
      });
    }

    const baseUrl = buildTailscaleHttpsBaseUrl({
      magicDnsName: parsed.magicDnsName,
      servePort,
    });

    if (this.#closed) throw new Error("the host is closing");
    // Security invariant: record the port and turn on the Token Gate & allow the Tailscale origin
    // BEFORE publishing the loopback port via `tailscale serve`.
    const wasPublished = this.#published.has(servePort);
    this.#publish(servePort);
    this.#syncGate();
    this.#access?.setExtraAllowedOrigins(
      prevActiveUrl !== null && prevActiveUrl !== baseUrl
        ? [prevActiveUrl, baseUrl]
        : [baseUrl],
    );

    try {
      await this.#tailscale.ensureServe({
        localPort,
        servePort,
        localHost,
      });
    } catch (error) {
      // The command may have failed after Tailscale took the config (a timeout, a partial write):
      // the port is forgotten only when Tailscale confirms nothing on it forwards here.
      if (!wasPublished && (await this.#confirmedNotOurs(servePort)))
        this.#unpublish(servePort);
      this.#syncGate();
      this.#access?.setExtraAllowedOrigins(
        prevActiveUrl === null ? [] : [prevActiveUrl],
      );
      const diagnostic = diagnosticFromError(error);
      return await fail(diagnostic, {
        installed: true,
        running: true,
        magicDnsName: parsed.magicDnsName,
        httpsCapable:
          diagnostic === "https-disabled" ? false : parsed.httpsServeEnabled,
        holderStatus: holder,
      });
    }

    const hostId = this.#hostId();
    const tailnetIpv4 = parsed.tailnetIpv4Addresses[0];
    const verified =
      hostId !== undefined &&
      (await this.#probe({
        baseUrl,
        expectedHostId: hostId,
        ...(tailnetIpv4 === undefined ? {} : { tailnetIpv4 }),
        path: WELL_KNOWN_HOST_PATH,
        attempts: TAILSCALE_PROBE_ATTEMPTS,
        delayMs: TAILSCALE_PROBE_RETRY_DELAY_MS,
        timeoutMs: TAILSCALE_PROBE_TIMEOUT_MS,
      }));

    if (!verified) {
      let rolledBack = false;
      const rollbackAttempted = holder !== "ours";
      if (rollbackAttempted) {
        try {
          await this.#tailscale.disableServe({ servePort, mount: "/" });
          rolledBack = true;
        } catch (error) {
          rolledBack =
            error instanceof TailscaleError &&
            error.diagnostic === "no-existing-handler";
        }
      }
      // Fail-closed: the port stays published (and the gate on, across restarts too) unless the
      // route is confirmed gone.
      if (rolledBack) this.#unpublish(servePort);
      this.#syncGate();
      this.#access?.setExtraAllowedOrigins(
        prevActiveUrl === null ? [] : [prevActiveUrl],
      );
      if (rolledBack && prevActiveUrl !== null && prevPort === servePort) {
        this.#activeUrl = null;
        this.#changed();
      }
      const postFailureHolderStatus: TailscaleServeHolderStatus = rolledBack
        ? "none"
        : "ours";
      const rollbackFailed = rollbackAttempted && !rolledBack;
      return await fail("probe-failed", {
        installed: true,
        running: true,
        magicDnsName: parsed.magicDnsName,
        httpsCapable: parsed.httpsServeEnabled,
        holderStatus: postFailureHolderStatus,
        rollbackFailed,
      });
    }

    // Switching from another port we verified owning: remove the old route. When that fails it
    // stays published, so a later disable retries it and the gate stays on until it is gone.
    if (prevActiveUrl !== null && prevPort !== servePort) {
      try {
        await this.#tailscale.disableServe({ servePort: prevPort, mount: "/" });
        this.#unpublish(prevPort);
      } catch (error) {
        if (
          error instanceof TailscaleError &&
          error.diagnostic === "no-existing-handler"
        )
          this.#unpublish(prevPort);
        else
          this.#warn(
            `[eta] Tailscale Serve on the previous HTTPS port ${prevPort} could not be removed; it is retried on turn-off.`,
          );
      }
    }

    this.#enabled = true;
    this.#servePort = servePort;
    this.#activeUrl = baseUrl;
    this.#lastHolderStatus = "ours";
    this.#lastDiagnostic = undefined;
    this.#lastError = undefined;
    this.#access?.setExtraAllowedOrigins([baseUrl]);
    if (options.persist) {
      this.#settings.set(TAILSCALE_SERVE_SETTING_KEY, {
        enabled: true,
        port: servePort,
      });
    }
    this.#changed();

    const status = await this.#tailscale.status().catch(() => undefined);
    const addr = await this.#buildAddresses(status);
    return {
      ok: true,
      tailscaleServe: addr.tailscaleServe,
      routes: addr.routes,
      preferredUrl: addr.preferredUrl,
      ...this.#activeAccessToken(),
    };
  }

  async #disable(
    servePort: number,
  ): Promise<MachineResults["setTailscaleServe"]> {
    const localHost = localTargetHostOf(this.#hostname);
    let finalHolderStatus: TailscaleServeHolderStatus = "none";

    const failDisable = async (
      error: unknown,
    ): Promise<MachineResults["setTailscaleServe"]> => {
      // Fail-closed: keep the token gate on if ownership cannot be verified or disableServe failed.
      const diagnostic = diagnosticFromError(error);
      const message = messageForDiagnostic(diagnostic, {
        servePort,
        localHost,
      });
      this.#lastDiagnostic = diagnostic;
      this.#lastError = message;
      const status = await this.#tailscale?.status().catch(() => undefined);
      const addr = await this.#buildAddresses(status);
      return {
        ok: false,
        tailscaleServe: {
          ...addr.tailscaleServe,
          port: this.#servePort,
          ...(servePort === this.#servePort
            ? {}
            : { attemptedPort: servePort }),
          diagnostic,
          error: message,
        },
        routes: addr.routes,
        preferredUrl: addr.preferredUrl,
        ...this.#activeAccessToken(),
      };
    };

    // Every port that may forward here, not only the one asked: the active one, the one asked, and
    // any route an earlier failure left published. The gate goes off only once none remains.
    const ports = new Set([servePort, this.#servePort, ...this.#published]);
    if (this.#tailscale?.installed) {
      for (const port of ports) {
        let holder: TailscaleServeHolderStatus;
        try {
          holder = await this.#tailscale.readServeRootHolder(port, {
            host: localHost,
            port: this.#port(),
          });
        } catch (error) {
          return await failDisable(error);
        }
        if (port === servePort && holder === "other")
          finalHolderStatus = "other";
        if (holder === "ours") {
          try {
            await this.#tailscale.disableServe({ servePort: port, mount: "/" });
          } catch (error) {
            const isMissing =
              error instanceof TailscaleError &&
              error.diagnostic === "no-existing-handler";
            if (!isMissing) return await failDisable(error);
          }
        }
        this.#unpublish(port);
      }
    } else if (this.#published.size > 0) {
      // Without the command nothing can be checked or removed: stay gated.
      return await failDisable(
        new TailscaleError(
          "not-installed",
          tailscaleDiagnosticMessage("not-installed"),
        ),
      );
    }

    this.#enabled = false;
    this.#activeUrl = null;
    this.#lastHolderStatus = finalHolderStatus;
    this.#lastDiagnostic = undefined;
    this.#lastError = undefined;
    this.#settings.delete(TAILSCALE_SERVE_SETTING_KEY);
    this.#access?.setExtraAllowedOrigins([]);
    this.#syncGate();
    this.#changed();

    const status = await this.#tailscale?.status().catch(() => undefined);
    const addr = await this.#buildAddresses(status);
    return {
      ok: true,
      tailscaleServe: addr.tailscaleServe,
      routes: addr.routes,
      preferredUrl: addr.preferredUrl,
      ...this.#activeAccessToken(),
    };
  }

  async #isCloudVm(): Promise<boolean> {
    if (this.#cloudVmFixed !== undefined) return this.#cloudVmFixed;
    if (isLoopbackHost(this.#hostname)) return false;
    this.#cloudVmPromise ??= probeCloudMetadata().catch(() => false);
    return await this.#cloudVmPromise;
  }

  async #buildAddresses(
    status: Awaited<ReturnType<Tailscale["status"]>>,
  ): Promise<MachineResults["addresses"]> {
    const port = this.#port();
    const bound = this.#hostname;
    const routes: MachineRouteView[] = [];
    const seen = new Set<string>();
    const addRoute = (route: MachineRouteView): void => {
      if (seen.has(route.url)) return;
      seen.add(route.url);
      routes.push(route);
    };

    // 1. Explicit --public-url
    if (this.#explicitPublicUrl !== undefined) {
      const publicHost = new URL(this.#explicitPublicUrl).hostname;
      addRoute({
        kind: "public",
        url: this.#explicitPublicUrl,
        label: "Public URL",
        reachable: !isLoopbackHost(publicHost),
      });
    }

    // 2. Verified Tailscale HTTPS (Tailscale Serve)
    if (this.#activeUrl !== null) {
      addRoute({
        kind: "tailscale_https",
        url: this.#activeUrl,
        label: "Tailscale HTTPS",
        reachable: true,
      });
    }

    // 2b. Active managed tunnel (e.g. Cloudflare Quick Tunnel; skipped if already added as --public-url)
    const tunnel = this.#activeTunnelUrl();
    if (tunnel !== undefined) {
      const tunnelHost = new URL(tunnel).hostname;
      addRoute({
        kind: "public",
        url: tunnel,
        label: "Cloudflare Tunnel",
        reachable: !isLoopbackHost(tunnelHost),
      });
    }

    // 3. Direct tailnet HTTP (MagicDNS preferred when listening on tailnet or wildcard)
    let hasTailnetRoute = false;
    if (
      status !== undefined &&
      (isWildcardHost(bound) || status.self.addresses.includes(bound))
    ) {
      const name = status.self.dnsName || status.self.addresses[0];
      if (name !== undefined && name !== "") {
        addRoute({
          kind: "tailnet",
          url: `http://${formatHostForUrl(name)}:${port}`,
          label: "Tailscale",
          reachable: true,
        });
        hasTailnetRoute = true;
      }
    }

    // 3b & 4. Direct interface discovery (tailnet fallback + LAN), on the host's own address or,
    // for a host on this computer alone, on the LAN listener when it is open.
    const lanPort = this.#lanListener?.port;
    const directEndpoints = !isLoopbackHost(bound)
      ? resolveDirectEndpoints({
          host: bound,
          port,
          onCloudVm: await this.#isCloudVm(),
        })
      : lanPort === undefined
        ? []
        : resolveDirectEndpoints({ host: "0.0.0.0", port: lanPort });

    for (const endpoint of directEndpoints) {
      if (endpoint.kind === "tailnet") {
        if (!hasTailnetRoute) {
          addRoute({
            kind: "tailnet",
            url: endpoint.url,
            label: "Tailscale",
            reachable: true,
          });
          hasTailnetRoute = true;
        }
      }
    }
    for (const endpoint of directEndpoints) {
      if (endpoint.kind === "lan") {
        addRoute({
          kind: "lan",
          url: endpoint.url,
          label: "LAN",
          reachable: true,
        });
      }
    }

    // 5. Loopback fallback (always listed last, marked unreachable for remote devices)
    addRoute({
      kind: "loopback",
      url: loopbackUrlOf(bound, port),
      label: "Localhost",
      reachable: false,
    });

    const preferredUrl = routes.find((route) => route.reachable)?.url ?? null;
    const tailnet =
      routes.find((route) => route.kind === "tailscale_https")?.url ??
      routes.find((route) => route.kind === "tailnet")?.url ??
      null;

    const installed = this.#tailscale?.installed === true;
    const running = status !== undefined;
    const magicDnsName =
      status !== undefined && status.self.dnsName !== ""
        ? status.self.dnsName
        : null;
    const httpsCapable = status !== undefined ? status.httpsServeEnabled : null;

    let diagnostic: TailscaleServeDiagnostic | undefined = this.#lastDiagnostic;
    let error: string | undefined = this.#lastError;
    if (diagnostic === undefined && this.#activeUrl === null) {
      if (!installed) {
        diagnostic = "not-installed";
        error = tailscaleDiagnosticMessage("not-installed");
      } else if (!running) {
        diagnostic = "not-running";
        error = tailscaleDiagnosticMessage("not-running");
      } else if (magicDnsName === null) {
        diagnostic = "magic-dns-missing";
        error = tailscaleDiagnosticMessage("magic-dns-missing");
      } else if (httpsCapable === false) {
        diagnostic = "https-disabled";
        error = tailscaleDiagnosticMessage("https-disabled");
      }
    }

    const tailscaleServe: TailscaleServeStatusView = {
      installed,
      running,
      magicDnsName,
      httpsCapable,
      enabled: this.#enabled,
      activeUrl: this.#activeUrl,
      port: this.#servePort,
      ...(this.#lastHolderStatus === undefined
        ? {}
        : { holderStatus: this.#lastHolderStatus }),
      ...(diagnostic === undefined ? {} : { diagnostic }),
      ...(error === undefined ? {} : { error }),
    };

    return {
      tailnet,
      ...(tunnel === undefined ? {} : { tunnel }),
      routes,
      preferredUrl,
      listeningHost: bound,
      port,
      tailscaleServe,
      lan: this.#lanView(),
    };
  }
}
