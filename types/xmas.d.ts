/// <reference path="../node_modules/bun-types/sqlite.d.ts" />
/**
 * The modules the Xmas.JS runtime builds in, as this repository uses them.
 *
 * Xmas.JS ships no declarations. Where a module is a port of a Bun API it is declared as that API
 * (bun-types is already a dependency of every workspace); the rest is written from the runtime's own
 * sources (`runtime/js/*.js` in 0xfe-project/Xmas.JS), and only as far as eta calls them.
 */

/** jest/vitest-shaped: the tests were written against vitest, and xmas:test runs them as written. */
declare module "xmas:test" {
  export {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    expectTypeOf,
    it,
    onTestFinished,
    test,
    vi,
  } from "vitest";
}

declare module "xmas:sqlite" {
  export * from "bun:sqlite";
}

declare module "xmas:image" {
  export const Image: typeof import("bun").Image;
  export type Image = import("bun").Image;
}

declare module "xmas:semver" {
  /** -1, 0 or 1, as `Bun.semver.order`. */
  export function order(a: string, b: string): -1 | 0 | 1;
}

/** Bun.serve's shape: the handler gets the same second argument (upgrade, requestIP), and the
 *  websocket handlers the same raw socket. Under `xmas serve` the listener is the runtime's. */
declare module "xmas:server" {
  export const serve: typeof import("bun").serve;
}

declare module "xmas:shell" {
  interface ProcessOutput {
    readonly stdout: string;
    readonly stderr: string;
    readonly exitCode: number | null;
    readonly ok: boolean;
  }
  interface ProcessPromise extends Promise<ProcessOutput> {
    readonly cmd: string;
    readonly signal?: AbortSignal;
    nothrow(): ProcessPromise;
    quiet(): ProcessPromise;
    timeout(duration: string | number): ProcessPromise;
    kill(signal?: string | number): Promise<void>;
  }
  interface Shell {
    (pieces: TemplateStringsArray, ...args: unknown[]): ProcessPromise;
    (options: Record<string, unknown>): Shell;
    quote?: (arg: string) => string;
    shell?: string | boolean;
    prefix?: string;
    env?: Record<string, string | undefined>;
    kill(pid: number | string, signal?: string | number): Promise<void>;
  }
  export const $: Shell;
  export function quote(arg: string): string;
}

declare module "xmas:realm" {
  /** A linker's answer: source text, a values namespace, or a module already in the table. */
  type Mount =
    | { source: string; identifier?: string }
    | { values: Record<string, unknown>; identifier?: string }
    | { module: string };
  interface Realm {
    readonly name: string;
    readonly killed: boolean;
    evaluate(
      source: string,
      options?: {
        identifier?: string;
        linker?: (
          specifier: string,
          from: string,
        ) => Mount | undefined | Promise<Mount | undefined>;
      },
    ): Promise<{ value: unknown; identifier: string }>;
    eval(
      expression: string,
      options?: { identifier?: string },
    ): Promise<unknown>;
    parses(source: string, options?: { identifier?: string }): boolean;
    provide(specifier: string, exports: Record<string, unknown>): void;
    source(text: string, identifier?: string): Mount;
    values(exports: Record<string, unknown>, identifier?: string): Mount;
    named(name: string): Mount;
    kill(): void;
  }
  export function createRealm(options?: { name?: string }): Realm;
}

/** WinterTC sockets: `connect` as cloudflare:sockets spells it, plus `listen`. Plain TCP or a pipe. */
declare module "sockets" {
  type Address = { path: string } | { hostname: string; port: number };
  interface Options {
    secureTransport?: "off";
  }
  interface Socket {
    readonly readable: ReadableStream<Uint8Array>;
    readonly writable: WritableStream<Uint8Array>;
    readonly opened: Promise<{ remoteAddress?: string; localAddress?: string }>;
    readonly closed: Promise<void>;
    close(): Promise<void>;
  }
  interface Connection {
    readonly readable: ReadableStream<Uint8Array>;
    readonly writable: WritableStream<Uint8Array>;
    readonly remoteAddress?: string;
    readonly localAddress?: string;
    close(): Promise<void>;
  }
  interface Listener {
    /** The next connection; null once the listener is closed. */
    accept(): Promise<Connection | null>;
    readonly opened: Promise<{ localAddress: string; localPort?: number }>;
    readonly closed: Promise<void>;
    close(): Promise<void>;
  }
  export function connect(address: Address, options?: Options): Socket;
  export function listen(address: Address, options?: Options): Listener;
}
