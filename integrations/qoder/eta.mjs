import { readFile } from "node:fs/promises";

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
}) {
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
  const config = Promise.withResolvers();
  const waiting = new Map();
  let selected;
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
  socket.onerror = socket.onclose = fail;
  socket.onmessage = ({ data }) => {
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      fail();
      return;
    }
    if (m.type === "hello") {
      selected = m.state?.captain?.sections?.identity?.model;
      const view = m.state?.providers?.sections?.config;
      if (view) config.resolve(view);
      else
        socket.send(JSON.stringify({ op: "subscribe", target: "providers" }));
    } else if (m.type === "state" && m.target === "providers") {
      const view = (m.snapshot ?? m.patch)?.sections?.config;
      if (view) config.resolve(view);
    } else if (m.type === "reply") {
      const w = waiting.get(m.requestId);
      if (!w) return;
      waiting.delete(m.requestId);
      // Do not echo arbitrary host responses: a refused provider request contained a local secret.
      if (m.ok) w.resolve(m.result);
      else
        w.reject(
          new Error(
            `Eta refused ${w.method}${m.error === "config_changed" ? ": settings changed; try again" : ""}`,
          ),
        );
    }
  };
  const call = (target, action, args) => {
    signal?.throwIfAborted();
    if (disconnected) throw new Error("Eta connection closed.");
    const id = crypto.randomUUID();
    const w = Promise.withResolvers();
    waiting.set(id, { ...w, method: `${target}.${action}` });
    socket.send(
      JSON.stringify({ op: "call", target, action, args, requestId: id }),
    );
    return w.promise;
  };
  const deadline = setTimeout(fail, 15000);
  signal?.addEventListener("abort", fail, { once: true });
  try {
    const view = await config.promise;
    const baseUrl = `http://127.0.0.1:${bridgePort}/v1`;
    const existing = view.providers.find((p) => p.id === "qoder");
    // The wire hides secrets and exposes only a whole-config revision. An unseen edit
    // could have replaced this source's bearer, even if its public fields look identical.
    if (revision !== undefined && (!existing || revision !== view.revision))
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
    const saved = await call("providers", "save", {
      revision: view.revision,
      provider: {
        id: "qoder",
        name: "Qoder (CLI login)",
        kind: "openai-compatible",
        baseUrl,
        ...(revision === undefined && { apiKey: token }),
        models: models.map(({ isDefault: _isDefault, ...m }) => ({
          ...m,
          overrides: previous.get(m.id)?.overrides,
          defaultThinking: previous.get(m.id)?.defaultThinking,
        })),
      },
    });
    if (typeof saved?.revision !== "string" || !saved.revision)
      throw new Error("Eta did not confirm the saved provider revision.");
    if (selectCaptain && !models.some((m) => `qoder:${m.id}` === selected)) {
      if (revision === undefined) {
        const preferred = models.find((m) => m.isDefault) ?? models[0];
        await call("captain", "setModel", { model: `qoder:${preferred.id}` });
      } else if (existing.models.some((m) => `qoder:${m.id}` === selected)) {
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
