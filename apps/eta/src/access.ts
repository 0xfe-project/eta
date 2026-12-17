import type { Buffer } from "node:buffer";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
/**
 * Who may reach the host. Two independent checks, both run by the transport's `authorize`
 * before any route and before the WebSocket upgrade — the pipe runs commands and reads files as
 * this user, so it is the one thing that must never be reachable by accident.
 *
 * **Origin.** A browser attaches the page's origin to a WebSocket handshake and a page cannot
 * forge it, so a handshake from a page that is not ours is a random website trying to drive the
 * host through the user's browser. A handshake with no `Origin` is not a browser (a script, a
 * daemon) and passes this check. A page is ours when its origin is the origin it asked, or one
 * the host was told about (`--allow-origin`: in development the page is served by the client's dev server on
 * another port). "The origin it asked" is only trusted when the host is not guessable by a
 * rebound DNS name: an attacker's domain pointed at 127.0.0.1 would otherwise be "its own
 * origin", so on a loopback host without the token gate the name asked for has to be loopback too.
 *
 * **Token gate.** On when a token file is given or the host listens beyond loopback, because
 * then anything that can route to the port can use it. Everything but `/up` needs the token:
 * as `Authorization: Bearer …` (a script), as `X-Eta-Token` (the phone app, whose runtime refuses
 * credential headers on a WebSocket handshake), or as a cookie (a browser), which `/?token=…`
 * trades the token for once. The cookie holds a hash of the token, never the token, and is
 * `SameSite=Lax` so a cross-site POST or subresource does not carry it. This is the dev gateway of
 * the upstream repository (scripts/dev/gateway.ts) moved into the host.
 */
import {
  AUTH_SESSION_PATH,
  DAEMON_DOWNLOAD_PATH,
  ENROLL_PATH,
  INSTALL_DOWNLOAD_PATH,
  INSTALL_SCRIPT_PATH,
  LINK_PATH,
  TRPC_PATH,
  WELL_KNOWN_HOST_PATH,
} from "@eta/client-contracts";
import { renderAccessPage } from "./access-page";
import { CHANNEL_WEBHOOK_PREFIX } from "./channels/service";

import { MCP_CALLBACK_PATH } from "./mcp/path";

const COOKIE = "eta_session";
/**
 * The same cookie over https, under a name of its own. A `Secure` cookie is not sent to the plain
 * http address of the same name, and a browser lets that address neither read nor replace it, so
 * one name would lock out a host reached both ways: the token would be accepted and the next page
 * refused. An older host's `Secure` cookie has the plain name, which is why that still opens https.
 */
const SECURE_COOKIE = "__Secure-eta_session";
/** Thirty days: a browser that was let in once should not be asked again on Monday. */
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60;
const MIN_TOKEN_LENGTH = 16;

export interface AccessOptions {
  /** The interface the host listens on: a non-loopback one turns the token gate on. */
  hostname: string;
  dataDir: string;
  /** The token file. Giving one turns the gate on; it is created (0600) when missing. */
  tokenFile?: string | undefined;
  /** Force the token gate on even on loopback (e.g. when exposed through a managed tunnel). */
  requireToken?: boolean | undefined;
  /** Other origins that may open the socket (the dev page's, `--public-url`, or active tunnel). */
  allowOrigins?: readonly string[] | undefined;
  /** Force the token gate on even on loopback (e.g. when Tailscale Serve proxies to this host). */
  forceGate?: boolean | undefined;
  /** Called whenever the dynamic gate turns on or off at runtime. */
  onGateChange?:
    | ((state: {
        tokenFile: string | undefined;
        token: string | undefined;
      }) => void)
    | undefined;
}

export interface Access {
  /** The transport's `authorize`: a `Response` refuses, `undefined` lets the request in. */
  authorize: (request: Request) => Response | undefined;
  /**
   * Allow an additional origin dynamically (e.g. a Quick Tunnel origin discovered after bind).
   * Returns a callback that revokes only this grant.
   */
  allowOrigin: (origin: string) => () => void;
  /** The token file in use, or `undefined` when the gate is off. */
  readonly tokenFile: string | undefined;
  /** The token itself, or `undefined` when the gate is off: for the phone's connect link. */
  readonly token: string | undefined;
  /** Whether the token gate is currently active. */
  readonly gated: boolean;
  /**
   * Turn the dynamic token gate on or off (for runtime remote exposure such as Tailscale Serve).
   * Turning it off only clears the dynamic gate; a host gated by `requireToken`, `--token-file`,
   * or a non-loopback listen address stays gated. Returns the active token when gated.
   */
  setDynamicGate: (enabled: boolean) => string | undefined;
  /** Replace dynamic extra allowed WebSocket origins (such as the active Tailscale HTTPS origin). */
  setExtraAllowedOrigins: (origins: readonly string[]) => void;
}

/** Whether an interface or `Host` name can only be reached from this machine. */
export function isLoopback(hostname: string): boolean {
  const name = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    name === "localhost" ||
    name === "::1" ||
    name === "::ffff:127.0.0.1" ||
    /^127(?:\.\d{1,3}){3}$/.test(name)
  );
}

/** Read the token, creating the file the first time (it is a secret: 0600, in a 0700 directory). */
function loadToken(path: string): string {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${randomBytes(24).toString("base64url")}\n`, {
      mode: 0o600,
    });
  }
  chmodSync(path, 0o600);
  const token = readFileSync(path, "utf8").trim();
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`${path}: the token is shorter than ${MIN_TOKEN_LENGTH}`);
  }
  return token;
}

const digest = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

/** Compare the hashes, not the strings: the comparison time then says nothing about the token. */
function matches(candidate: string | null | undefined, expected: Buffer) {
  return (
    candidate !== null &&
    candidate !== undefined &&
    timingSafeEqual(digest(candidate), expected)
  );
}

function cookieOf(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

/** The `Host` a request asked for, as `hostname:port`, and the scheme the browser used for it. */
function askedFor(request: Request): { host: string; origin: string } {
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  // A TLS-terminating proxy in front says which scheme the browser saw; a script that lies
  // here only changes which origin it compares itself to.
  const scheme =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    url.protocol.replace(":", "");
  return { host, origin: `${scheme}://${host}` };
}

/**
 * The pages that carry their own capability: an artifact's preview (a signed address, because a
 * sandboxed iframe sends no cookie) and its public share (a secret token, for people who are not
 * the user), the return of an MCP server's OAuth sign-in (the browser comes back from the
 * provider, a site that holds no cookie of ours; the route completes only a sign-in this host is
 * waiting for, found by its unguessable `state`), inbound webhook deliveries (`POST /hooks/<token>`,
 * authenticated by their own secret URL token and optional header/HMAC signature), and channel
 * adapter webhooks (`/webhooks/channels/<channelId>`, authenticated by each platform's own
 * signature verification).
 * They are exempt from the token gate for that reason and no other: everything else, the app's
 * own `/artifacts/` downloads included, stays behind it.
 */
function carriesOwnCapability(request: Request, pathname: string): boolean {
  if (
    pathname.startsWith("/hooks/") ||
    pathname.startsWith(CHANNEL_WEBHOOK_PREFIX)
  )
    return true;
  return (
    (request.method === "GET" || request.method === "HEAD") &&
    (pathname.startsWith("/preview/") ||
      pathname.startsWith("/share/") ||
      pathname === MCP_CALLBACK_PATH)
  );
}

/**
 * The routes a machine uses, not a browser: enrolling, the link, fetching the daemon build to
 * replace itself with, and the install script a new machine runs (with the build it fetches). A
 * machine has no cookie and sends no origin, so neither check below can say anything about it.
 * Each route authenticates what it carries (an install code, a device credential), and the host
 * answers for that, not this file.
 */
function isMachineRoute(pathname: string): boolean {
  return (
    pathname === ENROLL_PATH ||
    pathname === LINK_PATH ||
    pathname === INSTALL_SCRIPT_PATH ||
    pathname.startsWith(`${DAEMON_DOWNLOAD_PATH}/`) ||
    pathname.startsWith(`${INSTALL_DOWNLOAD_PATH}/`)
  );
}

function isWellKnownHost(request: Request, pathname: string): boolean {
  return (
    pathname === WELL_KNOWN_HOST_PATH &&
    (request.method === "GET" || request.method === "HEAD")
  );
}

function sessionCookieHeader(request: Request, cookieValue: string): string {
  const secure = askedFor(request).origin.startsWith("https:");
  return `${secure ? SECURE_COOKIE : COOKIE}=${cookieValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}${secure ? "; Secure" : ""}`;
}

function bearerToken(request: Request): string | undefined {
  const auth = request.headers.get("authorization");
  if (auth === null) return undefined;
  const match = /^Bearer[ \t]+(\S.*)$/i.exec(auth);
  return match?.[1];
}

const GATE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'";

const refuse = (status: number, message: string): Response =>
  new Response(message, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });

function hasPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isBrowserNavigation(
  request: Request,
  pathname: string,
  isTrpcPath: boolean,
): boolean {
  if (request.method !== "GET") return false;
  const accept = request.headers.get("accept");
  if (accept === null || !accept.toLowerCase().includes("text/html")) {
    return false;
  }
  if (
    pathname === "/ws" ||
    isTrpcPath ||
    hasPathPrefix(pathname, "/_eta") ||
    hasPathPrefix(pathname, "/attachments") ||
    hasPathPrefix(pathname, "/artifacts")
  ) {
    return false;
  }
  return true;
}

function refuseHtmlGate(request: Request, invalidToken: boolean): Response {
  return new Response(
    renderAccessPage({
      acceptLanguage: request.headers.get("accept-language"),
      invalidToken,
    }),
    {
      status: 401,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": GATE_CSP,
      },
    },
  );
}

function normalizeOrigin(raw: string): string | undefined {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.origin
      : undefined;
  } catch {
    return undefined;
  }
}

export function createAccess(options: AccessOptions): Access {
  const allowed = new Map<string, number>();
  const grantOrigin = (origin: string): (() => void) => {
    allowed.set(origin, (allowed.get(origin) ?? 0) + 1);
    let revoked = false;
    return () => {
      if (revoked) return;
      revoked = true;
      const remaining = (allowed.get(origin) ?? 0) - 1;
      if (remaining <= 0) allowed.delete(origin);
      else allowed.set(origin, remaining);
    };
  };
  for (const origin of options.allowOrigins ?? []) {
    grantOrigin(normalizeOrigin(origin) ?? origin);
  }
  const extraAllowed = new Set<string>();
  const baseGated =
    options.requireToken === true ||
    options.tokenFile !== undefined ||
    !isLoopback(options.hostname);
  let dynamicGate = options.forceGate === true;
  let currentTokenFile: string | undefined;
  let currentToken: string | undefined;
  let gate: { token: Buffer; cookie: string; cookieDigest: Buffer } | undefined;

  function syncGate(notify: boolean): void {
    const shouldGate = baseGated || dynamicGate;
    if (shouldGate) {
      if (gate === undefined) {
        const file = options.tokenFile ?? join(options.dataDir, "access-token");
        const token = loadToken(file);
        // What the cookie holds: derived from the token, so a leaked cookie is not the token.
        const cookie = createHash("sha256")
          .update(`eta-cookie:${token}`)
          .digest("base64url");
        currentTokenFile = file;
        currentToken = token;
        gate = { token: digest(token), cookie, cookieDigest: digest(cookie) };
        if (notify)
          options.onGateChange?.({
            tokenFile: currentTokenFile,
            token: currentToken,
          });
      }
      return;
    }
    if (gate !== undefined) {
      currentTokenFile = undefined;
      currentToken = undefined;
      gate = undefined;
      if (notify)
        options.onGateChange?.({ tokenFile: undefined, token: undefined });
    }
  }

  syncGate(false);

  function originAllowed(request: Request): boolean {
    const origin = request.headers.get("origin");
    if (origin === null) return true;
    if (allowed.has(origin) || extraAllowed.has(origin)) return true;
    const asked = askedFor(request);
    if (origin !== asked.origin) return false;
    // The origin it asked for. Behind the token gate that is enough (a rebound name has no
    // cookie); without it the name has to be one only this machine can resolve.
    if (gate !== undefined) return true;
    try {
      return isLoopback(new URL(`http://${asked.host}`).hostname);
    } catch {
      // A Host header that is no host at all.
      return false;
    }
  }

  return {
    get tokenFile() {
      return currentTokenFile;
    },
    get token() {
      return currentToken;
    },
    get gated() {
      return gate !== undefined;
    },
    allowOrigin(origin) {
      const normalized = normalizeOrigin(origin);
      if (normalized === undefined) return () => undefined;
      return grantOrigin(normalized);
    },
    setDynamicGate(enabled: boolean) {
      dynamicGate = enabled;
      syncGate(true);
      return currentToken;
    },
    setExtraAllowedOrigins(origins: readonly string[]) {
      extraAllowed.clear();
      for (const raw of origins) {
        const origin = normalizeOrigin(raw);
        if (origin !== undefined) extraAllowed.add(origin);
      }
    },
    authorize(request) {
      const url = new URL(request.url);
      if (
        url.pathname === "/up" ||
        isWellKnownHost(request, url.pathname) ||
        isMachineRoute(url.pathname)
      )
        return undefined;

      if (request.method === "POST" && url.pathname === AUTH_SESSION_PATH) {
        if (request.headers.get("origin") !== null && !originAllowed(request)) {
          return refuse(403, "origin not allowed");
        }
        if (gate === undefined) {
          return new Response(null, {
            status: 204,
            headers: { "cache-control": "no-store" },
          });
        }
        if (
          !matches(bearerToken(request), gate.token) &&
          !matches(request.headers.get("x-eta-token"), gate.token)
        ) {
          return refuse(401, "unauthorized");
        }
        return new Response(null, {
          status: 204,
          headers: {
            "set-cookie": sessionCookieHeader(request, gate.cookie),
            "cache-control": "no-store",
          },
        });
      }

      const isTrpcPath =
        url.pathname === TRPC_PATH || url.pathname.startsWith(`${TRPC_PATH}/`);
      if ((url.pathname === "/ws" || isTrpcPath) && !originAllowed(request)) {
        return refuse(403, "origin not allowed");
      }
      if (gate === undefined) return undefined;
      if (carriesOwnCapability(request, url.pathname)) return undefined;

      // `/?token=…`: trade the token for the cookie and leave a URL without it behind. A socket
      // cannot follow a redirect, so this is for pages; a socket brings the cookie, a bearer or
      // `X-Eta-Token`.
      const offered = url.searchParams.get("token");
      if (offered !== null && url.pathname !== "/ws" && !isTrpcPath) {
        if (!matches(offered, gate.token)) {
          return isBrowserNavigation(request, url.pathname, isTrpcPath)
            ? refuseHtmlGate(request, true)
            : refuse(401, "unauthorized");
        }
        url.searchParams.delete("token");
        return new Response(null, {
          status: 303,
          headers: {
            // One leading slash: `//host` would be a redirect to another site.
            location: `/${url.pathname.replace(/^\/+/, "")}${url.search}`,
            "set-cookie": sessionCookieHeader(request, gate.cookie),
            "cache-control": "no-store",
          },
        });
      }

      const bearer = request.headers
        .get("authorization")
        ?.replace(/^Bearer\s+/i, "");
      if (
        matches(bearer, gate.token) ||
        matches(request.headers.get("x-eta-token"), gate.token) ||
        matches(cookieOf(request, COOKIE), gate.cookieDigest) ||
        matches(cookieOf(request, SECURE_COOKIE), gate.cookieDigest)
      ) {
        return undefined;
      }
      if (isBrowserNavigation(request, url.pathname, isTrpcPath)) {
        return refuseHtmlGate(request, false);
      }
      return refuse(
        401,
        "unauthorized: open /?token=<token> once, or send Authorization: Bearer <token>",
      );
    },
  };
}
