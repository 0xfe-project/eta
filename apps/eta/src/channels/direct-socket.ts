import type { ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import type { Files } from "./direct-files";
import type { directInbox as Inbox, Route } from "./direct-inbox";
import type { connectDirect } from "./direct-network";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { ChannelAuthError } from "./adapter";
import { directConnectionError } from "./direct";
import { directInbox } from "./direct-inbox";

interface Stream {
  press: ReturnType<typeof Inbox>["press"];
  connect: ReturnType<typeof Inbox>["connect"];
  send: (frame: unknown) => void;
  ready: () => void;
  receive: (
    id: string,
    sender: string,
    text: string,
    route: Route,
    files?: Files,
    transcript?: boolean,
  ) => void;
  heartbeat: (interval: number, beat: () => void) => void;
}

/** One socket per reader. Never put socket URLs, platform errors or credentials in a view. */
export async function openSocket<Frame>(
  platform: Parameters<typeof connectDirect>[0],
  input: DirectInput,
  connect: typeof connectDirect,
  url: string,
  protocol: (stream: Stream) => {
    open?: () => void;
    message: (frame: Frame) => void;
    closed?: (code: number) => Error | undefined;
    stop?: () => void;
  },
): Promise<ChannelSession> {
  const spec = DIRECT_PLATFORMS[platform];
  let socket: WebSocket;
  try {
    socket = await connect(platform, url, {}, input);
  } catch (error) {
    throw directConnectionError(spec.name, "connection failed", error);
  }
  const ready = Promise.withResolvers<void>();
  let failure: Error | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let connected = false;
  const inbox = directInbox(platform, input, () => failure, fail);
  const handler = protocol({
    connect: inbox.connect,
    press: inbox.press,
    send(frame) {
      socket.send(JSON.stringify(frame));
    },
    ready() {
      connected = true;
      ready.resolve();
    },
    heartbeat(interval, beat) {
      clearInterval(timer);
      timer = setInterval(guard, interval, beat);
    },
    receive(id, sender, text, route, files, transcript) {
      if (!connected || typeof sender !== "string" || !spec.sender.test(sender))
        return;
      inbox.receive(
        id,
        sender,
        text,
        sender,
        route,
        files,
        undefined,
        transcript,
      );
    },
  });
  function fail(error?: unknown) {
    if (failure) return;
    failure =
      error instanceof ChannelAuthError
        ? error
        : directConnectionError(spec.name, "connection failed", error);
    ready.resolve();
    clearInterval(timer);
    input.signal?.removeEventListener("abort", fail);
    handler.stop?.();
    socket.close();
  }
  function guard(run: () => void) {
    if (failure) return;
    try {
      run();
    } catch (error) {
      fail(error);
    }
  }
  socket.addEventListener("open", () => guard(() => handler.open?.()));
  socket.addEventListener("message", (event) =>
    guard(() => handler.message(JSON.parse(event.data))),
  );
  socket.addEventListener("error", fail);
  socket.addEventListener("close", (event) =>
    fail(handler.closed?.(event.code)),
  );
  const deadline = setTimeout(fail, 30000);
  input.signal?.addEventListener("abort", fail, { once: true });
  if (input.signal?.aborted) fail();
  await ready.promise;
  clearTimeout(deadline);
  if (failure) throw failure;
  return {
    ...inbox.session,
    close: fail,
    ...inbox.routed,
  };
}
