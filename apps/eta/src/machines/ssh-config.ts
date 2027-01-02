/**
 * Discovery reads data only. Neither ssh -G nor ssh-config's compute() is a passive
 * parser (Match exec, DNS lookups). Leave connections and all other options to ssh.
 */
import type { SshConfigHostView } from "@eta/client-contracts";
import type { Directive } from "ssh-config";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { validHost } from "@eta/ssh";
import SSHConfig from "ssh-config";

type Host = Omit<SshConfigHostView, "machineId" | "machineStatus">;
type Scope = (name: string) => boolean;

export interface SshConfigDiscovery {
  available: boolean;
  reason?: string;
  path: string;
  hosts: Host[];
}

const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_INCLUDES = 64;
const MAX_DEPTH = 5;
const MAX_HOSTS = 500;
const TOO_LARGE = "SSH config is too large to read on this host";

function words(value: Directive["value"]): string[] {
  if (typeof value === "string") return [value];
  // ssh-config splits embedded '=' too. Never offer the suffix of -oOption=value.
  const result: string[] = [];
  for (const { val, separator } of value) {
    if (separator === "=") result[result.length - 1] += `=${val}`;
    else result.push(val);
  }
  return result;
}

async function includeFiles(path: string) {
  const name = basename(path);
  if (!/[*?[]/.test(name)) return [path];
  const dir = dirname(path);
  const glob = new Bun.Glob(name);
  return (await readdir(dir))
    .filter((entry) => glob.match(entry))
    .sort()
    .slice(0, MAX_INCLUDES)
    .map((entry) => join(dir, entry));
}

export async function readSshConfigHosts(
  home: string = homedir(),
): Promise<SshConfigDiscovery> {
  const dir = join(home, ".ssh");
  const path = join(dir, "config");
  const unavailable = (reason: string): SshConfigDiscovery => ({
    available: false,
    reason,
    path,
    hosts: [],
  });
  if (!Bun.which("ssh", { PATH: process.env.PATH ?? "" }))
    return unavailable("SSH is not installed on this host");

  const aliases = new Set<string>();
  const rules: { matches?: Scope; key: string; value: string }[] = [];
  const stack = new Set<string>();
  let bytesLeft = MAX_CONFIG_BYTES;
  let includes = 0;
  let patterns = 0;

  async function collect(lines: SSHConfig, depth: number, scope?: Scope) {
    for (const line of lines) {
      if (line.type !== SSHConfig.DIRECTIVE) continue;
      const key = line.param.toLowerCase();
      // Never enter Match sections. A Host-scoped Include contributes only its
      // top-level defaults, not new unconditional targets.
      if (key === "host" && "config" in line && !scope) {
        const positive: Bun.Glob[] = [];
        const negative: Bun.Glob[] = [];
        for (const pattern of words(line.value)) {
          if (validHost(pattern)) {
            if (aliases.size >= MAX_HOSTS && !aliases.has(pattern)) continue;
            aliases.add(pattern);
          }
          const lower = pattern.toLowerCase();
          if (lower.startsWith("!"))
            negative.push(new Bun.Glob(lower.slice(1)));
          else positive.push(new Bun.Glob(lower));
        }
        await collect(
          line.config,
          depth,
          (name) =>
            positive.some((glob) => glob.match(name)) &&
            !negative.some((glob) => glob.match(name)),
        );
      } else if (key === "include" && depth < MAX_DEPTH) {
        for (const token of words(line.value)) {
          if (++patterns > MAX_INCLUDES || includes >= MAX_INCLUDES) break;
          const file = resolve(
            dir,
            token.replaceAll("%d", home).replace(/^~(?=[/\\])/, home),
          );
          const files = await includeFiles(file).catch(() => []);
          for (const included of files) {
            if (includes >= MAX_INCLUDES) break;
            if (stack.has(included)) continue;
            includes++;
            await visit(included, depth + 1, scope).catch(() => {
              // An unreadable or malformed include must not hide the rest of the config.
            });
          }
        }
      } else if (
        ["hostname", "user", "port"].includes(key) &&
        typeof line.value === "string" &&
        line.value.length <= 255
      ) {
        rules.push({ matches: scope, key, value: line.value });
      }
    }
  }

  async function visit(file: string, depth: number, scope?: Scope) {
    const info = await stat(file);
    if (!info.isFile()) throw new Error("Expected an SSH config file");
    if (info.size > bytesLeft) throw new RangeError(TOO_LARGE);
    const data = await Bun.file(file)
      .slice(0, bytesLeft + 1)
      .bytes();
    bytesLeft -= data.length;
    if (bytesLeft < 0) throw new RangeError(TOO_LARGE);
    stack.add(file);
    try {
      await collect(
        SSHConfig.parse(new TextDecoder().decode(data)),
        depth,
        scope,
      );
    } finally {
      stack.delete(file);
    }
  }

  try {
    await visit(path, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return unavailable("No ~/.ssh/config on this host");
    return unavailable(
      error instanceof RangeError ? TOO_LARGE : "Could not read ~/.ssh/config",
    );
  }

  const hosts = Array.from(aliases, (alias) => {
    const name = alias.toLowerCase();
    const fields: Record<string, string> = {};
    // Preserve file order across includes. The first matching value wins.
    for (const { key, matches, value } of rules) {
      if (fields[key] === undefined && (!matches || matches(name)))
        fields[key] = value;
    }
    const port = /^\d+$/.test(fields.port) ? Number(fields.port) : 0;
    const hostname = fields.hostname?.replace(/%([%h])/g, (_, token) =>
      token === "h" ? alias : "%",
    );
    return {
      alias,
      hostname: hostname && hostname.length <= 255 ? hostname : null,
      user: fields.user ?? null,
      port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : null,
    };
  });
  return { available: true, path, hosts };
}
