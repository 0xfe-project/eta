import type {
  ClientWebSocket,
  ClientWebSocketConstructor,
} from "../../src/plugins/composio-triggers";
import { Buffer } from "node:buffer";

export interface FakeServerWebSocket<TData> {
  data: TData;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

export interface FakeWebSocketHandlers<TData> {
  open?(ws: FakeServerWebSocket<TData>): void;
  message?(ws: FakeServerWebSocket<TData>, message: string | Buffer): void;
  close?(ws: FakeServerWebSocket<TData>, code: number, reason: string): void;
}

/**
 * In-process WebSocket client+server pair so WebSocket tests work identically on Xmas.JS
 * (which has no client `WebSocket` constructor) and Bun.
 */
export function createFakeWebSocketHub<TData>(
  dataForUrl: (url: URL) => TData,
  handlers: FakeWebSocketHandlers<TData>,
): {
  WebSocket: ClientWebSocketConstructor;
} {
  class PairedClientWebSocket implements ClientWebSocket {
    readyState = 0;
    readonly #openListeners = new Set<() => void>();
    readonly #messageListeners = new Set<
      (event: { readonly data: unknown }) => void
    >();
    readonly #errorListeners = new Set<() => void>();
    readonly #closeListeners = new Set<
      (event: { readonly code: number }) => void
    >();
    readonly #serverPeer: FakeServerWebSocket<TData>;
    #closed = false;

    constructor(url: string) {
      const parsed = new URL(url);
      this.#serverPeer = {
        data: dataForUrl(parsed),
        send: (payload) => {
          if (this.#closed || this.readyState !== 1) return;
          const delivered =
            typeof payload === "string"
              ? payload
              : Buffer.from(
                  payload instanceof ArrayBuffer
                    ? new Uint8Array(payload)
                    : new Uint8Array(
                        payload.buffer,
                        payload.byteOffset,
                        payload.byteLength,
                      ),
                ).toString("utf8");
          queueMicrotask(() => {
            if (this.#closed) return;
            for (const fn of this.#messageListeners) {
              fn({ data: delivered });
            }
          });
        },
        close: (code = 1000, reason = "") => {
          this.#finishClose(code, reason);
        },
      };
      queueMicrotask(() => {
        if (this.#closed) return;
        this.readyState = 1;
        for (const fn of this.#openListeners) fn();
        handlers.open?.(this.#serverPeer);
      });
    }

    addEventListener(
      type: "open" | "message" | "error" | "close",
      listener: (...args: any[]) => void,
    ): void {
      if (type === "open") this.#openListeners.add(listener as () => void);
      else if (type === "message")
        this.#messageListeners.add(
          listener as (event: { readonly data: unknown }) => void,
        );
      else if (type === "error")
        this.#errorListeners.add(listener as () => void);
      else
        this.#closeListeners.add(
          listener as (event: { readonly code: number }) => void,
        );
    }

    send(data: string | ArrayBuffer | ArrayBufferView): void {
      if (this.readyState !== 1) throw new Error("WebSocket is not open");
      const msg =
        typeof data === "string"
          ? data
          : Buffer.from(
              data instanceof ArrayBuffer
                ? new Uint8Array(data)
                : new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
            );
      queueMicrotask(() => {
        if (this.#closed) return;
        handlers.message?.(this.#serverPeer, msg);
      });
    }

    close(code = 1000, reason = ""): void {
      this.#finishClose(code, reason);
    }

    #finishClose(code: number, reason: string): void {
      if (this.#closed) return;
      this.#closed = true;
      this.readyState = 3;
      queueMicrotask(() => {
        handlers.close?.(this.#serverPeer, code, reason);
        for (const fn of this.#closeListeners) fn({ code });
      });
    }
  }

  return { WebSocket: PairedClientWebSocket };
}
