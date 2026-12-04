import { resolve } from "node:path";
import process from "node:process";

// Resolve profile paths before an isolated worker changes its working directory.
export function qoderProfileEnv(source, cwd = process.cwd()) {
  const env = {};
  for (const key of ["QODER_CLI_HOME", "QODER_CONFIG_DIR"]) {
    if (source[key]) env[key] = resolve(cwd, source[key]);
  }
  return env;
}

// Only these network settings may cross the isolated generation-worker boundary.
// SDK-integrated qodercli also expects its HTTPS egress proxy as an explicit SDK option.
export function qoderNetworkEnv(source, override) {
  const http = override ?? (source.HTTP_PROXY || source.http_proxy);
  const https = override ?? (source.HTTPS_PROXY || source.https_proxy);
  const bypass = source.NO_PROXY || source.no_proxy;
  const env = {};
  for (const [key, value] of [
    ["HTTP_PROXY", http],
    ["HTTPS_PROXY", https],
  ]) {
    if (!value) continue;
    let url;
    try {
      url = new URL(value);
    } catch {
      /* Never include the proxy string in an error. */
    }
    if (
      !url ||
      !["http:", "https:", "socks:", "socks5:"].includes(url.protocol) ||
      !url.hostname ||
      url.search ||
      url.hash ||
      (url.pathname && url.pathname !== "/")
    ) {
      throw new Error(
        "Invalid Qoder proxy: expected an HTTP(S) or SOCKS proxy URL.",
      );
    }
    env[key] = env[key.toLowerCase()] = value;
  }
  if (http || https || bypass) {
    env.NO_PROXY = env.no_proxy = [
      ...new Set([
        ...(bypass || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        "localhost",
        "127.0.0.1",
        "::1",
      ]),
    ].join(",");
  }
  return env;
}

export function qoderProxy(env) {
  return env.HTTPS_PROXY || env.HTTP_PROXY || undefined;
}
