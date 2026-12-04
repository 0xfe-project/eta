import type { ModelCatalog } from "./types.ts";
import { randomBytes } from "node:crypto";
import process from "node:process";
import { parseArgs } from "node:util";
import { accountModels, modelCatalog } from "./catalog.ts";
import { connectEta } from "./eta.ts";
import { assertQoderPlatform, createGeneration } from "./generation.ts";
import { startBridge } from "./http.ts";
import { qoderNetworkEnv, qoderProfileEnv } from "./network.ts";

const usage = `Usage: bun integrations/qoder/serve.ts <login | status | serve> [options]
  login   Sign in through the official Qoder CLI, then start the local bridge.
  status  Show the CLI's login status and exit; no bridge or Eta changes.
  serve   Start the bridge using an existing browser login.
Bridge options: --eta http://127.0.0.1:8787  --port 41397  --captain
                --eta-token-file FILE  --inference-proxy URL
Run on the same computer as eta-host. No provider API key is required.`;

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      eta: {
        type: "string",
        default: process.env.ETA_HOST_ORIGIN ?? "http://127.0.0.1:8787",
      },
      port: { type: "string", default: "41397" },
      captain: { type: "boolean" },
      "eta-token-file": { type: "string" },
      "inference-proxy": { type: "string" },
    },
  });
  if (values.help) {
    process.stdout.write(`${usage}\n`);
    return;
  }
  if (
    positionals.length !== 1 ||
    !["login", "status", "serve"].includes(positionals[0])
  )
    throw new Error(usage);
  if (positionals[0] !== "status") assertQoderPlatform();
  const command = Bun.which("qodercli") ?? Bun.which("qoder");
  if (!command)
    throw new Error(
      "Install the official Qoder CLI: https://docs.qoder.com/cli/installation",
    );
  // This integration is explicitly for the local browser identity, never an inherited PAT.
  const profile = qoderProfileEnv(process.env);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...qoderNetworkEnv(process.env),
    ...profile,
  };
  delete env.QODER_PERSONAL_ACCESS_TOKEN;
  if (positionals[0] !== "serve") {
    if (positionals[0] === "login") delete env.CI;
    const child = Bun.spawn([command, positionals[0]], {
      env,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    const code = await child.exited;
    if (code !== 0 || positionals[0] === "status") {
      process.exitCode = code;
      return;
    }
  }
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("--port must be 1 to 65535");
  const status = Bun.spawn([command, "status", "-o", "json"], {
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const deadline = setTimeout(() => status.kill("SIGKILL"), 60000);
  let signedIn: unknown;
  try {
    const [body, code] = await Promise.all([
      new Response(status.stdout).text(),
      status.exited,
    ]);
    if (code === 0) {
      const statusReply: unknown = JSON.parse(body);
      if (
        statusReply &&
        typeof statusReply === "object" &&
        "logged_in" in statusReply
      )
        signedIn = statusReply.logged_in;
    }
  } catch {
    /* Never echo CLI output with account identifiers. */
  } finally {
    clearTimeout(deadline);
  }
  if (typeof signedIn !== "boolean")
    throw new Error(
      "Could not check Qoder status. Run `qoder status -o json` on this machine to diagnose connectivity.",
    );
  if (!signedIn)
    throw new Error(
      "Qoder CLI has not confirmed a browser login. Run the login command as this OS user, then run serve again.",
    );
  const token = randomBytes(32).toString("hex");
  const target = {
    etaUrl: values.eta,
    bridgePort: port,
    etaTokenFile: values["eta-token-file"],
  };
  const generation = createGeneration({
    command,
    env: {
      HOME: env.HOME,
      PATH: env.PATH,
      ...profile,
      ...qoderNetworkEnv(env, values["inference-proxy"]),
    },
  });
  let revision: string | undefined;
  const models = modelCatalog(
    (signal) => accountModels(command, env, signal),
    async (next, initial, signal) => {
      revision = await connectEta({
        ...target,
        token,
        models: next,
        revision,
        selectCaptain: values.captain,
        signal,
      });
      if (!initial) generation.reset();
    },
  );
  // A user-triggered model check can follow a different login with identical entitlements.
  const catalog: ModelCatalog = {
    current: models.current,
    refresh: (signal) => {
      signal?.throwIfAborted();
      generation.reset();
      return models.refresh(signal);
    },
  };
  let server: Bun.Server<undefined>;
  try {
    server = startBridge({
      port,
      token,
      catalog,
      complete: generation.complete,
    });
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "EADDRINUSE"))
      throw err;
    throw new Error(
      `Bridge port ${port} is occupied. Stop the existing listener and run serve again. No Eta settings changed.`,
    );
  }
  try {
    const initialModels = await models.refresh();
    process.stdout.write(
      `Qoder bridge ready on 127.0.0.1:${server.port}; ${initialModels.length} account models synchronized to Eta.\n`,
    );
  } catch (err) {
    await Promise.all([server.stop(true), generation.close()]);
    throw err;
  }
  const refresh = setInterval(() => {
    void models
      .refresh()
      .catch(() =>
        console.error(
          "Qoder catalog refresh failed; keeping the last synchronized list.",
        ),
      );
  }, 5 * 60_000);
  const shutdown = () => {
    clearInterval(refresh);
    void Promise.all([server.stop(true), generation.close()]).catch(() => {
      process.exitCode = 1;
    });
  };
  for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, shutdown);
}

if (import.meta.main)
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
