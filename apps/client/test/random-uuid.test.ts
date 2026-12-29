import { describe, expect, test } from "nsh/test";
import { randomUUID } from "../src/shared/random-uuid";

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("randomUUID", () => {
  test("is a v4 UUID: lowercase hex in the usual groups, version 4, variant 1", () => {
    expect(randomUUID()).toMatch(UUID_V4);
  });

  test("does not repeat", () => {
    const ids = new Set(Array.from({ length: 2000 }, randomUUID));
    expect(ids.size).toBe(2000);
  });

  test("asks crypto for its bytes and nothing else", () => {
    const real = globalThis.crypto;
    const asked: string[] = [];
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      writable: true,
      value: {
        getRandomValues: (array: Uint8Array) => {
          asked.push("getRandomValues");
          return real.getRandomValues(array);
        },
        randomUUID: () => {
          asked.push("randomUUID");
          return real.randomUUID();
        },
      },
    });
    try {
      expect(randomUUID()).toMatch(UUID_V4);
      expect(asked).toEqual(["getRandomValues"]);
    } finally {
      Object.defineProperty(globalThis, "crypto", {
        configurable: true,
        writable: true,
        value: real,
      });
    }
  });

  test("still works where crypto.randomUUID is nsh's stand-in that calls itself", () => {
    // A page that is not a secure context (plain HTTP on an address other than localhost) has
    // no `randomUUID`; nsh's web realm installs one that delegates to `crypto.randomUUID` of
    // the same object, so it recurses until the stack is full. That is what made every send
    // fail before it left the composer.
    const real = globalThis.crypto;
    const standIn = (): string => standIn();
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      writable: true,
      value: {
        getRandomValues: (array: Uint8Array) => real.getRandomValues(array),
        randomUUID: standIn,
      },
    });
    try {
      expect(typeof crypto.randomUUID).toBe("function");
      expect(() => crypto.randomUUID()).toThrow();
      expect(randomUUID()).toMatch(UUID_V4);
    } finally {
      Object.defineProperty(globalThis, "crypto", {
        configurable: true,
        writable: true,
        value: real,
      });
    }
  });
});
