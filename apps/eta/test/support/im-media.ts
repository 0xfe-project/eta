import type { world } from "./world";
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { until } from "./client";

export const sample = {
  name: "plan.pdf",
  contentType: "application/pdf",
  bytes: Buffer.from([0, 250, 1, 3, 5, 7, 9]),
};
export const picture = {
  name: "image.png",
  contentType: "image/png",
  bytes: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
};
export function download(bytes: Uint8Array = sample.bytes, source = sample) {
  return new Response(bytes.slice(), {
    headers: {
      "Content-Type": source.contentType,
      "Content-Disposition": `attachment; filename="${source.name}"`,
    },
  });
}
export async function upload(req: Request, key = "file") {
  const file = (await req.formData()).get(key) as File;
  return {
    name: file.name,
    contentType: file.type,
    bytes: Buffer.from(await file.arrayBuffer()),
  };
}
export async function transfer(
  w: Awaited<ReturnType<typeof world>>,
  dir: string,
  conversationId: string,
  channelId: string,
  canSend = true,
  source = sample,
) {
  const channels = w.host.product.channels;
  const row = () =>
    w
      .rows(conversationId)
      .find(
        (r) =>
          (r.data.channel as { channelId: string } | undefined)?.channelId ===
            channelId &&
          (r.data.attachments as { name: string }[] | undefined)?.[0]?.name ===
            source.name,
      );
  await until(
    async () => {
      await channels.tick();
      return !!row();
    },
    4000,
    () => JSON.stringify(w.rows(conversationId).map((r) => r.text)),
  );
  const message = row()!;
  const [a] = message.data.attachments as { id: string; name: string }[];
  expect(a).toMatchObject({
    name: source.name,
    contentType: source.contentType,
    size: source.bytes.length,
  });
  expect(
    await readFile(
      join(dir, "attachments", conversationId, `${a!.id}-${a!.name}`),
    ),
  ).toEqual(source.bytes);
  const to = message.data.channel as {
    channelId: string;
    senderId: string;
    chat: string;
  };
  const target = { kind: "captain" } as const;
  await channels.update(channelId, { mirror: true });
  const result = await channels.sendFile(
    target,
    to,
    source,
    "report",
    undefined,
    source.name,
  );
  expect(result.sent, JSON.stringify(result)).toBe(canSend);
  expect(await channels.mirrorFile(target, source.name, source, "report")).toBe(
    0,
  );
  await channels.update(channelId, { mirror: false });
  return message;
}
