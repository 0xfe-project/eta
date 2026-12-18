---
name: eta-web-preview
description: Build and serve a local Eta Client web live preview connected to a remote or local Host through a same-origin reverse proxy, with optional Cloudflare Tunnel exposure for phone or remote review.
---

# Eta Web Live Preview

Serve a freshly built local Eta Client (`apps/client/dist/Eta`) through the same-origin reverse proxy in [`scripts/preview-proxy.ts`](scripts/preview-proxy.ts) so a browser or `agent-browser` talks to a remote or isolated Eta Host with zero CORS, cookie, WebSocket `Origin`, or SPA refresh issues.

## Core Workflow: Local Preview + Same-Origin Reverse Proxy

Run all commands from the repository root.

### 1. Activate the pinned `nsh` and build the web bundle

```bash
# Activate the version pinned in .nsh_version (if missing: nshvm install "$(cat .nsh_version)")
eval "$(nshvm env)" && nshvm use

# On Linux, Cargo's wasm32-unknown-unknown build needs llvm-ar (often version-suffixed)
AR_BIN="$(command -v llvm-ar || { ls /usr/bin/llvm-ar-[0-9]* /usr/lib/llvm-*/bin/llvm-ar 2>/dev/null || true; } | sort -V | tail -n1)"
AR_wasm32_unknown_unknown="$AR_BIN" bun run --cwd apps/client package:web
```

- Output is written to `apps/client/dist/Eta/index.html` and `apps/client/dist/Eta/assets/`.
- On macOS, if `llvm-ar` is not on `PATH`, pass `AR_wasm32_unknown_unknown=/opt/homebrew/opt/llvm@20/bin/llvm-ar`.

### 2. Start the same-origin reverse proxy

```bash
bun .agents/skills/eta-web-preview/scripts/preview-proxy.ts \
  --upstream https://your-host.example \
  --port 18790
```

- Open `http://127.0.0.1:18790/` in your browser (or `http://127.0.0.1:18790/?token=<ACCESS_TOKEN>` once when the upstream Host enforces token auth).
- To iterate on client edits without restarting the proxy, re-run `package:web` and hard-refresh the browser (`Cache-Control: no-store` is enforced on all local assets and SPA HTML).

### Proxy CLI Options

| Flag                | Default                | Description                                                 |
| ------------------- | ---------------------- | ----------------------------------------------------------- |
| `--upstream <url>`  | `ETA_PREVIEW_UPSTREAM` | Target Eta Host origin (`http://` or `https://`). Required. |
| `--root <dir>`      | `apps/client/dist/Eta` | Built web output directory containing `index.html`.         |
| `--port <number>`   | `18790`                | Local listen port (`0` binds an ephemeral port).            |
| `--host <hostname>` | `127.0.0.1`            | Local bind interface.                                       |
| `-h`, `--help`      | —                      | Print usage and exit.                                       |

### Request Routing Summary

| Request                                                                 | Handled by         | Notes                                                                     |
| ----------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------- |
| `Upgrade: websocket` (e.g. `/ws`)                                       | Upstream proxy     | Bridges frames bidirectionally; rewrites `Origin` to `--upstream`.        |
| Non-`GET`/`HEAD` (`POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`)          | Upstream proxy     | Covers `POST /auth/session`, `POST /trpc/*`, `POST /hooks/*`.             |
| `GET` / `HEAD` with `?token=...`                                        | Upstream proxy     | Uses `redirect: "manual"`, strips `Domain`, adapts `Set-Cookie`.          |
| `/ws`, `/up`, `/.well-known/*`, `/_eta/*`, `/trpc*`                     | Upstream proxy     | Always proxied to `--upstream` regardless of local files.                 |
| Existing static files under `--root` (e.g. `/assets/*`)                 | Local `--root`     | Served with `Cache-Control: no-store`; missing `/assets/*` returns `404`. |
| `/` and all SPA routes in `apps/client/src/shared/routes.ts`            | Local `index.html` | Served with `Cache-Control: no-store` so browser refresh never 404s.      |
| Other non-SPA paths (`/attachments/*`, `/artifacts/*`, `/version`, ...) | Upstream proxy     | Transparently forwarded to `--upstream`.                                  |

## Optional: Expose for Phone or Remote Review (Cloudflare Tunnel)

Only use this step when someone outside localhost (such as a physical phone or remote reviewer) needs temporary HTTPS access to your local preview proxy.

```bash
cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:18790
```

- `cloudflared` prints an ephemeral `https://<slug>.trycloudflare.com` URL.
- Open `https://<slug>.trycloudflare.com/?token=<ACCESS_TOKEN>` once when the upstream Host uses token auth. Because `cloudflared` sets `X-Forwarded-Proto: https`, `preview-proxy.ts` preserves `__Secure-eta_session` and `; Secure` cookies for the HTTPS tunnel origin.
- Treat the tunnel URL and token as live credentials: stop both `cloudflared` and `preview-proxy.ts` by PID as soon as review finishes.

## Optional: Live Design Tuning with DialKit (`iframe` + `postMessage`)

When tuning color palettes, light/dark modes, typography, or spacing interactively over a live session without rebuilding on every slider tweak, layer a temporary **DialKit** (`dialkit`) shell over the same-origin preview instead of modifying `preview-proxy.ts` core logic:

1. **Attach a preview-only `postMessage` hook in the preview worktree** (`apps/client/App.tsx` and `apps/client/src/shared/theme.ts`, never merged to `main`):
   - Register a lightweight `window.addEventListener("message", ...)` listener gated to `event.origin === window.location.origin` that handles:
     - `{ type: "eta-theme-mode", mode: "light" | "dark" | "system" }` — calls `changeTheme(mode)` to switch Light / Dark mode immediately.
     - `{ type: "eta-palette-override", mode: "light" | "dark", palette: Partial<Palette>, elevation?: Partial<NextElevation> }` — writes into reactive signals that override `Palette.Provider` and `nextElevation` (and optionally live font or spacing tokens during typography/spacing tuning).

2. **Serve a temporary same-origin `/dialkit` shell page**:
   - Mount a `/dialkit` shell page on the same preview origin containing a full-viewport `<iframe src="/">` underneath (reusing the same-origin session cookie and `/ws` WebSocket) and a floating **DialKit** (`dialkit`) control panel on top supporting:
     - Direct Light / Dark mode switching (`eta-theme-mode`)
     - One-click switching across curated Light & Dark palette presets
     - Live sliders/pickers for neutral hue/saturation, surface elevation ladder, and text & semantic colors, paired with real-time WCAG AA contrast readouts and a one-click copy-tokens button

3. **Merge hygiene**:
   - Once the design tokens are finalized, copy **only** the chosen token values (for example in `apps/client/src/shared/theme.ts`) into the branch targeting `main`. Never commit the temporary `postMessage` hook or `/dialkit` shell page to `main`.

## Six Pitfalls to Avoid

1. **`nshvm` / `.nsh_version` and `NSH_HOME` mismatches**
   - The repository pins its Native Shell version in `.nsh_version`, and `scripts/nsh-client.ts` invokes `process.env.ETA_NSH ?? "nsh"`. Always activate the pinned binary first (`eval "$(nshvm env)" && nshvm use`, or `nshvm install "$(cat .nsh_version)" && nshvm use` if missing), or pass `ETA_NSH="$HOME/.local/share/nshvm/versions/$(cat .nsh_version)/bin/nsh"`. Never skip builds or previews due to a mismatched default `nsh`.
   - `nsh` stores installed `nshms`, cached runtimes, and build artifacts under `NSH_HOME` (defaulting to `$HOME/.nsh`). If you isolate `HOME` (for example `HOME="$VERIFY_HOME"`) or point `NSH_HOME` at another version's directory, `nsh` cannot resolve `nshms` or prebuilt targets. Preserve `export NSH_HOME="$HOME/.nsh"` before changing `HOME`, and avoid mixing caches from a different `nsh` release.

2. **Linux `llvm-ar` requirement for `wasm32-unknown-unknown`**
   - `bun run --cwd apps/client package:web` compiles C/Rust dependencies to `wasm32-unknown-unknown`, which rejects GNU `ar`. Debian/Ubuntu packages install version-suffixed binaries (`/usr/bin/llvm-ar-18`, `/usr/bin/llvm-ar-21`, `/usr/lib/llvm-*/bin/llvm-ar`) without an unversioned `llvm-ar` symlink.
   - Export `AR_wasm32_unknown_unknown` pointing at the installed `llvm-ar` binary (see Step 1). On macOS, Homebrew provides `/opt/homebrew/opt/llvm@20/bin/llvm-ar`.

3. **Web build output lives in `apps/client/dist/Eta`, not `apps/client/dist`**
   - `bun run --cwd apps/client package:web` runs `nsh package App.tsx --target web --out dist`, which creates the bundle inside `apps/client/dist/Eta` (`index.html` and `assets/`). Serving `apps/client/dist` hits directory listings or 404s. `preview-proxy.ts` defaults `--root` to `apps/client/dist/Eta` and exits with an error if `index.html` is absent.

4. **CORS, `Origin`, cookies, and WebSocket rejections with `?host=`**
   - Serving `dist/Eta` from a standalone static server and appending `?host=<remote>` breaks against token-gated or remote Hosts: browser CORS blocks `/trpc`, cross-origin cookies fail to stick after `/?token=`, and `apps/eta/src/access.ts` rejects `/ws`, `/trpc*`, and `POST /auth/session` with `403 origin not allowed` when `Origin` does not match the upstream Host.
   - `preview-proxy.ts` keeps the browser same-origin with both the local UI and proxied backend: it rewrites `Origin` (and same-origin `Referer`) to `--upstream` on HTTP and WebSocket upgrades, forwards `/?token=` with `redirect: "manual"` to rewrite relative `Location` redirects, strips `Domain` from `Set-Cookie` (converting `__Secure-eta_session; Secure` to `eta_session` on plain `http://` while preserving it on `https://`), and strips `Content-Encoding`/`Content-Length` after Bun decompresses upstream HTTP bodies.

5. **Incomplete SPA route fallback on browser refresh**
   - Direct navigation or refresh on any client route must serve `dist/Eta/index.html` rather than returning 404 or falling through to the remote Host's older UI bundle.
   - Keep `SPA_ROUTES` in `scripts/preview-proxy.ts` synchronized with `pages` in `apps/client/src/shared/routes.ts`:
     `/`, `/chat`, `/tasks`, `/routines`, `/plugins`, `/market`, `/usage`, `/settings`, `/captain`, `/pending`, `/more`, `/onboard` (plus nested subpaths and query parameters like `/tasks/42` or `/settings?settings=update`).

6. **Optional `cloudflared` QUIC hangs without `--protocol http2`**
   - `cloudflared` defaults to QUIC (UDP port 7844), which stalls or drops long-lived `/ws` WebSocket streams on many corporate firewalls, VMs, and mobile/NAT networks. Always include `--protocol http2` alongside `--no-autoupdate` when opening a tunnel.

## Verification and Cleanup

```bash
# Confirm proxy health and SPA fallback
curl -fsS http://127.0.0.1:18790/up
curl -fsS -I http://127.0.0.1:18790/more | grep -i cache-control

# Stop only the proxy (and optional cloudflared) by PID — never `pkill -f`
kill "$PROXY_PID"
```
