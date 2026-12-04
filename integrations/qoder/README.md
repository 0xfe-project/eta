# Use a Qoder login for Eta models

This optional loopback bridge makes models available to Captain and other Eta agents using the signed-in Qoder CLI account. You do not need a provider API key or a Qoder personal access token. Qoder receives the conversation, images, tool definitions and tool results used for inference; usage is charged to that account. Eta, not Qoder, executes the tools it declares for each turn.

## Start the bridge

Install the [official Qoder CLI](https://docs.qoder.com/cli/installation) alongside Bun on the same host as Eta. Start Eta first. Run these commands from the Eta source tree, as the OS user whose Qoder profile should be used:

```sh
(cd integrations/qoder && bun install --frozen-lockfile --ignore-scripts)
bun integrations/qoder/serve.ts login --eta http://127.0.0.1:8787 --captain
```

`login` opens Qoder's browser sign-in and starts the bridge. If you already signed in, use `serve` instead of `login`. `status` checks the CLI account without changing Eta. Use your actual loopback Eta address; if the host requires authentication, pass `--eta-token-file /path/to/access-token`. The bridge does not listen on a LAN interface. Do not put secrets in the command line.

The bridge listens on port `41397` by default, registers **Qoder (CLI login)** with Eta, and syncs the enabled models from the account. Display names are for the picker; inference uses the SDK model ID. `--captain` selects a Qoder model for Captain; omit it to leave Captain's initial selection alone. To smoke-test, ask Captain to list the current tasks without modifying any, then check the tool activity, not just the text reply.

If the port is occupied, the command refuses to use the listener. Stop the old bridge before restarting it. To use `--port` with a different port, first remove any existing Qoder source with a different address from Eta's settings. For a gated host, the Eta access token, the bridge's generated local bearer, and your browser login are separate credentials.

## Runtime behavior

If a later catalog refresh removes Captain's selected model, select a replacement in Eta. Background refresh does not change Captain's selection.

- Keep the bridge running. It fetches the live account catalog at startup and refreshes it periodically and on a model check. Failed discovery does not replace the last published list with an empty one. If model-service settings change independently and ownership can no longer be verified, restart the bridge deliberately to register again.
- The CLI profile is shared by sign-in, discovery and inference. Per-request conversations and working directories are separate, even when sequential calls reuse a worker. Concurrent calls are isolated. Process-tree cancellation requires a POSIX host; Windows is not supported by this bridge.
- Use `--inference-proxy URL` to change inference egress only. To route account discovery and inference together, set `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` for the bridge process. Only use proxies you trust. Leave TLS verification enabled. This does not configure the OS or other Eta services.
- The bridge returns structured tool requests to Eta and does not itself replay a failed turn. A calling client or the provider can have its own retry policy. When an upstream request fails ambiguously, check the task and provider activity before requesting a retry.
- To remove the integration, switch any agents that use its models, stop the bridge, and remove the Qoder source in Eta. There is no new provider secret to revoke in Eta; manage the Qoder login separately through the official CLI.

## Test

Install the repository's workspace dependencies as well as the bridge dependencies to run the host integration tests. From the repository root:

```sh
bun install --frozen-lockfile
(cd integrations/qoder && bun install --frozen-lockfile --ignore-scripts)
bun run --cwd integrations/qoder typecheck
bun test integrations/qoder/*.test.ts
```

The automated tests do not require a Qoder subscription. A live browser sign-in and the model/tool smoke test above require an eligible account. See [Qoder authentication](https://docs.qoder.com/cli/authentication) and the [CLI reference](https://docs.qoder.com/cli/cli-reference).
