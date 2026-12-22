/**
 * Whether Windows Defender Firewall lets other devices reach this host, and asking the user to let
 * them. Windows drops what arrives for a program it has no rule for, so a host with LAN access on
 * is not reachable until there is one.
 *
 * Reading the rules needs no rights. Adding one needs an administrator, which a process asks for
 * with a UAC prompt on the computer's own screen. What runs elevated is Windows' own PowerShell
 * with a fixed script: only the path of this program goes into it, never anything a request said.
 */
import type { LanFirewallState } from "@eta/client-contracts";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import process from "node:process";

/** `NET_FW_PROFILE_TYPE2`: a network of a company domain, a private one, and a public one. */
const DOMAIN = 1;
const PRIVATE = 2;
const PUBLIC = 4;
/** `NET_FW_IP_PROTOCOL`: the app's connection, and the mDNS queries that find the host. */
const PROTOCOLS = [6, 17];
const ANY_PROTOCOL = 256;
const ALLOW = 1;

const CHECK_TIMEOUT_MS = 10_000;
/** Windows gives up on an unanswered UAC prompt after two minutes. */
const ASK_TIMEOUT_MS = 150_000;

/** An enabled inbound rule for this program. */
export interface FirewallRule {
  action: number;
  /** Bits of the profiles it applies to. */
  profiles: number;
  protocol: number;
  /** `*`, or null for a protocol without ports, when it covers every port. */
  ports: string | null;
}

export interface FirewallReading {
  /** Bits of the profiles of the connected networks that have the firewall on. */
  enabled: number;
  /** The Windows session this runs in: 0 is a service's, which has no screen to ask on. */
  session: number;
  rules: FirewallRule[];
}

/** What a reading means for other devices. A rule that blocks wins over one that allows. */
export function firewallState(reading: FirewallReading): LanFirewallState {
  const passes = (profile: number): boolean =>
    PROTOCOLS.every((protocol) => {
      const matching = reading.rules.filter(
        (rule) =>
          (rule.profiles & profile) !== 0 &&
          (rule.protocol === protocol || rule.protocol === ANY_PROTOCOL),
      );
      return (
        matching.every((rule) => rule.action === ALLOW) &&
        matching.some((rule) => rule.ports === null || rule.ports === "*")
      );
    });
  const closed = [DOMAIN, PRIVATE, PUBLIC].filter(
    (profile) => (reading.enabled & profile) !== 0 && !passes(profile),
  );
  if (closed.length === 0) return "open";
  if (closed.every((profile) => profile === PUBLIC))
    // A network the user keeps closed beside one that is open is as they want it.
    return (reading.enabled & (DOMAIN | PRIVATE)) === 0
      ? "public-network"
      : "open";
  return reading.session === 0 ? "no-desktop" : "blocked";
}

/** A PowerShell expression for `text` that no character in it can end. */
const literal = (text: string): string =>
  `([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(text, "utf8").toString("base64")}')))`;

const checkScript = (program: string): string => `
$ErrorActionPreference = 'Stop'
$program = ${literal(program)}
$firewall = New-Object -ComObject HNetCfg.FwPolicy2
$enabled = 0
foreach ($profile in 1, 2, 4) {
  if (($firewall.CurrentProfileTypes -band $profile) -and $firewall.FirewallEnabled($profile)) { $enabled = $enabled -bor $profile }
}
$rules = @($firewall.Rules | Where-Object {
  $_.ApplicationName -and $_.Direction -eq 1 -and $_.Enabled -and
  [Environment]::ExpandEnvironmentVariables($_.ApplicationName) -ieq $program
} | ForEach-Object { @{ action = $_.Action; profiles = $_.Profiles; protocol = $_.Protocol; ports = $_.LocalPorts } })
@{ enabled = $enabled; session = (Get-Process -Id $PID).SessionId; rules = $rules } | ConvertTo-Json -Compress -Depth 4
`;

/**
 * Windows writes rules that block a program when its own firewall prompt is dismissed, and those
 * win, so they go first. The new rule leaves public networks closed. This runs elevated, so the
 * firewall's module comes from the system directory only: PowerShell looks in the user's own
 * modules first, where any program of theirs can put one of the same name.
 */
const allowScript = (program: string): string => `
$ErrorActionPreference = 'Stop'
$env:PSModulePath = [IO.Path]::Combine([Environment]::SystemDirectory, 'WindowsPowerShell\\v1.0\\Modules')
Import-Module ([IO.Path]::Combine($env:PSModulePath, 'NetSecurity\\NetSecurity.psd1'))
$program = ${literal(program)}
Get-NetFirewallApplicationFilter -Program $program -ErrorAction SilentlyContinue |
  Get-NetFirewallRule |
  Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' } |
  Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'Eta host' -Direction Inbound -Action Allow -Program $program -Profile Private, Domain | Out-Null
`;

const encoded = (script: string): string =>
  Buffer.from(script, "utf16le").toString("base64");

const powershell = (): string =>
  `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

/** Start the script elevated and wait for it; Windows shows the UAC prompt. */
const askScript = (script: string): string => `
$ErrorActionPreference = 'Stop'
Start-Process -FilePath ([IO.Path]::Combine([Environment]::SystemDirectory, 'WindowsPowerShell\\v1.0\\powershell.exe')) -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile', '-NonInteractive', '-EncodedCommand', '${encoded(script)}'
`;

type RunScript = (script: string, timeoutMs: number) => Promise<string>;

const runPowershell: RunScript = (script, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn(
      powershell(),
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded(script)],
      { windowsHide: true, timeout: timeoutMs },
    );
    let out = "";
    let problem = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      out += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      problem += text;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(out);
      else
        reject(
          new Error(`PowerShell exited with ${code}: ${problem.slice(0, 400)}`),
        );
    });
  });

export interface WindowsFirewall {
  state: () => Promise<LanFirewallState>;
  /** Ask the user to let this program through; the state after their answer. */
  allow: () => Promise<LanFirewallState>;
}

export function createWindowsFirewall(
  program: string,
  run: RunScript = runPowershell,
): WindowsFirewall {
  const state = async (): Promise<LanFirewallState> =>
    firewallState(
      JSON.parse(
        await run(checkScript(program), CHECK_TIMEOUT_MS),
      ) as FirewallReading,
    );
  let asking: Promise<LanFirewallState> | undefined;
  return {
    state,
    allow: () =>
      // One prompt at a time, however many devices turn the switch.
      (asking ??= run(askScript(allowScript(program)), ASK_TIMEOUT_MS)
        // A refusal fails the start; what the rules say now is the answer either way.
        .catch(() => undefined)
        .then(state)
        .finally(() => {
          asking = undefined;
        })),
  };
}
