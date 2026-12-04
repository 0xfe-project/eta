import type {
  AccountModel,
  Completion,
  GenerationRequest,
  ModelCatalog,
  ToolCall,
} from "./types.ts";
import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { publicFailure } from "./qoder-wire.ts";
import { isRecord } from "./types.ts";

const MAX_BODY = 16 * 1024 * 1024;
const MAX_CONCURRENT = 4;
const MODEL_CHECK_MS = 20_000; // Eta's provider check gives up after 30 seconds.
const OPTIONS = new Set([
  "model",
  "messages",
  "tools",
  "stream",
  "stream_options",
  "store",
  "n",
  "tool_choice",
  "parallel_tool_calls",
  "max_tokens",
  "max_completion_tokens",
]);
const isArray: (value: unknown) => value is unknown[] = Array.isArray;

function errorResponse(status: number, code: string, message: string) {
  const type =
    status === 402
      ? "billing_error"
      : status === 401
        ? "authentication_error"
        : status === 429
          ? "rate_limit_error"
          : status >= 500
            ? "server_error"
            : "invalid_request_error";
  return Response.json(
    { error: { type, code, message } },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

function providerError(error: unknown) {
  // The provider may have stderr, prompts or auth data in an exception. Only expose known codes.
  const response = errorResponse(
    ...publicFailure(isRecord(error) ? error.code : undefined),
  );
  // A failed generation may have been billed. Do not let an OpenAI transport retry the POST.
  // Eta's higher-level retry/repair policy is independent of this header.
  response.headers.set("x-should-retry", "false");
  return response;
}

interface ChatRequest {
  request: GenerationRequest;
  stream: boolean;
  includeUsage: boolean;
}

function validate(
  body: unknown,
  models: AccountModel[],
  signal: AbortSignal,
): ChatRequest | Response {
  const invalid = (message: string) =>
    errorResponse(400, "invalid_request", message);
  if (!isRecord(body)) return invalid("Expected a JSON object.");
  if (
    typeof body.model !== "string" ||
    !models.some((m) => m.id === body.model)
  )
    return errorResponse(
      404,
      "model_not_found",
      "This model is not in the signed-in Qoder account's catalog.",
    );
  if (!isArray(body.messages) || body.messages.length === 0)
    return invalid("Expected a non-empty messages array.");
  if (Object.keys(body).some((key) => !OPTIONS.has(key)))
    return invalid("Unsupported chat completion option.");
  if (
    (body.n !== undefined && body.n !== 1) ||
    (body.store !== undefined && body.store !== false)
  ) {
    return invalid("Only one non-stored completion is supported.");
  }
  if (
    (body.tool_choice !== undefined && body.tool_choice !== "auto") ||
    (body.parallel_tool_calls !== undefined &&
      body.parallel_tool_calls !== true)
  ) {
    return invalid("Only automatic tool selection is supported.");
  }
  if (body.stream !== undefined && typeof body.stream !== "boolean")
    return invalid("stream must be a boolean.");
  if (
    body.stream_options !== undefined &&
    (body.stream !== true ||
      !isRecord(body.stream_options) ||
      Object.keys(body.stream_options).some((key) => key !== "include_usage") ||
      (body.stream_options.include_usage !== undefined &&
        typeof body.stream_options.include_usage !== "boolean"))
  ) {
    return invalid(
      "Only stream_options.include_usage is supported, and only for streaming.",
    );
  }
  if (body.max_tokens !== undefined && body.max_completion_tokens !== undefined)
    return invalid("Specify only one token limit.");
  const maxTokens =
    body.max_tokens !== undefined
      ? body.max_tokens
      : body.max_completion_tokens;
  if (
    maxTokens !== undefined &&
    (typeof maxTokens !== "number" ||
      !Number.isSafeInteger(maxTokens) ||
      maxTokens <= 0 ||
      maxTokens > 0x7fffffff)
  ) {
    return invalid("The output token limit must be a positive 32-bit integer.");
  }
  if (
    body.tools !== undefined &&
    (!isArray(body.tools) ||
      body.tools.some(
        (tool) =>
          !isRecord(tool) ||
          tool.type !== "function" ||
          !isRecord(tool.function) ||
          (tool.function.strict !== undefined &&
            tool.function.strict !== false),
      ))
  ) {
    return invalid("Only non-strict function tools are supported.");
  }
  for (const msg of body.messages) {
    if (
      !isRecord(msg) ||
      msg.function_call !== undefined ||
      msg.audio !== undefined
    ) {
      return invalid("Unsupported message or legacy function call.");
    }
    if (
      isArray(msg.content) &&
      msg.content.some(
        (part) =>
          isRecord(part) &&
          part.type === "image_url" &&
          isRecord(part.image_url) &&
          part.image_url.detail !== undefined &&
          part.image_url.detail !== "auto",
      )
    ) {
      return invalid("Image detail selection is not supported.");
    }
  }
  return {
    request: {
      model: body.model,
      messages: body.messages,
      tools: body.tools ?? [],
      signal,
      ...(maxTokens !== undefined && { maxTokens }),
    },
    stream: body.stream === true,
    includeUsage: body.stream_options?.include_usage === true,
  };
}

interface StreamChoice {
  index: number;
  delta: {
    role?: "assistant";
    content?: string;
    tool_calls?: (ToolCall & { index: number })[];
  };
  finish_reason: Completion["finish_reason"] | null;
}

function completionResponse(
  result: Completion,
  model: string,
  streaming: boolean,
  includeUsage: boolean,
) {
  const meta = {
    id: `chatcmpl-${crypto.randomUUID()}`,
    created: Math.floor(Date.now() / 1000),
    model,
  };
  const { content, tool_calls, finish_reason, usage } = result;
  if (!streaming) {
    const message = {
      role: "assistant",
      content,
      ...(tool_calls && { tool_calls }),
    };
    return Response.json(
      {
        ...meta,
        object: "chat.completion",
        choices: [{ index: 0, message, finish_reason }],
        ...(usage && { usage }),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const frame = (choices: StreamChoice[], usageField?: Completion["usage"]) =>
    `data: ${JSON.stringify({
      ...meta,
      object: "chat.completion.chunk",
      choices,
      ...(includeUsage && { usage: usageField ?? null }),
    })}\n\n`;
  const delta = (
    value: StreamChoice["delta"],
    reason: StreamChoice["finish_reason"] = null,
  ) => frame([{ index: 0, delta: value, finish_reason: reason }]);
  return new Response(
    async function* () {
      yield delta({ role: "assistant" });
      if (content !== null && content.length > 0) yield delta({ content });
      if (tool_calls?.length)
        yield delta({
          tool_calls: tool_calls.map((call, index) => ({ index, ...call })),
        });
      yield delta({}, finish_reason);
      if (includeUsage && usage) yield frame([], usage);
      yield "data: [DONE]\n\n";
    },
    {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

export interface BridgeOptions {
  port?: number;
  token: string;
  complete: (request: GenerationRequest) => Promise<Completion>;
  catalog: ModelCatalog;
}

export function startBridge({
  port = 0,
  token,
  complete,
  catalog,
}: BridgeOptions) {
  if (typeof token !== "string" || !/^[\w.~+/=-]+$/.test(token))
    throw new Error("A local bearer token is required.");
  if (typeof complete !== "function")
    throw new TypeError("A completion provider is required.");
  const expected = Buffer.from(`Bearer ${token}`);
  let active = 0;
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    development: false,
    maxRequestBodySize: MAX_BODY,
    error: () =>
      errorResponse(
        500,
        "internal_error",
        "The bridge could not handle the request.",
      ),
    async fetch(req, server) {
      const auth = Buffer.from(req.headers.get("Authorization") ?? "");
      if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
        return errorResponse(
          401,
          "invalid_bridge_token",
          "A valid local bridge bearer token is required.",
        );
      }
      const path = new URL(req.url).pathname;
      if (req.method === "GET" && path === "/v1/models") {
        server.timeout(req, 0);
        try {
          const models = await catalog.refresh(
            AbortSignal.any([req.signal, AbortSignal.timeout(MODEL_CHECK_MS)]),
          );
          return Response.json(
            {
              object: "list",
              data: models.map((m) => ({
                id: m.id,
                name: m.name,
                object: "model",
                created: 0,
                owned_by: "qoder",
                input_modalities: m.input,
                context_window: m.contextWindow,
                max_output_tokens: m.maxTokens,
              })),
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return errorResponse(
            503,
            "catalog_unavailable",
            "Could not synchronize the signed-in Qoder account's model list.",
          );
        }
      }
      if (req.method !== "POST" || path !== "/v1/chat/completions")
        return errorResponse(404, "not_found", "Unknown endpoint.");
      if (
        req.headers
          .get("Content-Type")
          ?.split(";", 1)[0]
          .trim()
          .toLowerCase() !== "application/json"
      ) {
        return errorResponse(
          415,
          "unsupported_media_type",
          "Use application/json.",
        );
      }
      if (Number(req.headers.get("Content-Length")) > MAX_BODY)
        return errorResponse(
          413,
          "body_too_large",
          "Request body is too large.",
        );
      if (active >= MAX_CONCURRENT)
        return errorResponse(
          429,
          "bridge_busy",
          "The bridge is at its concurrency limit.",
        );
      active++;
      try {
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return errorResponse(
            400,
            "invalid_json",
            "Invalid JSON request body.",
          );
        }
        const chat = validate(body, catalog.current(), req.signal);
        if (chat instanceof Response) return chat;
        // Keep the normal idle limit on body reads. Once acquired, the CLI owns its deadline;
        // a disconnected client still cancels it through the native request signal.
        server.timeout(req, 0);
        const result = await complete(chat.request);
        // Only open a successful stream after generation succeeds. Errors are proper HTTP errors,
        // not a truncated SSE stream that clients could mistake for a completed assistant turn.
        return completionResponse(
          result,
          chat.request.model,
          chat.stream,
          chat.includeUsage,
        );
      } catch (error) {
        return providerError(error);
      } finally {
        active--;
      }
    },
  });
}
