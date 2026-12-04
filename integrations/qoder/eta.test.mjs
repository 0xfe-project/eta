import { expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHost } from "../../apps/eta/src/host.ts";
import { connect } from "../../apps/eta/test/support/client.ts";
import { connectEta } from "./eta.mjs";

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
    const models = [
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
      model.baseUrl,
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
  const providers = async () =>
    JSON.parse(await readFile(join(dataDir, "config.json"), "utf8")).providers;
  try {
    let revision = await connectEta({ ...config, models, selectCaptain: true });
    revision = await connectEta({
      ...config,
      revision,
      models: next,
      selectCaptain: true,
    });
    expect((await providers())[0].models.map((m) => m.id)).toEqual(["next"]);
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
    const { revision: changed } = await client.call("providers", "save", {
      revision,
      provider: { ...(await providers())[0], apiKey: "operator-replacement" },
    });
    await expect(connectEta({ ...config, revision, models })).rejects.toThrow(
      "changed",
    );
    expect((await providers())[0].apiKey).toBe("operator-replacement");
    await client.call("providers", "delete", {
      id: "qoder",
      revision: changed,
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
