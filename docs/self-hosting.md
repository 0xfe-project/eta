# Self-hosting

Everything about running the host once it is installed: flags, the token, reverse proxies, more
machines, upgrades. Installing it is in the [README](../README.md#install).

## Running the host

`eta-host install-service [flags]` registers the file it is run from as a service, with the flags you
give it, and starts it: a systemd user unit (`io.eta.host`) on Linux, a launchd agent on macOS, both
started at login and restarted on failure. It records the `PATH` you ran it from, so agents find git,
gh, Claude Code and Codex. Running it again changes the flags and restarts. On a headless Linux box,
`loginctl enable-linger` keeps user services up without a login. `eta-host uninstall-service` removes the
service; the data stays in `~/.eta`.

On Windows, `eta-host.exe install-service [flags]` in an Administrator terminal makes it a real Windows
service, started at boot. It asks for your Windows password once, because the service runs as you (so
agents can read your Claude, Codex and gh logins), and hands it to Windows without storing it.

`--host tailscale` listens on the tailnet address only, which is what other machines join over. Without
`--host` the host stays on `127.0.0.1`.

The data directory is always `$HOME/.eta`; there is no switch. To move it, move `HOME` (in systemd,
`Environment=HOME=/var/lib/eta`).

## Upgrading

Settings → Update, or from a terminal:

```sh
~/.local/share/eta/host/eta-host upgrade            # the latest full release; --check only says
~/.local/share/eta/host/eta-host upgrade 0.2.0-rc.1 # a pre-release has to be named
```

It checks the download, waits for working agents (`--force` does not), backs up the database to
`~/.eta/backups`, restarts the service, and goes back on its own if the new build does not hold. A
process of its own does this, so it outlives the terminal and the host.

Releases come from the repository the build was released from, so a fork's builds follow the fork.
`--repo <owner>/<name>` or Settings names another one, a private one included, with `gh`'s login,
`GH_TOKEN`, or a token saved in Settings. That choice decides whose code the host runs; see
[Release](release.md).

## Flags

Host flags (`apps/eta/src/main.ts`):

| flag                  | meaning                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--port <n>`          | port, default `8787` (`0` picks any free port)                                                                                                                                                                                                                                 |
| `--host <addr>`       | interface to bind, default `127.0.0.1`; `tailscale` is this computer's tailnet address. **Binding anything other than loopback turns the token gate on**                                                                                                                       |
| `--web-dir <dir>`     | built web (with `index.html`). A compiled host defaults to the page inside it; otherwise without it the host serves the pipe only, no pages                                                                                                                                    |
| `--token-file <path>` | turn the token gate on with an explicit token file (created if missing, mode 0600). Binding a non-loopback address without this uses `<data directory>/access-token`                                                                                                           |
| `--allow-origin <o>`  | extra page origin allowed to open the WebSocket, repeatable. Set it when you sit behind a reverse proxy that rewrites `Host`                                                                                                                                                   |
| `--no-llm`            | don't load the LLM gateway (no subscription accounts, no Gemini keys)                                                                                                                                                                                                          |
| `--searxng-url <url>` | the SearXNG `web_search` asks (`ETA_SEARXNG_URL` counts too). Without it the host runs the prebuilt SearXNG as a child process on first search, on linux-x64 (glibc 2.35+), darwin-arm64 and win32-x64; elsewhere agents get `web_fetch` only (see [Web](architecture/web.md)) |
| `--no-web`            | don't give agents `web_fetch` and `web_search`                                                                                                                                                                                                                                 |

First visit to a gated host: open `http://host:8787/?token=<token>` once in the browser, then the
cookie takes over; scripts use `Authorization: Bearer <token>`. `/up` is the health check and needs no
token. Details in [Access control](architecture/access.md).

## Backup models for quota failures

Set `ETA_AGENT_BACKUP_MODELS` on the primary host to a JSON object keyed by **agent ID**, not display name. For example, replace the IDs and model names below with your own:

```sh
export ETA_AGENT_BACKUP_MODELS='{"agent-id":["acp.agy:model-b"],"another-agent-id":["provider:model-id"]}'
```

Restart the host. With no entry, Eta does not pick another model. After an account quota failure, a chat reply or task can retry on the same agent in the listed order, once per distinct model per turn. Native models must be available from a configured provider; ACP models must be offered by that agent's own runtime. Listing a provider authorizes sending it the session context. Eta does not replay a turn that ran tools or took steering input. A switch changes the session's model, not the agent's default or other sessions.

## Behind a reverse proxy

Set `ETA_ALLOW_ORIGIN=https://your.domain`, and give the host `--allow-origin https://your.domain` when
the proxy rewrites `Host`. The proxy has to upgrade WebSocket for `/ws` and `/machines/connect`. `/up`
is the health check and needs no token.

Run it under systemd with `HOME=/var/lib/eta` and everything — database, sessions, artifacts, memory —
lives in that one directory.

## Private bot messages

In Settings → Chat channels, choose a platform, enter the public account ID and credentials, allow specific sender IDs and choose Captain or a group. Send a direct text message or type `/help` to the bot. On clients that intercept slash commands, send the command as literal text. Replies need a fresh incoming message after reconnection. Leave all secret fields blank when editing to keep the saved set. Replace all of them together to rotate credentials.

- **DingTalk**. Publish an internal application bot to the intended members. Enable [Stream](https://open.dingtalk.com/document/development/stream) for robot messages and grant permission to send one-to-one robot messages. Enter `AppKey:CorpId`, the app secret and each member's senderStaffId in that organization.
- **Matrix**. Use a dedicated user with a client access token and a Matrix ID such as `@bot:example.org`. The domain must serve the [client API](https://spec.matrix.org/latest/client-server-api/) directly on HTTPS port 443. Join an invite-only room with one other user and mark it as direct in the bot account's m.direct data. Allow the peer's full Matrix ID. The first sync skips history. The host persists the sync position. Encrypted rooms are unsupported. The host checks room state again before sending and refuses plaintext in an encrypted room.
- **LINE**. Enable the [Messaging API](https://developers.line.biz/en/docs/messaging-api/receiving-messages/) and webhooks. Supply the bot user ID from bot info, the channel secret and channel access token. Allow U-prefixed user IDs. The bot sends push messages, so the recipient must be eligible and the account must have quota.
- **WhatsApp Business**. Use Meta's [Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint) with whatsapp_business_management and whatsapp_business_messaging. Enter WABA ID and Phone Number ID joined by a colon, the app secret, a verify token of your choice and the system user token. Keep secrets free of spaces and colons. Subscribe the app to the WABA and the messages field. Allow numeric WhatsApp IDs. Free-form replies expire 24 hours after the inbound message. This reader does not send templates.
- **Microsoft Teams**. Use a public-cloud single-tenant bot with the Teams channel and personal scope. Install it for the intended users. Enter the lowercase app and tenant GUIDs joined by a colon, the client secret and sender IDs beginning with 29:. Use an [HTTPS messaging endpoint](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/agent-connectivity). Socket mode is in public preview for newly created bots and agents.

### Teams files in personal chats

Enable `supportsFiles` on the bot. The client secret authenticates chat. For [Teams file requests](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4), configure a federated identity credential on the same bot registration. Match its issuer and subject to your workload and use the audience `api://AzureADTokenExchange`. Set `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` on the host to the bot's app and tenant IDs. Set `AZURE_FEDERATED_TOKEN_FILE` to the path of the rotating workload assertion. Only the matching bot uses this identity. Each upload requires the recipient's consent.

Starting January 15, 2027, add `File.ReadWriteSelected.User` as an Application permission under `authorization.permissions.resourceSpecific`. Teams rejects this permission before that date. Publish the updated manifest before March 1, 2027. Until then, if Eta cannot obtain a file token, it can use a SharePoint URL with a temporary signature. After the cutoff, file transfers require the file token. Chat remains available without file credentials.

### HTTPS callbacks

Only LINE, WhatsApp Business and Teams need this listener. It is off unless you set `ETA_CHANNEL_CALLBACK_PORT` to a separate port from 1024 to 65535 for the host process. Restart the host, then enable the channel. The listener binds only to 127.0.0.1 while a callback channel is active. A connected status means local registration succeeded. Verify delivery at the provider separately.

Use a dedicated HTTPS virtual host with a valid certificate. Replace the example IDs with the public IDs shown in Settings, keep only the exact locations in use and register each full HTTPS URL with its provider. Preserve the original body, query string and authorization and signature headers. Keep verification tokens and request bodies out of logs. Never forward requests to the Eta management port.

```nginx
server {
    listen 443 ssl;
    server_name im.example.org;
    ssl_certificate /etc/nginx/im/fullchain.pem;
    ssl_certificate_key /etc/nginx/im/key.pem;
    client_max_body_size 1m;
    access_log off;

    location = /im/line/Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa {
        limit_except POST { deny all; }
        proxy_pass http://127.0.0.1:19634;
    }
    location = /im/whatsapp/12345:67890 {
        limit_except GET POST { deny all; }
        proxy_pass http://127.0.0.1:19634;
    }
    location = /im/teams/11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222 {
        limit_except POST { deny all; }
        proxy_pass http://127.0.0.1:19634;
    }
    location / { return 404; }
}
```

## More machines: the daemon

The daemon is a single file (`eta-daemon`) that runs sessions on another machine; it holds no web, no
database and no model configuration — model calls and product tools all go back to the main node.
Settings → Machines hands out the command to install it. A released host does not carry the daemon:
the new machine downloads `eta-daemon-<platform>.gz` from the same release the host came from (the
repository under Settings → Update source) and checks its hash, so that machine needs to reach the
release itself, and the repository has to be readable without a login. A host installed from a
checkout (`bun run host:install`) serves the daemons it was built with.

1. In the main node: Settings → Machines, add a machine, and get a command (the install code is valid
   for 24 hours and works once).
2. On that machine run `eta-daemon setup <main node address> <install code>`. It generates a key
   locally and shows the fingerprint, then waits for approval.
3. Check the fingerprint matches in Settings, then approve.
4. `eta-daemon run` starts it; `eta-daemon install-service` registers a systemd user service (Linux) or
   a launchd agent (macOS).

The daemon only dials out to the main node, which therefore has to be reachable from it (a reverse
proxy has to upgrade `/machines/connect`). Its data directory is `~/.eta/daemon`, the same root as the
host, decided by `$HOME` — no switch. How it works: [Machines and daemon](architecture/machines.md).

## Memory

Memory is a SQLite file in the data directory, next to the sessions and the artifacts, and it is
queried per conversation. There is no separate service to run and nothing to configure: it comes with
the install, it travels with `$HOME/.eta`, and a row you delete stays deleted.

## Access

Origin checks on the pipe, a token gate that comes up automatically on a non-loopback bind, and
capability routing so a daemon sees only what it needs. The full story is in
[Access control](architecture/access.md).

## Unsigned builds

The host and the desktop installers are not signed yet. On macOS, clear the download flag before the
first run: `xattr -d com.apple.quarantine eta-host-darwin-arm64` for the host, and
`xattr -dr com.apple.quarantine /Applications/eta.app` for the desktop app. On Windows, when SmartScreen
says "Windows protected your PC", choose "More info", then "Run anyway". Details and checksums:
[Release](release.md#download-and-run).
