import type { QQBot } from "@satorijs/adapter-qq";
import type { Reply } from "./direct-inbox";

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
  timestamp: number,
): Reply {
  let count = 0;
  // Match the Tencent SDK passive limiter. Never fall back to proactive delivery.
  return {
    available: () => count < 4 && Date.now() < timestamp + 3600000,
    async send(content) {
      await bot.internal.sendPrivateMessage(sender, {
        msg_type: 0,
        content,
        msg_id: id,
        msg_seq: ++count,
      });
    },
  };
}
