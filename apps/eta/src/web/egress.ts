/**
 * Shared SSRF & proxy helpers for IM channels and routine triggers (`@searxng-js/sex-egress`).
 */
import type { PrivateNetworkConfig } from "@eta/client-contracts";
import type { PrivateNetworkAccess } from "@searxng-js/sex-egress";
import process from "node:process";
import { AppError, classifyAddress } from "@searxng-js/sex-egress";

/**
 * Where fake-IP proxies (Clash, mihomo, Surge, sing-box and the like) answer the names they carry
 * from: the benchmarking ranges `198.18.0.0/15` (RFC 2544) and `2001:2::/48` (RFC 5180).
 */
export const FAKE_IP_NETWORKS: readonly string[] = [
  "198.18.0.0/15",
  "2001:2::/48",
];

/**
 * What a fetch may reach under the config's `web.privateNetwork`: always the fake-IP ranges
 * (`FAKE_IP_NETWORKS`), and the listed entries and loopback when the config opens them.
 */
export function privateNetworkAccessOf(
  config: PrivateNetworkConfig | undefined,
): { access: PrivateNetworkAccess; key: string; open: boolean } {
  const open =
    config !== undefined && (config.loopback || config.allow.length > 0);
  const key = JSON.stringify(
    open ? { allow: config.allow, loopback: config.loopback } : undefined,
  );
  const listed = open
    ? config.allow.filter((entry) => !FAKE_IP_NETWORKS.includes(entry))
    : [];
  return {
    open,
    key,
    access: {
      allow: [...FAKE_IP_NETWORKS, ...listed],
      loopback: open && config.loopback,
    },
  };
}

/**
 * The library's refusal of a private address, phrased for Settings › Network › Private network.
 */
export function blockedHere(error: unknown): unknown {
  if (!AppError.isInstance(error) || error.code !== "PRIVATE_NETWORK_BLOCKED")
    return error;
  const details = (error.details ?? {}) as {
    host?: unknown;
    address?: unknown;
    reason?: unknown;
  };
  const host = typeof details.host === "string" ? details.host : undefined;
  const address =
    typeof details.address === "string" && details.address !== host
      ? ` (${details.address})`
      : "";
  const where = host === undefined ? "This address" : `${host}${address}`;
  const reason =
    details.reason === "private" &&
    typeof details.address === "string" &&
    classifyAddress(details.address) === "loopback"
      ? "loopback"
      : details.reason;
  const message =
    reason === "never"
      ? `${where} is a link-local or cloud metadata address; those are never fetched.`
      : reason === "loopback"
        ? `${where} is on the host itself; to allow local services, turn on "Allow local services (localhost)" in Settings › Network › Private network.`
        : `${where} is in a private network; to allow it, add it in Settings › Network › Private network.`;
  return new AppError("PRIVATE_NETWORK_BLOCKED", message, error.details);
}

/**
 * The proxy for a fetch that starts at `url`: none when `NO_PROXY` names its host.
 */
export function proxyFor(url: string): string | undefined {
  const proxy = proxyFromEnvironment();
  if (proxy === undefined) return undefined;
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return proxy;
  }
  const bypass = (process.env.NO_PROXY ?? process.env.no_proxy ?? "")
    .split(/[\s,]+/)
    .map((entry) =>
      entry
        .trim()
        .toLowerCase()
        .replace(/^\[|\](:\d+)?$/g, "")
        .replace(/^\*?\./, ""),
    )
    .filter((entry) => entry !== "");
  const exempt = bypass.some(
    (entry) =>
      entry === "*" ||
      host === entry ||
      host === entry.replace(/:\d+$/, "") ||
      host.endsWith(`.${entry.replace(/:\d+$/, "")}`),
  );
  return exempt ? undefined : proxy;
}

/** The proxy eta's network settings left in the environment, as one URL. */
function proxyFromEnvironment(): string | undefined {
  for (const key of [
    "HTTPS_PROXY",
    "https_proxy",
    "HTTP_PROXY",
    "http_proxy",
  ]) {
    const value = process.env[key];
    if (value !== undefined && value.trim() !== "") return value.trim();
  }
  return undefined;
}
