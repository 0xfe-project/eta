import type { QQBot } from "@satorijs/adapter-qq";
import type { Reply, Route } from "./direct-inbox";
import { Buffer } from "node:buffer";

// Satori 4.14.1 reads author.id. The C2C API also emits user_openid without id.
export function qqEvent(event: MessageEvent) {
  const frame = JSON.parse(event.data);
  if (frame.t !== "C2C_MESSAGE_CREATE") return event;
  const author = frame.d.author;
  author.id = author.user_openid ?? author.id;
  return new MessageEvent("message", { data: JSON.stringify(frame) });
}

// 4.14.1 puts the heartbeat sequence in s. QQ expects d, including null before READY.
export function qqHeartbeat(data: string) {
  const frame = JSON.parse(data);
  return frame.op === 1 ? JSON.stringify({ op: frame.op, d: frame.s }) : data;
}

export function qqReply(
  bot: Pick<QQBot, "internal">,
  sender: string,
  id: string,
  route: Route,
  save: () => void,
): Reply {
  function reserve() {
    if (!id) return {};
    if ((route.count ?? 0) >= 4 || Date.now() >= route.expires!)
      throw new Error("QQ reply expired");
    route.count = (route.count ?? 0) + 1;
    save();
    return { msg_id: id, msg_seq: route.count };
  }
  return {
    available: () =>
      !id || ((route.count ?? 0) < 4 && Date.now() < route.expires!),
    async send(content) {
      await bot.internal.sendPrivateMessage(sender, {
        msg_type: 0,
        content,
        ...reserve(),
      });
    },
    async file(file, caption) {
      if (file.bytes.length > 5 * 1024 * 1024)
        throw new Error("QQ direct upload limit");
      const upload = await bot.internal.sendFilePrivate(sender, {
        file_type: /^image\/(?:png|jpeg)$/.test(file.contentType) ? 1 : 4,
        file_name: file.name,
        file_data: Buffer.from(file.bytes).toString("base64"),
        srv_send_msg: false,
      });
      if (!upload.file_info) throw new Error("QQ upload failed");
      await bot.internal.sendPrivateMessage(sender, {
        msg_type: 7,
        media: { file_info: upload.file_info },
        content: caption,
        ...reserve(),
      });
    },
  };
}
