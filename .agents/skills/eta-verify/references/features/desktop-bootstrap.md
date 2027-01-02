# Desktop host launcher

## Sub-features

- `apps/bootstrap` builds into the standalone desktop launcher. It discovers a host, downloads a compatible one when needed and supervises the local host it starts.
- The host runs its upgrade worker through the launcher's authenticated loopback service.

## How to get to it (user POV)

Choose **Run on this computer** in a packaged desktop app. Reopen it with the same home, then check for host updates in Settings → Update. A remote connection skips the launcher. Flatpak only supports connecting to a host.

## How to verify

- Run `bun run --cwd apps/bootstrap test` and `bun run --cwd packages/releases test`. The launcher suite compiles the packaging entry and runs the binary outside the checkout with an isolated home.
- After `eval "$(nshvm env)" && nshvm use`, run `bun run --cwd apps/client test test/packaged-host-bootstrap.test.ts`. Build with `bun run client:package --target <linux|macos|windows> --app-version <version> --build 1 --out <absolute-dir>`.
- Extract the archive and run the launcher with the app version as its only argument. Use a disposable HOME (also USERPROFILE on Windows), isolated XDG data and PATH, no credentials and a loopback release server. Include a compatible `eta-host.json`, platform binary and `SHA256SUMS`. Test a bad sum first. Expect a JSON failure, nonzero exit and no installed or partial file.
- Retry with the correct sum. Check download and start frames, the connection address, `/up`, `/version`, `~/.eta/desktop/host/`, `running-host.json` and `eta.sqlite`. A second launch returns the same address and exits without changing the PID or downloading again. Repeat with only a live record and no local executable.
- Offer a newer build. Check `upgrade.check` and `upgrade.start` through the host's wire. Check `upgrade-status.json`, a new PID on the same port, `eta-host.prev`, backup files and persisted settings. Repeat with a build that fails after the swap. Verify rollback of both the executable and database, then retry with a working release.
- Quit and reopen. Check that the upgraded host starts without another download and the settings survive. Stop all isolated processes and remove the temporary home.

## Gotchas

- Never exercise upgrade or service controls on a user's real data. The system service scenarios in `scripts/upgrade-e2e/drive.ts` require disposable machines.
- On macOS, check a Dock launch with system HTTP(S) proxy settings and no proxy variables. An explicit proxy wins. The downloaded host detects its own proxy independently.
- Verify archive paths and signing on their native runners via `client-package.yml` on the PR branch. Release tags publish real builds.
