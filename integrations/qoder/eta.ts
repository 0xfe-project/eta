import type {
  CaptainArgs,
  ProviderArgs,
  ProvidersView,
} from "../../packages/client-contracts";
import type { AccountModel } from "./types.ts";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { isRecord } from "./types.ts";

interface Registration {
  etaUrl: string;
  bridgePort: number;
  token: string;
  models: AccountModel[];
  revision?: string;
  signal?: AbortSignal;
  selectCaptain?: boolean;
  etaTokenFile?: string;
}

// Read just the provider fields used for registration. Extra operator overrides are preserved.
const effort = z.enum(["minimal", "low", "medium", "high", "xhigh", "max"]);
const modelSettings = z.object({
  id: z.string(),
  overrides: z
    .looseObject({
      name: z.string().optional(),
      contextWindow: z.number().optional(),
      maxTokens: z.number().optional(),
      input: z.array(z.enum(["text", "image"])).optional(),
      reasoning: z.boolean().optional(),
      thinkingMode: z.enum(["only", "both", "no"]).optional(),
      reasoningEfforts: z.array(effort).optional(),
      providerDefaultEffort: effort.optional(),
    })
    .optional(),
  defaultThinking: z.union([z.literal("off"), effort]).optional(),
});
const qoderProvider = z.object({
  name: z.string().optional(),
  kind: z.string(),
  baseUrl: z.string(),
  models: z.array(modelSettings),
});

interface RegistrationView {
  revision: ProvidersView["revision"];
  existing?: z.infer<typeof qoderProvider>;
}

function section(snapshot: unknown, key: string): unknown {
  return isRecord(snapshot) && isRecord(snapshot.sections)
    ? snapshot.sections[key]
    : undefined;
}

/** Register through the same revision-checked settings API as the model picker. No DB or auth-file edits. */
export async function connectEta({
  etaUrl,
  bridgePort,
  token,
  models,
  revision,
  signal,
  selectCaptain = false,
  etaTokenFile,
}: Registration): Promise<string> {
  signal?.throwIfAborted();
  const url = new URL(etaUrl);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error(
      "--eta must be the loopback HTTP origin of the host on this machine",
    );
  }
  url.protocol = "ws:";
  url.pathname = "/ws";
  const auth = etaTokenFile
    ? (await readFile(etaTokenFile, "utf8")).trim()
    : null;
  signal?.throwIfAborted();
  const socket = new WebSocket(
    url,
    auth ? { headers: { Authorization: `Bearer ${auth}` } } : {},
  );
  const config = Promise.withResolvers<RegistrationView>();
  const waiting = new Map<
    string,
    {
      method: string;
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
    }
  >();
  let selected: string | undefined;
  let disconnected = false;
  const fail = () => {
    disconnected = true;
    const err = new Error(
      "Eta connection closed or access denied. Check --eta and, for a gated host, --eta-token-file.",
    );
    config.reject(err);
    for (const waiter of waiting.values()) waiter.reject(err);
    waiting.clear();
  };
  const receiveConfig = (view: unknown) => {
    if (
      !isRecord(view) ||
      typeof view.revision !== "string" ||
      !Array.isArray(view.providers)
    )
      return fail();
    const existing: unknown = view.providers.find(
      (entry: unknown) => isRecord(entry) && entry.id === "qoder",
    );
    if (existing === undefined) {
      config.resolve({ revision: view.revision });
      return;
    }
    const parsed = qoderProvider.safeParse(existing);
    if (parsed.success)
      config.resolve({ revision: view.revision, existing: parsed.data });
    else fail();
  };
  socket.onerror = socket.onclose = fail;
  socket.onmessage = ({ data }) => {
    let m: unknown;
    try {
      if (typeof data !== "string") return fail();
      m = JSON.parse(data);
    } catch {
      fail();
      return;
    }
    if (!isRecord(m)) return fail();
    if (m.type === "hello") {
      const state = isRecord(m.state) ? m.state : undefined;
      const identity = section(state?.captain, "identity");
      selected =
        isRecord(identity) && typeof identity.model === "string"
          ? identity.model
          : undefined;
      const view = section(state?.providers, "config");
      if (view !== undefined) receiveConfig(view);
      else
        socket.send(JSON.stringify({ op: "subscribe", target: "providers" }));
    } else if (m.type === "state" && m.target === "providers") {
      const view = section(m.snapshot ?? m.patch, "config");
      if (view !== undefined) receiveConfig(view);
    } else if (m.type === "reply" && typeof m.requestId === "string") {
      const w = waiting.get(m.requestId);
      if (!w) return;
      waiting.delete(m.requestId);
      // Do not echo arbitrary host responses: a refused provider request contained a local secret.
      if (m.ok === true) w.resolve(m.result);
      else
        w.reject(
          new Error(
            `Eta refused ${w.method}${m.error === "config_changed" ? ": settings changed; try again" : ""}`,
          ),
        );
    }
  };
  const call = (
    ...[target, action, args]:
      | ["providers", "save", ProviderArgs["save"]]
      | ["captain", "setModel", CaptainArgs["setModel"]]
  ) => {
    signal?.throwIfAborted();
    if (disconnected) throw new Error("Eta connection closed.");
    const id = crypto.randomUUID();
    const w = Promise.withResolvers<unknown>();
    waiting.set(id, { ...w, method: `${target}.${action}` });
    socket.send(
      JSON.stringify({ op: "call", target, action, args, requestId: id }),
    );
    return w.promise;
  };
  const deadline = setTimeout(fail, 15000);
  signal?.addEventListener("abort", fail, { once: true });
  try {
    const { revision: currentRevision, existing } = await config.promise;
    const baseUrl = `http://127.0.0.1:${bridgePort}/v1`;
    // The wire hides secrets and exposes only a whole-config revision. An unseen edit
    // could have replaced this source's bearer, even if its public fields look identical.
    if (revision !== undefined && (!existing || revision !== currentRevision))
      throw new Error(
        "Eta provider settings changed. Restart serve to synchronize again.",
      );
    if (
      existing &&
      (existing.baseUrl !== baseUrl || existing.kind !== "openai-compatible")
    ) {
      throw new Error(
        "A different provider already owns the name qoder. No settings changed.",
      );
    }
    const previous = new Map(existing?.models.map((m) => [m.id, m]));
    const acknowledgement = call("providers", "save", {
      revision: currentRevision,
      provider: {
        id: "qoder",
        name: existing?.name ?? "Qoder (CLI login)",
        kind: "openai-compatible",
        baseUrl,
        ...(revision === undefined && { apiKey: token }),
        models: models.map(({ isDefault: _isDefault, ...model }) => {
          const prior = previous.get(model.id);
          return {
            ...model,
            overrides: prior?.overrides,
            defaultThinking: prior?.defaultThinking,
          };
        }),
      },
    });
    // The save is on the wire. A detached caller cannot roll it back; keep its
    // acknowledgement (and new revision) subject to the socket deadline.
    signal?.removeEventListener("abort", fail);
    const saved = await acknowledgement;
    if (
      !isRecord(saved) ||
      typeof saved.revision !== "string" ||
      !saved.revision
    )
      throw new Error("Eta did not confirm the saved provider revision.");
    if (
      !signal?.aborted &&
      selectCaptain &&
      !models.some((m) => `qoder:${m.id}` === selected)
    ) {
      if (revision === undefined) {
        const preferred = models.find((m) => m.isDefault) ?? models[0];
        await call("captain", "setModel", { model: `qoder:${preferred.id}` });
      } else if (existing?.models.some((m) => `qoder:${m.id}` === selected)) {
        // setModel is unconditional: only explicit startup may overwrite a user's choice.
        console.warn(
          "Captain's selected Qoder model was removed. Choose a replacement in Eta.",
        );
      }
    }
    return saved.revision;
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener("abort", fail);
    socket.close();
  }
}
