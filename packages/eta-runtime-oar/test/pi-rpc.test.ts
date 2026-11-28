/**
 * Pi running as a native RPC process, and how a host asks for it.
 *
 * What these pin: the environment says when Pi runs as its own process (and which CLI), the
 * registry that comes of it runs Pi there and leaves the other runtimes alone, and a runtime that
 * owns its own command line is given no arguments to it.
 */
import { createRuntimeRegistry, defaultRuntimes } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { describe, expect, it } from "vitest";
import {
  hostOf,
  PI_RPC_ARGS_ENV,
  PI_RPC_COMMAND_ENV,
  PI_RPC_ENV,
  piRpcOptions,
  registryWithPiRpc,
} from "../src/pi-rpc";

describe("what the environment says about Pi's process", () => {
  it("says nothing when it says nothing", () => {
    expect(piRpcOptions({})).toBeUndefined();
    expect(piRpcOptions({ [PI_RPC_ENV]: "0" })).toBeUndefined();
    expect(piRpcOptions({ [PI_RPC_ENV]: "no" })).toBeUndefined();
  });

  it("asks for the RPC process with its bundled entry", () => {
    expect(piRpcOptions({ [PI_RPC_ENV]: "1" })).toEqual({});
    expect(piRpcOptions({ [PI_RPC_ENV]: "true" })).toEqual({});
  });

  it("names the Pi CLI to run, which says it by itself", () => {
    expect(piRpcOptions({ [PI_RPC_COMMAND_ENV]: "/opt/pi" })).toEqual({
      command: "/opt/pi",
    });
    expect(piRpcOptions({ [PI_RPC_COMMAND_ENV]: "  /opt/pi  " })).toEqual({
      command: "/opt/pi",
    });
  });

  it("takes the arguments before that CLI", () => {
    expect(
      piRpcOptions({
        [PI_RPC_COMMAND_ENV]: "/opt/host",
        [PI_RPC_ARGS_ENV]: "pi --mode rpc",
      }),
    ).toEqual({ command: "/opt/host", args: ["pi", "--mode", "rpc"] });
  });

  it("refuses arguments without a CLI of their own", () => {
    expect(() => piRpcOptions({ [PI_RPC_ARGS_ENV]: "pi" })).toThrow(
      /ETA_PI_RPC_ARGS/,
    );
  });
});

describe("the registry Pi runs in", () => {
  it("runs Pi in its own process and leaves the other runtimes alone", () => {
    const registry = registryWithPiRpc(defaultRuntimes, { command: "/opt/pi" });
    expect(registry.require("pi").execution).toBe("process");
    expect(registry.require("pi").minVersion).toBe("1.4.0");
    expect(registry.list().map((runtime) => runtime.id)).toContain("claude");
    expect(registry.list()).toHaveLength(defaultRuntimes.list().length);
  });

  it("runs Pi in this process when nothing asks otherwise", () => {
    expect(registryWithPiRpc(defaultRuntimes, undefined)).toBe(defaultRuntimes);
    expect(registryWithPiRpc(defaultRuntimes, null)).toBe(defaultRuntimes);
    expect(defaultRuntimes.require("pi").execution).toBe("in_process");
  });

  it("leaves a registry that has no Pi of its own alone", () => {
    const own = createRuntimeRegistry([
      scriptedRuntime({ id: "claude", turn: () => undefined }),
    ]);
    expect(registryWithPiRpc(own, { command: "/opt/pi" })).toBe(own);
  });

  it("keeps Pi in this process where the bundled entry does not start", () => {
    // OAR's bundled entry starts with the host's own executable: on Bun it does not start.
    const registry = registryWithPiRpc(defaultRuntimes, {}, { bun: true });
    expect(registry.require("pi").execution).toBe("in_process");
    expect(
      registryWithPiRpc(defaultRuntimes, {}, { bun: false }).require("pi")
        .execution,
    ).toBe("process");
  });
});

describe("the host this runs on", () => {
  it("is Bun where the bundled Pi entry does not start", () => {
    expect(hostOf({ bun: "1.4.5" }).bun).toBe(true);
    expect(hostOf({ node: "24.0.0" }).bun).toBe(false);
  });
});
