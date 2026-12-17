import type { DirectInput } from "./direct";
import type { connectDirect } from "./direct-network";
import { Buffer } from "node:buffer";
import { createDecipheriv } from "node:crypto";
import { ChannelAuthError } from "./adapter";

import { media } from "./direct-files";
import { escapeMarkup } from "./direct-inbox";
import { openSocket } from "./direct-socket";
interface Resource {
  url: string;
  aeskey: string;
  filename?: string;
}
interface Ack {
  upload_id?: string;
  media_id?: string;
}
interface WeComFrame {
  cmd?: string;
  headers: { req_id: string };
  errcode?: number;
  body: Ack & {
    file?: Resource;
    image?: Resource;
    aibotid: string;
    msgid: string;
    chattype: string;
    msgtype: string;
    from: { userid: string };
    text: { content: string };
    voice?: { content: string };
    event?: { eventtype: string; template_card_event?: { event_key: string } };
  };
}

export async function openWeCom(
  input: DirectInput,
  connect: typeof connectDirect,
) {
  const account = input.accountId!;
  const subscribe = crypto.randomUUID();
  let ping: string | undefined;
  const pending = new Map<string, (accepted: Ack | undefined) => void>();
  return openSocket<WeComFrame>(
    "wecom",
    input,
    connect,
    "wss://openws.work.weixin.qq.com",
    (stream) => {
      async function request(
        cmd: string,
        body: object,
        id: string = crypto.randomUUID(),
      ) {
        if (pending.has(id)) throw new Error("WeCom request in progress");
        const ack = Promise.withResolvers<Ack | undefined>();
        const timer = setTimeout(() => ack.resolve(undefined), 10000);
        pending.set(id, ack.resolve);
        try {
          stream.send({ cmd, headers: { req_id: id }, body });
          const response = await ack.promise;
          if (!response) throw new Error("WeCom reply unconfirmed");
          return response;
        } finally {
          clearTimeout(timer);
          pending.delete(id);
        }
      }
      stream.connect((sender, id, route) => {
        async function post(body: object) {
          if (id && Date.now() < route.expires!)
            await request("aibot_respond_msg", body, route.thread);
          else await request("aibot_send_msg", { chatid: sender, ...body });
        }
        const send = (content: string) =>
          post({ msgtype: "markdown", markdown: { content } });
        return {
          available: () => true,
          // Long connections have no text frame. Retry rejected formatting as literal Markdown.
          rich: (text) => send(escapeMarkup(text)),
          send: (text) => send(escapeMarkup(text).replaceAll("**", "\\*\\*")),
          card: (text, buttons) =>
            post({
              msgtype: "template_card",
              template_card: {
                card_type: "button_interaction",
                task_id: crypto.randomUUID(),
                main_title: { title: "Eta", desc: text },
                button_list: buttons.map((b) => ({
                  text: b.label,
                  key: b.data,
                  style: 1,
                })),
              },
            }),
          async file(file, caption) {
            const type = file.contentType.startsWith("image/")
              ? "image"
              : "file";
            const size = file.bytes.length;
            const chunk = 512 * 1024;
            if (size < 5 || size > (type === "image" ? 10 : 20) * 1024 * 1024)
              throw new Error("WeCom file size");
            const { upload_id } = await request("aibot_upload_media_init", {
              type,
              filename: file.name,
              total_size: size,
              total_chunks: Math.ceil(size / chunk),
            });
            if (!upload_id) throw new Error("WeCom upload failed");
            for (let i = 0; i < size; i += chunk)
              await request("aibot_upload_media_chunk", {
                upload_id,
                chunk_index: i / chunk,
                base64_data: Buffer.from(
                  file.bytes.subarray(i, i + chunk),
                ).toString("base64"),
              });
            const { media_id } = await request("aibot_upload_media_finish", {
              upload_id,
            });
            if (!media_id) throw new Error("WeCom media unavailable");
            await post({ msgtype: type, [type]: { media_id } });
            if (caption) await send(caption);
          },
        };
      });
      return {
        open() {
          stream.send({
            cmd: "aibot_subscribe",
            headers: { req_id: subscribe },
            body: { bot_id: account, secret: input.token },
          });
        },
        stop() {
          for (const finish of pending.values()) finish(undefined);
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
            else pending.get(id)?.(errcode === 0 ? (body ?? {}) : undefined);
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
            cmd === "aibot_event_callback" &&
            body.aibotid === account &&
            body.chattype === "single" &&
            body.event?.eventtype === "template_card_event"
          ) {
            stream.press(
              body.from.userid,
              body.event.template_card_event?.event_key,
            );
            return;
          }
          if (
            cmd !== "aibot_msg_callback" ||
            body.aibotid !== account ||
            body.chattype !== "single" ||
            !["text", "image", "file", "voice"].includes(body.msgtype) ||
            body.from.userid === account
          )
            return;
          const resource =
            body.msgtype === "image"
              ? body.image
              : body.msgtype === "file"
                ? body.file
                : undefined;
          const files = resource
            ? [
                async (limit: number) => {
                  const encrypted = await media(
                    input.http,
                    /(^|\.)(qq\.com|wecom\.work|qpic\.cn)$/,
                    () => resource.url,
                    resource.filename ?? "",
                  )(limit + 32);
                  const key = Buffer.from(resource.aeskey, "base64");
                  const cipher = createDecipheriv(
                    "aes-256-cbc",
                    key,
                    key.subarray(0, 16),
                  );
                  cipher.setAutoPadding(false);
                  const padded = Buffer.concat([
                    cipher.update(encrypted.bytes),
                    cipher.final(),
                  ]);
                  const pad = padded.at(-1)!;
                  if (
                    !pad ||
                    pad > 32 ||
                    !padded.subarray(-pad).equals(Buffer.alloc(pad, pad)) ||
                    padded.length - pad > limit
                  )
                    throw new Error("Invalid WeCom media");
                  const bytes = padded.subarray(0, -pad);
                  const contentType =
                    body.msgtype === "image"
                      ? bytes[0] === 137
                        ? "image/png"
                        : "image/jpeg"
                      : encrypted.contentType;
                  return { ...encrypted, bytes, contentType };
                },
              ]
            : [];
          stream.receive(
            body.msgid,
            body.from.userid,
            body.msgtype === "voice"
              ? (body.voice?.content ?? "")
              : (body.text?.content ?? ""),
            { thread: id, expires: Date.now() + 86400000 },
            files,
            body.msgtype === "voice",
          );
        },
      };
    },
  );
}
