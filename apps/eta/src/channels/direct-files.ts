import type { ChannelFile, ChannelHttp, ChannelMessage } from "./adapter";

export type Files = NonNullable<ChannelMessage["files"]>;

export function formFor(
  file: ChannelFile,
  fields: Record<string, string> = {},
  key = "file",
) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  form.set(
    key,
    new Blob([file.bytes.slice()], { type: file.contentType }),
    file.name,
  );
  return form;
}

// Resolve short-lived links only inside the loader, after sender and target checks.
export function media(
  http: ChannelHttp,
  hosts: RegExp,
  resolve: () => Promise<string> | string,
  name: string,
  mime?: string,
  auth?: () => string,
  size?: number,
): Files[number] {
  return async (maxBytes) => {
    if (size !== undefined && size > maxBytes)
      throw new Error("File too large");
    const url = mediaUrl(await resolve(), hosts);
    const result = await http(url, {
      headers: auth ? { Authorization: auth() } : {},
      maxBytes,
    });
    if (
      result.status !== 200 ||
      !result.bytes.length ||
      result.bytes.length > maxBytes
    )
      throw new Error("Attachment download failed");
    const type = (
      mime ||
      result.headers.get("content-type") ||
      "application/octet-stream"
    )
      .split(";")[0]!
      .trim();
    const contentType = /^[\w.+-]+\/[\w.+-]+$/.test(type)
      ? type
      : "application/octet-stream";
    const filename =
      name ||
      /filename="([^"\r\n]+)"/i.exec(
        result.headers.get("content-disposition") ?? "",
      )?.[1] ||
      (contentType.startsWith("image/")
        ? `image.${contentType.slice(6)}`
        : "attachment");
    return { name: filename, contentType, bytes: result.bytes };
  };
}

export function mediaUrl(raw: string, hosts: RegExp) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !hosts.test(url.hostname)
  )
    throw new Error("Unexpected media address");
  return url.href;
}
