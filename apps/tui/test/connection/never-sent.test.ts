import { describe, expect, it } from "vitest";
import { wireUrl } from "../../src/connection/address";
import { neverSent, Wire } from "../../src/connection/wire";
import { baseUrl, testHost } from "../support/host";
import { until } from "../support/temp";

const failureOf = (call: Promise<unknown>) =>
  call.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("a call that failed", () => {
  it("is known to have stayed here when there was no connection", async () => {
    const wire = new Wire({ url: "ws://127.0.0.1:9/ws" });
    const error = await failureOf(wire.call("agents", "create", {}));
    expect(neverSent(error)).toBe(true);
  });

  it("may have been done when it went out and the connection closed", async () => {
    const host = await testHost();
    const wire = new Wire({ url: wireUrl(baseUrl(host)) });
    wire.connect();
    await until(() => wire.store.getState().status === "open", 20_000, "hello");
    const failed = failureOf(wire.call("agents", "create", {}));
    wire.close();
    const error = await failed;
    expect(error).toMatchObject({ code: "disconnected" });
    expect(neverSent(error)).toBe(false);
  });
});
