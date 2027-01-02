# Settings Machines, MCP & Web Search

Machines/daemons, saved hosts, MCP server configuration & OAuth, and Network Web Search / private-network allowlist.

## Sub-features

- `machines-and-hosts`: `MachinesSection` (primary/daemons, enrollment/install script, rename/`maxActiveRuns`/upgrade/remove, phone pairing QR, Tailscale Serve HTTPS) and `HostsSection` (`eta.hosts.v1`).
- `machines-ssh-config`: `machines.sshHosts` reads `$HOME/.ssh/config` on the host (`apps/eta/src/machines/ssh-config.ts`) and the SSH install form in both skins shows concrete `Host` aliases as selectable deploy targets (single target or batch deploy via `machines.install`). A first start that chose "Run on this computer" gets the same targets in the skippable `SshDeployStep` (`apps/client/src/pages/onboarding/ssh-deploy-step.tsx`, reachable on the web with `?sshDeploy=1`).
- `mcp-servers`: `McpServersSection` for user (`~/.eta/mcp.json`) and project (`.mcp.json`) CRUD via tRPC, connect/reconnect, and OAuth login/logout.
- `web-search-and-network`: `NetworkSection` for `web_search` mode (`off`/`searxng`/`provider` + API key) and private-network allowlist + loopback toggle.

## How to get to it (user POV)

Open Settings and select Machines, Hosts, MCP servers, or Network (or search `machines`, `mcp`, `web_search`, or `tailscale`).

## How to verify

```sh
bun run --cwd apps/eta test test/web.test.ts test/ssh-config.test.ts test/machine-builds.test.ts
bun run --cwd apps/client test test/mcp-servers.test.tsx test/machine-submits.test.tsx test/ssh-onboarding.test.tsx
```

- With a `$HOME/.ssh/config` containing concrete `Host` aliases on the host, open Settings → Machines → Add machine → Install over SSH in both skins; check the aliases appear with their effective `HostName`/`User`/`Port`, selecting one fills Target, and selecting several and pressing "Deploy to N selected" issues one `machines.install` per alias. Verify a missing config shows no host list and manual `user@host` installs still work.
- On a first start after "Run on this computer" (or `?sshDeploy=1` on the web), check the "Deploy over SSH" step lists the same aliases, defaults to keyless login, asks for a password only when the switch is off, issues one `machines.install` per selected alias with the host's own origin as `url`, shows the install's stage, and can be skipped; with no `~/.ssh/config` it says why there are no hosts.

- Add/edit/delete an MCP server, verify exact JSON in `$HOME/.eta/mcp.json` (or `<project>/.mcp.json`), and reload to confirm read-back.
- Open Captain before configuring any MCP server. Save the first server, finish OAuth if required, and load its tools in the same local session without reconnecting. Project entries must stay scoped to that project.
- Switch `web_search` modes and edit private-network allowlist entries; verify `config.json` writes plus invalid-entry error banners.
- Rename a machine or update `maxActiveRuns`, then verify the `machine` row in `eta.sqlite`.
- In Colorful → Machines with Tailscale HTTPS on, check English and Chinese at desktop and narrow widths. The token hint should wrap inside the card through the final sentence about paired devices reconnecting, with space on the right and no overlap with the switch or Access token section.

## Gotchas

- `web_fetch` was removed; only `web_search` (`@searxng-js/searxng` + `@searxng-js/searchkit`) remains, and private-network rules allow `198.18.0.0/15`.
- Host network proxy setup is applied before the model layer is built and again inside the upgrade CLI/worker, so normal model requests and online update downloads follow an enabled manual HTTP/HTTPS system proxy on macOS (`scutil --proxy`) and GNOME Linux (`gsettings`). It exports the settings as `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY`; it does not execute PAC files or support SOCKS-only system proxies. An already exported proxy variable takes precedence over system detection, and changing the system setting does not refresh a running host.
- `mcp.json` writes reject files mixing top-level settings with server entries; `/mcp/oauth/callback` is exempt from the host token gate.
- Enabling Tailscale Serve enables the token gate; report live daemon, Tailscale, or external OAuth flows as skips with blockers when unavailable locally.
- `sshHosts` reads the **host's** `$HOME/.ssh/config` (the same config `ssh` uses for `machines.install`), not the browser's; first-value-wins means an earlier `Host *` overrides a later `Host <alias>` for the same parameter, `Match` blocks are skipped, and only concrete aliases (no globs or `!` patterns, and nothing starting with `-`) are offered. The first-start "Deploy over SSH" step is a client-side overlay on the connected local host (not an `onboardingSteps` entry), triggered only by `Connection.onLocalLaunch` or `?sshDeploy=1`; it is cleared when the user switches hosts and never shows on the "Connect to an existing host" path.
- A gated host serves its page without the token: files of the built web, and `index.html` for a navigation (`Sec-Fetch-Mode: navigate`, or `Accept: text/html`). `/version`, `/ws`, `/trpc` and every data path stay at 401. To check a gated host in a browser, start it with `--token-file` (or `--host 0.0.0.0`), open `/` with no cookie, enter the token on the connect page, and confirm `POST /auth/session` set `eta_session` and the address bar never held the token.
- Settings → Machines shows the host's access token (Minimalist: a row under Tailscale HTTPS; Colorful: an Access token section), masked until Show. Regenerate asks first, then `machines.rotateAccessToken` rewrites the token file: verify the old token and old `eta_session` cookie get 401, `eta-host running --connection` returns the new token, and the page that regenerated stays connected. A host only this computer reaches shows no token.
- LAN access (Settings → Machines, both UI versions) is offered only on a host that listens on this computer alone. On, the host also listens on `0.0.0.0` (8787 first, any free port when taken, kept in the `remote.lan` setting) and the token gate turns on; check `lsof -nP -iTCP -sTCP:LISTEN` shows `*:<port>`, `curl http://<LAN IP>:<port>/up` answers 200 and `/version` 401 without the token, the setting survives a host restart, and off closes the port and the gate. A second device on the network can't be driven from here: say so in the report.
- At 360 points Colorful settings put controls that leave the text no room under it, and a dialog puts its tabs under its title.
- While LAN access is on the host advertises `_eta._tcp` (TXT `hostId`) under its own host name `eta-<hostId>.local`, never the computer's (a duplicate makes macOS rename the computer); check with `dns-sd -B _eta._tcp local` / `dns-sd -L <name> _eta._tcp local`, and that a SIGINT stop shows `Rmv`. The connect page (desktop and phone apps, not the web) lists unsaved nearby hosts under "On this network" through the `nsh-mdns` nshm; picking one fills the address. A host advertises every adapter it has (WSL, VMware), so the app lists it at the address that answers `/.well-known/eta/host` with the advertised `hostId`, and leaves out a host that answers at none (LAN access blocked by a firewall).
- On Windows a compiled host reads whether the firewall lets other devices reach it (`lan.firewall` of `machines.addresses`). Turning LAN access on with no rule for `eta-host.exe` shows a UAC prompt for Windows PowerShell on that computer; yes adds one inbound rule named "Eta host" (this program, private and domain networks) and opens the port, no leaves the switch off. A service has no screen to ask on, and a checkout is never asked for: both only say what is wrong or nothing.
- Automatic mDNS relocation of a saved host sends zero credentials and `redirect: "error"` to `GET /.well-known/eta/host?nonce=<64-hex>` for every matching candidate and relocates only on a valid origin-bound HMAC-SHA256 `proof` (`"eta-host-relocate-v1\n" + hostId + "\n" + origin + "\n" + nonce`); without `?nonce=` (or on forged `Host`, invalid nonce, or ungated hosts) the endpoint returns strictly `{ hostId }`, and tokenless or local saved hosts never auto-relocate. A relocation shows a toast in both UI versions: "<name> changed its address · Now at <host:port>" (the saved name, or the old address when it has none).
