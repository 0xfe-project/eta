/**
 * JSON-RPC error formatting (`process.ts`): include structured `RequestError.data` details so
 * generic messages like `"Internal error"` carry the agent's real reason.
 */
import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import { isAuthError } from "../src/delegate";
import { messageOf } from "../src/process";

describe("messageOf", () => {
  it("appends string, message/details object, and structured JSON-RPC error data", () => {
    expect(
      messageOf(
        new acp.RequestError(
          -32603,
          "Internal error",
          "login changed; please retry",
        ),
      ),
    ).toBe("Internal error: login changed; please retry");

    expect(
      messageOf(
        new acp.RequestError(-32603, "Internal error", {
          message: "upgrade required",
          code: 1005,
        }),
      ),
    ).toBe("Internal error: upgrade required");

    expect(
      messageOf(
        new acp.RequestError(-32603, "Internal error", {
          details: "upstream 502",
        }),
      ),
    ).toBe("Internal error: upstream 502");

    expect(messageOf(acp.RequestError.sessionNotFound("s-1"))).toBe(
      'Resource not found: {"sessionId":"s-1"}',
    );
  });

  it("omits empty, null, duplicate, or unserializable data and truncates oversized payloads", () => {
    expect(messageOf(new acp.RequestError(-32603, "Internal error", {}))).toBe(
      "Internal error",
    );
    expect(
      messageOf(new acp.RequestError(-32603, "Internal error", "   ")),
    ).toBe("Internal error");
    expect(
      messageOf(new acp.RequestError(-32603, "boom: already here", "boom")),
    ).toBe("boom: already here");

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(messageOf({ message: "Internal error", data: circular })).toBe(
      "Internal error",
    );

    const long = "x".repeat(600);
    const formatted = messageOf(
      new acp.RequestError(-32603, "Internal error", long),
    );
    expect(formatted.startsWith("Internal error: ")).toBe(true);
    expect(formatted.endsWith("…")).toBe(true);
    expect(formatted.length).toBe("Internal error: ".length + 500);
  });

  it("lets isAuthError detect auth reasons carried in RequestError.data", () => {
    expect(
      isAuthError(
        new acp.RequestError(-32603, "Internal error", {
          message: "API key missing",
        }),
      ),
    ).toBe(true);
  });
});
