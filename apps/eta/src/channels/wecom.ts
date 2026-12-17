import type { DirectInput } from "./direct";
import type { connectDirect } from "./direct-network";
import { ChannelAuthError } from "./adapter";
import { openSocket } from "./direct-socket";

interface WeComFrame {
  cmd?: string;
  headers: { req_id: string };
  errcode?: number;
  body: {
    aibotid: string;
    msgid: string;
    chattype: string;
    msgtype: string;
    from: { userid: string };
    text: { content: string };
    event?: { eventtype: string };
  };
}

export async function openWeCom(
  input: DirectInput,
  connect: typeof connectDirect,
) {
  const account = input.accountId!;
  const subscribe = crypto.randomUUID();
  let ping: string | undefined;
  const pending = new Map<string, (accepted: boolean) => void>();
  return openSocket<WeComFrame>(
    "wecom",
    input,
    connect,
    "wss://openws.work.weixin.qq.com",
    (stream) => ({
      open() {
        stream.send({
          cmd: "aibot_subscribe",
          headers: { req_id: subscribe },
          body: { bot_id: account, secret: input.token },
        });
      },
      stop() {
        for (const finish of pending.values()) finish(false);
      },
      message({ cmd, headers: { req_id: id }, body, errcode }) {
        if (!id) return;
        if (!cmd) {
          if (id === subscribe) {
            if (errcode === -1) throw new Error("WeCom busy");
            if (errcode !== 0)
              throw new ChannelAuthError(
                "WeCom rejected the Bot ID or Secret. Check long connection mode.",
              );
            stream.ready();
            stream.heartbeat(30000, () => {
              if (ping) throw new Error("WeCom heartbeat timeout");
              ping = crypto.randomUUID();
              stream.send({ cmd: "ping", headers: { req_id: ping } });
            });
          } else if (id === ping && errcode === 0) ping = undefined;
          else pending.get(id)?.(errcode === 0);
          return;
        }
        if (
          cmd === "aibot_event_callback" &&
          body.event?.eventtype === "disconnected_event"
        )
          throw new ChannelAuthError(
            "WeCom bot connected elsewhere. Disconnect the other client first.",
          );
        if (
          cmd !== "aibot_msg_callback" ||
          body.aibotid !== account ||
          body.chattype !== "single" ||
          body.msgtype !== "text" ||
          body.from.userid === account
        )
          return;
        const expires = Date.now() + 86400000;
        stream.receive(body.msgid, body.from.userid, body.text.content, {
          available: () => Date.now() < expires,
          async send(content) {
            if (pending.has(id)) throw new Error("WeCom reply in progress");
            const ack = Promise.withResolvers<boolean>();
            const timer = setTimeout(() => ack.resolve(false), 10000);
            pending.set(id, ack.resolve);
            try {
              stream.send({
                cmd: "aibot_respond_msg",
                headers: { req_id: id },
                body: { msgtype: "markdown", markdown: { content } },
              });
              if (!(await ack.promise))
                throw new Error("WeCom reply unconfirmed");
            } finally {
              clearTimeout(timer);
              pending.delete(id);
            }
          },
        });
      },
    }),
  );
}
