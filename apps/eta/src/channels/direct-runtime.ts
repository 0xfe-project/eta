/** One isolated context per channel. Eta owns retries, permissions and command dispatch. */
import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { Context, Universal } from "@koishijs/core";
import { ChannelAuthError, ChannelTimeoutError } from "./adapter";
import {
  directConnectionError,
  FeishuConnectionError,
  KookConnectionError,
} from "./direct";
import {
  lineEndpoint,
  openCallback,
  whatsAppEndpoint,
} from "./direct-callback";
import { directInbox } from "./direct-inbox";
import { connectDirect, directHttp } from "./direct-network";
import { openMatrix } from "./matrix";
import {
  dingStream,
  feishuStream,
  kookStream,
  qqStream,
  slackStream,
} from "./satori-streams";
import { teamsEndpoint } from "./teams";
import { openWeCom } from "./wecom";

// The Satori plugins install a WsClient. Its default connect() retries independently and
// doesn't await async frame handlers. Let the reader observe those failures instead.
interface Stream {
  socket?: WebSocket;
  prepare: () => Promise<WebSocket>;
  accept: () => void | Promise<void>;
  connect: () => Promise<void>;
  _heartbeat?: ReturnType<typeof setInterval>;
  _ping?: ReturnType<typeof setTimeout>;
}
type Open = (
  input: DirectInput,
  connect: typeof connectDirect,
) => Promise<ChannelSession>;
const registry: Record<DirectPlatform, Open> = {
  feishu: streamReader("feishu", feishuStream),
  kook: streamReader("kook", kookStream),
  qq: streamReader("qq", qqStream),
  slack: streamReader("slack", slackStream),
  wecom: openWeCom,
  dingtalk: streamReader("dingtalk", dingStream),
  matrix: openMatrix,
  line: openCallback("line", lineEndpoint),
  whatsapp: openCallback("whatsapp", whatsAppEndpoint, true),
  teams: openCallback("teams", teamsEndpoint),
};
export async function openDirect(
  platform: DirectPlatform,
  input: DirectInput,
  connect = connectDirect,
) {
  return registry[platform](input, connect);
}
function streamReader(
  platform: Exclude<Parameters<typeof connectDirect>[0], "wecom">,
  create: typeof qqStream,
): Open {
  return async (input, connect) => {
    const spec = DIRECT_PLATFORMS[platform];
    const account = input.accountId!;
    const ctx = new Context();

    let stage: "gateway" | "handshake" | "hello" | "identity" | "stream" =
      "gateway";
    let helloTimer: ReturnType<typeof setTimeout> | undefined;
    let failure: Error | undefined;
    const inbox = directInbox(platform, input, () => failure, fail);
    let closed = false;
    let socket: WebSocket | undefined;
    const ready = Promise.withResolvers<void>();
    function fail(error?: unknown) {
      if (failure || closed) return;
      if (
        error instanceof ChannelAuthError ||
        error instanceof KookConnectionError ||
        error instanceof FeishuConnectionError
      )
        failure = error;
      else if (platform === "kook")
        failure = new KookConnectionError(
          stage,
          error instanceof ChannelTimeoutError,
        );
      else if (platform === "feishu")
        failure = new FeishuConnectionError(stage, error);
      else
        failure = directConnectionError(
          spec.name,
          stage === "stream" ? "connection interrupted" : "connection failed",
          error,
        );
      ready.resolve();
    }
    ctx.set("http", directHttp(platform, input, ws, fail));
    const driver = create({
      ctx,
      account,
      secret: input.token,
      press: inbox.press,
      command: inbox.command,
      input,
      closed: () => closed,
      connected: () => !!socket,
      onHello() {
        clearTimeout(helloTimer);
        stage = "identity";
      },
      fail,
    });
    const { bot } = driver;
    inbox.connect(driver.bind, driver.push);
    inbox.profiles(driver.lookup);
    async function ws(url: string, headers: Record<string, string>) {
      if (failure) throw failure;
      stage = "handshake";
      const raw = await connect(platform, url, headers, input);
      if (closed) {
        raw.close();
        throw new Error("Stopped");
      }
      socket = raw;
      raw.binaryType = "arraybuffer";
      raw.addEventListener("close", (event) => {
        fail(driver.disconnect?.(event.code));
      });
      raw.addEventListener("error", fail);
      return raw;
    }
    // Adapter debug output can contain complete events, access tokens and signed URLs.
    bot.logger = Object.assign(Object.create(bot.logger), { level: 0 });
    const stream = bot.adapter as unknown as Stream;
    function clearTimers() {
      driver.clear?.();
      clearTimeout(stream._ping);
      clearInterval(stream._heartbeat);
    }
    function close() {
      if (closed) return;
      fail();
      closed = true;
      input.signal?.removeEventListener("abort", close);
      clearTimers();
      socket?.close();
      if (driver.beforeStop) void driver.beforeStop().finally(() => ctx.stop());
      else void ctx.stop();
    }
    stream.connect = async () => {
      try {
        const raw = await stream.prepare();
        raw.addEventListener("open", () => {
          if (closed) return;
          if (platform === "kook") {
            stage = "hello";
            // KOOK requires a HELLO within six seconds of opening the socket.
            helloTimer = setTimeout(timeout, 6000);
          }
          // Forward just the socket methods the adapters consume, catching async decoder errors.
          stream.socket = {
            send: (data: string) => raw.send(driver.outgoing?.(data) ?? data),
            close: raw.close.bind(raw),
            addEventListener(
              type: string,
              listener: (event: Event) => Promise<void>,
            ) {
              raw.addEventListener(type, (event) => {
                if (closed) return;
                void Promise.resolve()
                  .then(() => {
                    if (type !== "message") return listener(event);
                    const frame = driver.frame
                      ? driver.frame(event as MessageEvent, raw)
                      : event;
                    if (frame) return listener(frame);
                  })
                  .catch(fail)
                  .finally(() => {
                    if (closed) clearTimers();
                  });
              });
            },
          } as WebSocket;
          void Promise.resolve()
            .then(() => stream.accept())
            .then(() => {
              if (driver.readyOnAccept) ready.resolve();
            })
            .catch(fail)
            .finally(() => {
              if (closed) clearTimers();
            });
        });
      } catch (error) {
        fail(error);
      }
    };
    ctx.on("bot-status-updated", () => {
      if (bot.status !== Universal.Status.ONLINE) return;
      try {
        if (!driver.readyOnAccept && (driver.online?.() ?? true))
          ready.resolve();
      } catch (error) {
        fail(error);
      }
    });
    // Stop the framework's command middleware. Only ChannelService may act on a message.
    ctx.middleware(() => {}, true);
    ctx.on("message-created", (session) => {
      if (
        closed ||
        failure ||
        !session.isDirect ||
        !session.messageId ||
        !session.channelId ||
        !session.userId ||
        session.userId === bot.selfId
      )
        return;
      const senderId = session.userId;
      if (!spec.sender.test(senderId)) return;
      const message = driver.parse(session, senderId, session.messageId);
      if (message)
        inbox.receive(
          message.id ?? session.messageId,
          senderId,
          message.text,
          session.event.user?.name,
          message.route,
          message.files,
          session.event.user?.avatar,
          message.transcript,
        );
    });
    function timeout() {
      fail(new ChannelTimeoutError("Connection timed out"));
    }
    const deadline = setTimeout(timeout, 30000);
    input.signal?.addEventListener("abort", close, { once: true });
    try {
      input.signal?.throwIfAborted();
      await ctx.start();
      await ready.promise;
      if (failure) throw failure;
      if (!bot.selfId) throw new Error("Missing bot identity");
      stage = "stream";
    } catch (error) {
      close();
      throw error;
    } finally {
      clearTimeout(helloTimer);
      clearTimeout(deadline);
    }
    return { close, ...inbox.session, ...inbox.routed };
  };
}
