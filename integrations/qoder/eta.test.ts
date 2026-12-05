import type { AccountModel } from "./types.ts";
import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHost } from "../../apps/eta/src/host.ts";
import { connect } from "../../apps/eta/test/support/client.ts";
import { ProviderConfigStore } from "../../packages/eta-server";
import { modelCatalog } from "./catalog.ts";
import { connectEta } from "./eta.ts";
import { isRecord } from "./types.ts";

// Test the real provider store and Captain wire, without starting Qoder or using a Qoder account.
test("a live host selects Qoder without a restart; a different bridge cannot overwrite its address", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "eta-qoder-binding-"));
  const host = await startHost({
    home: dataDir,
    dataDir,
    port: 0,
    network: false,
    runtimes: false,
  });
  try {
    const models: AccountModel[] = [
      { id: "auto", name: "Auto" },
      {
        id: "smodel",
        name: "Sonus",
        isDefault: true,
        input: ["text", "image"],
      },
    ];
    const config = {
      etaUrl: `http://127.0.0.1:${host.port}`,
      bridgePort: 41397,
      token: "local-test-token",
      models,
    };
    await connectEta({ ...config, selectCaptain: true });
    expect(host.product.captain.identity()?.model).toBe("qoder:smodel");
    // providers.save acknowledges the configuration write; the store watcher rebuilds the model layer asynchronously.
    const until = Date.now() + 3000;
    while (
      !host.server.models.getModel("qoder", "smodel") &&
      Date.now() < until
    )
      await Bun.sleep(10);
    const model = host.server.models.getModel("qoder", "smodel");
    expect(model?.baseUrl).toBe("http://127.0.0.1:41397/v1");
    expect(model?.input).toContain("image");
    await host.product.captain.setModel("qoder:auto");
    await connectEta({ ...config, selectCaptain: true });
    expect(host.product.captain.identity()?.model).toBe("qoder:auto");
    await expect(connectEta({ ...config, bridgePort: 41398 })).rejects.toThrow(
      "different provider",
    );
    expect(host.server.models.getModel("qoder", "auto")?.baseUrl).toBe(
      "http://127.0.0.1:41397/v1",
    );
  } finally {
    await host.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a bridge credential is not sent to a remote Eta URL", async () => {
  await expect(
    connectEta({
      etaUrl: "https://example.com",
      bridgePort: 41397,
      token: "not-for-network",
      models: [{ id: "smodel", name: "Sonus" }],
    }),
  ).rejects.toThrow("loopback");
});

test("refresh honors operator settings and leaves Captain's replacement to the operator", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "eta-qoder-refresh-"));
  const host = await startHost({
    home: dataDir,
    dataDir,
    port: 0,
    network: false,
    runtimes: false,
  });
  const etaUrl = `http://127.0.0.1:${host.port}`;
  const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
  const warning = spyOn(console, "warn").mockImplementation(() => {});
  const config = { etaUrl, bridgePort: 41397, token: "test-local-token" };
  const models = [{ id: "first", name: "First" }];
  const next = [{ id: "next", name: "Next" }];
  const store = new ProviderConfigStore({ path: join(dataDir, "config.json") });
  const providers = async () => {
    const { config } = await store.read();
    if (!config.providers) throw new Error("Expected a saved providers list.");
    return config.providers;
  };
  try {
    await client.call("providers", "save", {
      revision: (await store.read()).revision,
      provider: {
        id: "qoder",
        name: "My Qoder account",
        kind: "openai-compatible",
        baseUrl: `http://127.0.0.1:${config.bridgePort}/v1`,
        models,
      },
    });
    let revision = await connectEta({ ...config, models, selectCaptain: true });
    expect((await providers())[0].name).toBe("My Qoder account");
    revision = await connectEta({
      ...config,
      revision,
      models: next,
      selectCaptain: true,
    });
    expect((await providers())[0].models.map((m) => m.id)).toEqual(["next"]);
    expect((await providers())[0].name).toBe("My Qoder account");
    expect(host.product.captain.identity()?.model).toBe("qoder:first");
    const removedModel = expect.stringContaining("Choose a replacement");
    expect(warning).toHaveBeenCalledWith(removedModel);

    warning.mockClear();
    await host.product.captain.setModel("other:chosen");
    revision = await connectEta({
      ...config,
      revision,
      models,
      selectCaptain: true,
    });
    expect(host.product.captain.identity()?.model).toBe("other:chosen");
    expect(warning).not.toHaveBeenCalledWith(removedModel);
    await host.product.captain.setModel("qoder:first");
    revision = await connectEta({ ...config, revision, models: next });
    expect(host.product.captain.identity()?.model).toBe("qoder:first");
    expect(warning).not.toHaveBeenCalledWith(removedModel);

    // A key-only replacement is indistinguishable from our source on the public wire.
    const saved = await client.call("providers", "save", {
      revision,
      provider: { ...(await providers())[0], apiKey: "operator-replacement" },
    });
    if (!isRecord(saved) || typeof saved.revision !== "string")
      throw new Error("Expected a saved provider revision.");
    await expect(connectEta({ ...config, revision, models })).rejects.toThrow(
      "changed",
    );
    expect((await providers())[0].apiKey).toBe("operator-replacement");
    await client.call("providers", "delete", {
      id: "qoder",
      revision: saved.revision,
    });
    await expect(connectEta({ ...config, revision, models })).rejects.toThrow(
      "changed",
    );
    expect(await providers()).toEqual([]);
  } finally {
    warning.mockRestore();
    client.close();
    await host.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a caller detaching after save cannot lose its acknowledged catalog revision", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "eta-qoder-ack-"));
  const host = await startHost({
    home: dataDir,
    dataDir,
    port: 0,
    network: false,
    runtimes: false,
  });
  const config = {
    etaUrl: `http://127.0.0.1:${host.port}`,
    bridgePort: 41397,
    token: "test-local-token",
    selectCaptain: true,
  };
  const store = new ProviderConfigStore({ path: join(dataDir, "config.json") });
  const committed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const dispatch = host.server.wire.dispatch.bind(host.server.wire);
  const delayed = spyOn(host.server.wire, "dispatch").mockImplementation(
    async (call, context) => {
      const outcome = await dispatch(call, context);
      if (call.target === "providers" && call.action === "save") {
        committed.resolve();
        await release.promise;
      }
      return outcome;
    },
  );
  try {
    await host.product.captain.setModel("other:chosen");
    let models = [{ id: "first", name: "First" }];
    let revision: string | undefined;
    const catalog = modelCatalog(
      () => models,
      async (next, _initial, signal) => {
        revision = await connectEta({
          ...config,
          revision,
          models: next,
          signal,
        });
      },
    );
    const controller = new AbortController();
    const explicit = catalog.refresh(controller.signal);
    const poll = catalog.refresh();
    await Promise.race([committed.promise, explicit]);
    controller.abort(new Error("disconnected"));
    await expect(explicit).rejects.toThrow("disconnected");
    expect(catalog.current()).toEqual([]);
    release.resolve();
    expect(await poll).toEqual(models);
    expect(revision).toBe((await store.read()).revision);
    expect(host.product.captain.identity()?.model).toBe("other:chosen");

    models = [{ id: "second", name: "Second" }];
    expect(await catalog.refresh()).toEqual(models);
    const saved = await store.read();
    expect(revision).toBe(saved.revision);
    const provider = saved.config.providers?.[0];
    if (!provider) throw new Error("Expected the registered provider.");
    expect(provider.name).toBe("Qoder (CLI login)");
    expect(provider.models.map((model) => model.id)).toEqual(["second"]);
    await store.save({
      revision: saved.revision,
      provider: { ...provider, apiKey: "operator-key" },
    });
    models = [{ id: "third", name: "Third" }];
    await expect(catalog.refresh()).rejects.toThrow("changed");
    expect(catalog.current().map((model) => model.id)).toEqual(["second"]);
    expect((await store.read()).config.providers?.[0]?.apiKey).toBe(
      "operator-key",
    );
  } finally {
    release.resolve();
    delayed.mockRestore();
    await host.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
