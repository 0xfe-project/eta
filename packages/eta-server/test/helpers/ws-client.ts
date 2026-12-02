export const WS_OPEN = 1;

export interface ClientWebSocketMessageEvent {
  readonly data: unknown;
}

export interface ClientWebSocket {
  readonly readyState: number;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(
    type: "message",
    listener: (event: ClientWebSocketMessageEvent) => void,
  ): void;
  addEventListener(type: "close" | "error", listener: () => void): void;
}

type ClientWebSocketConstructor = new (
  url: string,
  options?: { headers?: Record<string, string> },
) => ClientWebSocket;

export function openClientWebSocket(
  url: string,
  options?: { headers?: Record<string, string> },
): ClientWebSocket {
  const Impl = (
    globalThis as unknown as { WebSocket: ClientWebSocketConstructor }
  ).WebSocket;
  return options === undefined ? new Impl(url) : new Impl(url, options);
}
