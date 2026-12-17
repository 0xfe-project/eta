/**
 * Config → Models (S20).
 *
 * Two things matter and both are about what a request actually carries: a configured provider's
 * headers reach the request (that is how a custom `User-Agent` gets to an endpoint that requires
 * one), and one provider that cannot be built does not take the others down with it.
 *
 * The request itself is checked through a fake fetch: the model layer is real (pi-ai builds and
 * streams), only the network is scripted.
 */

import type { ProviderKind } from "@eta/client-contracts";
import type { EtaProviderConfig } from "../src/providers/config-types";
import { MODEL_SOURCES } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import {
  providerModelCatalog,
  resolveConfiguredModels,
} from "../src/providers/catalog";
import { discoverModels } from "../src/providers/discovery";
import { buildModels, buildProvider } from "../src/providers/runtime";

/** A provider that speaks to a test server, so the request it builds can be inspected. */
function localProvider(
  overrides: Partial<EtaProviderConfig> = {},
): EtaProviderConfig {
  return {
    id: "local",
    kind: "openai-compatible",
    baseUrl: "https://local.test/v1",
    apiKey: "sk-test",
    models: [{ id: "m1", contextWindow: 32_000, maxTokens: 1_000 }],
    ...overrides,
  };
}

describe("building the model layer", () => {
  it("sends OpenRouter Claude cache markers even when the provider has a custom id", async () => {
    const { models } = await buildModels([
      localProvider({
        id: "my-router",
        kind: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        models: [{ id: "anthropic/test" }, { id: "openai/test" }],
      }),
      localProvider({
        id: "custom-router",
        kind: "openrouter",
        baseUrl: "https://openrouter.ai.example.test/v1",
        models: [{ id: "anthropic/test" }],
      }),
    ]);
    const sent: {
      messages: { role: string; content: unknown }[];
      tools: { cache_control?: unknown }[];
    }[] = [];
    const fakeFetch = (async (_input: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ error: { message: "stop" } }, { status: 400 });
    }) as unknown as typeof fetch;
    const context = {
      systemPrompt: "stable prompt",
      messages: [{ role: "user" as const, content: "hello", timestamp: 0 }],
      tools: [
        { name: "read", description: "read", parameters: { type: "object" } },
      ],
    };
    for (const [provider, id, cacheRetention] of [
      ["my-router", "anthropic/test", "short"],
      ["my-router", "anthropic/test", "none"],
      ["my-router", "openai/test", "short"],
      ["custom-router", "anthropic/test", "short"],
    ] as const) {
      await models!.completeSimple(models!.getModel(provider, id)!, context, {
        fetch: fakeFetch,
        cacheRetention,
        maxRetries: 0,
      });
    }
    expect(sent).toHaveLength(4);
    expect(sent[0]?.messages).toEqual([
      {
        role: "system",
        content: [
          {
            type: "text",
            text: "stable prompt",
            cache_control: { type: "ephemeral" },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "hello",
            cache_control: { type: "ephemeral" },
          },
        ],
      },
    ]);
    expect(sent[0]?.tools[0]?.cache_control).toEqual({ type: "ephemeral" });
    for (const request of sent.slice(1))
      expect(JSON.stringify(request)).not.toContain('"cache_control"');
  });

  it("sends a manually configured unknown ID and reports the upstream rejection", async () => {
    const requests: unknown[] = [];
    const endpoint = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        requests.push(await request.json());
        return Response.json(
          {
            error: {
              message: "unknown model from test endpoint",
              type: "invalid_request_error",
              code: "model_not_found",
            },
          },
          { status: 404 },
        );
      },
    });
    try {
      const { models } = await buildModels([
        localProvider({
          kind: "deepseek",
          baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
          models: [{ id: "manual-unknown" }],
        }),
      ]);
      const model = models!.getModel("local", "manual-unknown")!;
      const result = await models!.completeSimple(model, {
        messages: [{ role: "user", content: "hello", timestamp: 0 }],
      });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ model: "manual-unknown" });
      expect(result.stopReason).toBe("error");
      expect(result.errorMessage).toContain("unknown model from test endpoint");
    } finally {
      await endpoint.stop(true);
    }
  });
  it("sends no strict key on a tool definition", async () => {
    // pi-ai turns strict tool mode on by default. Endpoints that only implement
    // [OI]'s four-field function definition reject the key itself, not its value:
    // a strict key costs every tool a 400 (Gemini's FunctionDeclaration).
    const requests: { tools?: { function?: Record<string, unknown> }[] }[] = [];
    const endpoint = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        requests.push((await request.json()) as (typeof requests)[number]);
        return Response.json(
          {
            error: {
              message: "stop after the body",
              type: "invalid_request_error",
            },
          },
          { status: 400 },
        );
      },
    });
    try {
      const { models } = await buildModels([
        localProvider({ baseUrl: `http://127.0.0.1:${endpoint.port}/v1` }),
      ]);
      const model = models!.getModel("local", "m1")!;
      const parameters = {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      };
      await models!.completeSimple(model, {
        messages: [{ role: "user", content: "hello", timestamp: 0 }],
        tools: [{ name: "read", description: "read a file", parameters }],
      });
      expect(requests).toHaveLength(1);
      const sent = requests[0]?.tools?.[0]?.function;
      expect(sent).toBeDefined();
      expect(sent).not.toHaveProperty("strict");
      // The schema goes out as written: strict mode would have rewritten it into the
      // strict dialect, which is a second thing the same endpoint rejects.
      expect(sent?.parameters).toEqual(parameters);
    } finally {
      await endpoint.stop(true);
    }
  });

  it("builds a provider whose models are the configured ones", async () => {
    const { models, failed } = await buildModels([localProvider()]);
    expect(failed).toEqual([]);
    expect(models?.getModel("local", "m1")).toMatchObject({
      id: "m1",
      provider: "local",
      contextWindow: 32_000,
    });
    expect(models?.getModel("local", "m1")?.baseUrl).toBe(
      "https://local.test/v1",
    );
    // The model the config does not mention is not there: the list is the config's.
    expect(models?.getModel("local", "m2")).toBeUndefined();
  });

  it("carries the provider's headers onto every model of that provider", async () => {
    const { models } = await buildModels([
      localProvider({
        headers: { "User-Agent": "eta/1", "X-Empty": null, "X-Drop": "" },
      }),
    ]);
    const model = models?.getModel("local", "m1") as
      | { headers?: Record<string, string> }
      | undefined;
    expect(model?.headers).toEqual({ "User-Agent": "eta/1" });
  });

  it("offers no model layer when nothing is configured", async () => {
    const { models, failed } = await buildModels([]);
    expect(models).toBeUndefined();
    expect(failed).toEqual([]);
  });

  it("reports a provider it cannot build and keeps the rest", async () => {
    const failures: string[] = [];
    const { models, failed } = await buildModels(
      [
        localProvider({ id: "good" }),
        // A kind the catalog does not know: nothing to build a runtime from.
        localProvider({ id: "bad", kind: "not-a-kind" as never }),
        localProvider({ id: "also-good" }),
      ],
      { warn: (message) => failures.push(message) },
    );
    expect(failed.map((entry) => entry.id)).toEqual(["bad"]);
    expect(failed[0]?.error).toContain("unsupported provider kind");
    expect(models?.getModel("good", "m1")).toBeDefined();
    expect(models?.getModel("also-good", "m1")).toBeDefined();
    expect(models?.getModel("bad", "m1")).toBeUndefined();
    expect(failures[0]).toContain("bad");
  });

  it("talks to a provider that has no key at all, for a local endpoint", async () => {
    const authorizations: (string | null)[] = [];
    const endpoint = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        authorizations.push(request.headers.get("authorization"));
        await request.json();
        const chunk = (delta: unknown, finish: string | null = null) =>
          `data: ${JSON.stringify({
            id: "chatcmpl-1",
            object: "chat.completion.chunk",
            model: "m1",
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`;
        return new Response(
          `${chunk({ role: "assistant", content: "hello" })}${chunk({}, "stop")}data: [DONE]\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    try {
      const { models, failed } = await buildModels([
        localProvider({
          apiKey: undefined,
          baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
        }),
      ]);
      expect(failed).toEqual([]);
      const result = await models!.completeSimple(
        models!.getModel("local", "m1")!,
        { messages: [{ role: "user", content: "hello", timestamp: 0 }] },
      );
      // The request goes out (with a placeholder, since the SDK insists on a key) and is answered.
      expect(authorizations).toEqual(["Bearer eta-no-key"]);
      expect(result.errorMessage).toBeUndefined();
      expect(result.stopReason).toBe("stop");
    } finally {
      await endpoint.stop(true);
    }
  });
});

describe("what the catalog says about a provider", () => {
  it("knows a built-in kind's models, with capabilities", () => {
    const models = providerModelCatalog({
      kind: "deepseek",
      baseUrl: "https://api.deepseek.com",
    });
    expect(models.length).toBeGreaterThan(0);
    expect(models[0]).toHaveProperty("id");
    expect(models.some((model) => model.contextWindow !== undefined)).toBe(
      true,
    );
  });

  it("knows nothing about an endpoint it has never heard of", () => {
    expect(
      providerModelCatalog({
        kind: "openai-compatible",
        baseUrl: "https://nobody.test/v1",
      }),
    ).toEqual([]);
  });

  it("fills a saved model in from the catalog, without replacing what the user chose", () => {
    const known = providerModelCatalog({
      kind: "deepseek",
      baseUrl: "https://api.deepseek.com",
    })[0]?.id as string;
    const resolved = resolveConfiguredModels(
      { kind: "deepseek", baseUrl: "https://api.deepseek.com" },
      [{ id: known, name: "my name" }],
    );
    expect(resolved[0]?.name).toBe("my name");
    // What the catalog knows that the user did not say is filled in.
    expect(resolved[0]?.contextWindow).toBeGreaterThan(0);
  });

  it.each([
    "deepseek",
    "kimi-coding",
    "zai",
    "zai-coding-cn",
    "openai-compatible",
    "openai-responses",
    "anthropic-messages",
  ] as const)(
    "%s keeps unknown IDs and manual capabilities without guessing metadata",
    (kind) => {
      const configured = [
        { id: "made-up-model", overrides: { contextWindow: 32000 } },
      ];
      expect(
        resolveConfiguredModels(
          { kind, baseUrl: "https://local.test/v1" },
          configured,
        ),
      ).toEqual(configured);
    },
  );
});

describe("discovery", () => {
  /** A fetch that answers `/models` and records what it was asked. */
  function fakeFetch(body: unknown, status = 200) {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const send = (async (
      url: string,
      init?: { headers?: Record<string, string> },
    ) => {
      calls.push({ url: String(url), headers: init?.headers ?? {} });
      return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    return { send, calls };
  }

  it("asks the endpoint with the same key and headers a request would carry", async () => {
    const { send, calls } = fakeFetch({
      data: [{ id: "m1", context_window: 200_000, max_tokens: 8_000 }],
    });
    const { models } = await buildModels(
      [localProvider({ headers: { "User-Agent": "eta/1" } })],
      { fetch: send },
    );
    // The refresh is what calls fetch; the model layer's own `refresh` drives it.
    await models?.refresh({
      providers: ["local"],
      allowNetwork: true,
      force: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://local.test/v1/models");
    expect(calls[0]?.headers.Authorization).toBe("Bearer sk-test");
    expect(calls[0]?.headers["User-Agent"]).toBe("eta/1");
  });

  it("turns the answer into models, skipping entries that are not models at all", async () => {
    const { send } = fakeFetch({
      data: [
        { id: "good", context_window: 200_000, max_tokens: 8_000 },
        { id: "no-window" },
        { notAModel: true },
      ],
    });
    const { models } = await buildModels([localProvider()], { fetch: send });
    const result = await models?.refresh({
      providers: ["local"],
      allowNetwork: true,
      force: true,
    });
    expect(result?.errors.size).toBe(0);
    const ids = models?.getModels("local").map((model) => model.id) ?? [];
    expect(ids).toContain("good");
    // An entry with no id is not a model; the ones with ids are, and the models the config
    // declared are still there — a refresh adds what the endpoint knows, it does not erase.
    expect(ids).toContain("no-window");
    expect(ids).toContain("m1");
    expect(ids).toHaveLength(3);
  });

  it("skips a discovered model with no context window when the provider requires one", async () => {
    // Guessing a window here is how a 1M-token model gets compacted at 128k, so a provider
    // whose discovery demands one has the entry dropped instead.
    const { send } = fakeFetch({
      data: [
        { id: "kimi-for-coding", context_window: 200_000, max_tokens: 8_000 },
        { id: "no-window" },
      ],
    });
    const discovered = await discoverModels({
      reference: {
        kind: "kimi-coding",
        baseUrl: "https://api.kimi.com/coding/v1",
      },
      fetch: send,
    });
    expect(discovered.error).toBeUndefined();
    expect(discovered.models.map((model) => model.id)).toEqual([
      "kimi-for-coding",
    ]);
    // The same answer from a provider that does not require one keeps both.
    const loose = await discoverModels({
      reference: { kind: "openai-compatible", baseUrl: "https://x.test/v1" },
      fetch: send,
    });
    expect(loose.models.map((model) => model.id)).toEqual([
      "kimi-for-coding",
      "no-window",
    ]);
  });

  it("reports a failure instead of pretending the provider serves nothing", async () => {
    const { send } = fakeFetch({ error: "nope" }, 401);
    const { models } = await buildModels([localProvider()], { fetch: send });
    const result = await models?.refresh({
      providers: ["local"],
      allowNetwork: true,
      force: true,
    });
    expect(result?.errors.size).toBe(1);
    // The models the config declared are still there: a failed refresh is not a wipe.
    expect(models?.getModel("local", "m1")).toBeDefined();
  });
});

describe("discovery on its own", () => {
  it("refuses a provider that does not publish a model list", async () => {
    // `deepseek`'s catalog entry discovers from the endpoint; the codex kind is the one that
    // serves a fixed list, so that is what "does not publish" means here.
    const result = await discoverModels({
      reference: {
        kind: "openai-codex",
        baseUrl: "https://chatgpt.com/backend-api",
      },
    });
    expect(result.models).toEqual([]);
    expect(result.error).toContain("does not publish");
  });

  it("says what went wrong rather than returning an empty list", async () => {
    const notJson = (async () =>
      new Response("hello", { status: 200 })) as unknown as typeof fetch;
    expect(
      (
        await discoverModels({
          reference: {
            kind: "openai-compatible",
            baseUrl: "https://x.test/v1",
          },
          fetch: notJson,
        })
      ).error,
    ).toContain("not JSON");
    const wrongShape = (async () =>
      new Response(JSON.stringify({ models: [] }), {
        status: 200,
      })) as unknown as typeof fetch;
    expect(
      (
        await discoverModels({
          reference: {
            kind: "openai-compatible",
            baseUrl: "https://x.test/v1",
          },
          fetch: wrongShape,
        })
      ).error,
    ).toContain("no data array");
  });
});

describe("every kind's request settings", () => {
  // The golden table: what each kind's model is sent with, as it was before the definition moved
  // into MODEL_SOURCES. A wrong field in an entry (compat, api, the session header, the thinking
  // off switch) fails here, and so does a kind added without a row.
  const GATEWAY = {
    supportsDeveloperRole: false,
    supportsStore: false,
    maxTokensField: "max_tokens",
  };
  const golden: Record<
    ProviderKind,
    {
      api?: string;
      compat?: object;
      sessionHeader?: string;
      off: string | null;
    }
  > = {
    eta: { compat: GATEWAY, off: "none" },
    "openai-codex": { off: "none" },
    deepseek: { off: "none" },
    "moonshot-cn": { off: "none" },
    "moonshot-global": { off: "none" },
    openrouter: { off: "none" },
    "kimi-coding": { off: "none" },
    "zai-coding-cn": { off: null },
    zai: { off: null },
    opencode: {
      compat: GATEWAY,
      sessionHeader: "x-opencode-session",
      off: "none",
    },
    "opencode-go": {
      compat: GATEWAY,
      sessionHeader: "x-opencode-session",
      off: "none",
    },
    commandcode: { compat: GATEWAY, off: "none" },
    "openai-compatible": { off: "none" },
    "openai-responses": { api: "openai-responses", off: "none" },
    "anthropic-messages": { api: "anthropic-messages", off: "disabled" },
  };

  // Every kind MODEL_SOURCES has, so a kind added without a row fails as its own case.
  it.each(Object.keys(MODEL_SOURCES))("%s", async (kind) => {
    const expected = golden[kind as ProviderKind];
    expect(expected, `no golden row for ${kind}`).toBeDefined();
    const provider = await buildProvider({
      id: "p",
      kind: kind as ProviderKind,
      baseUrl: "https://endpoint.test/v1",
      apiKey: "sk",
      // An id pi-ai does not know: a gateway's model falls back to its kind's settings.
      models: [
        {
          id: "eta-golden-model",
          reasoning: true,
          thinkingMode: "both",
          reasoningEfforts: ["low", "high"],
        },
      ],
    });
    const model = provider.getModels()[0] as unknown as Record<string, unknown>;
    expect(model.api).toBe(expected.api ?? "openai-completions");
    expect(model.compat).toEqual({
      ...expected.compat,
      supportsStrictMode: false,
    });
    expect(model.sessionHeader).toBe(expected.sessionHeader);
    expect(model.thinkingLevelMap).toMatchObject({
      off: expected.off,
      low: "low",
      high: "high",
      medium: null,
    });
  });
});
