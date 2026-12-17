import type { ChannelFile } from "./adapter";
import type { DirectInput } from "./direct";
import { ChannelFileAuthError } from "./adapter";
import { media, mediaUrl } from "./direct-files";

const sharepoint = /^[\w-]+\.sharepoint\.com$/;
type Post = (body: object) => Promise<void>;
interface Decision {
  action: string;
  context?: { fileId: string };
  uploadInfo?: {
    uploadUrl: string;
    contentUrl: string;
    tenantId?: string;
    uniqueId: string;
    fileType: string;
  };
}
// https://learn.microsoft.com/microsoftteams/platform/bots/how-to/bots-filesv4
// Personal chat offers stay in this reader only. No file bytes or URLs in card context.
export function teamsFiles(
  input: DirectInput,
  tenant: string,
  authorize: (resource: string) => Promise<string | undefined>,
) {
  const pending = new Map<
    string,
    {
      sender: string;
      room: string;
      file: ChannelFile;
      post: Post;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  function forget(id: string) {
    clearTimeout(pending.get(id)?.timer);
    pending.delete(id);
  }
  input.signal?.addEventListener(
    "abort",
    () => {
      for (const id of pending.keys()) forget(id);
    },
    { once: true },
  );
  async function fileToken(url: string, fileTenant?: string) {
    if (fileTenant && fileTenant.toLowerCase() !== tenant)
      throw new Error("Unexpected Teams file tenant");
    const resource = new URL(mediaUrl(url, sharepoint));
    const auth = await authorize(resource.origin).catch(() => {
      input.warn(
        "Teams file token request failed. Check the bot's federated identity.",
      );
    });
    if (auth) return auth;
    // Only a signed URL can be used without a bearer during the transition.
    if (Date.now() < Date.UTC(2027, 2, 1)) {
      for (const [key, value] of resource.searchParams)
        if (key.toLowerCase() === "tempauth" && value.trim()) return;
    }
    throw new ChannelFileAuthError();
  }
  const fileHttp: DirectInput["http"] = async (url, init) => {
    const response = await input.http(url, init);
    if (response.status === 401 || response.status === 403)
      throw new ChannelFileAuthError();
    return response;
  };
  async function offer(
    sender: string,
    room: string,
    file: ChannelFile,
    caption: string,
    post: Post,
  ): Promise<"consent"> {
    if (!file.bytes.length || pending.size >= 8)
      throw new Error("Teams file offer unavailable");
    const fileId = crypto.randomUUID();
    const timer = setTimeout(forget, 600000, fileId);
    pending.set(fileId, { sender, room, file, post, timer });
    try {
      await post({
        attachments: [
          {
            contentType: "application/vnd.microsoft.teams.card.file.consent",
            name: file.name,
            content: {
              description: caption || file.name,
              sizeInBytes: file.bytes.length,
              acceptContext: { fileId },
              declineContext: { fileId },
            },
          },
        ],
      });
      return "consent";
    } catch (error) {
      forget(fileId);
      throw error;
    }
  }
  function decide(sender: string, room: string, value: Decision) {
    const id = value?.context?.fileId;
    const item = id && pending.get(id);
    if (
      !item ||
      item.sender !== sender ||
      item.room !== room ||
      !["accept", "decline"].includes(value.action)
    )
      return new Response(null, { status: 403 });
    forget(id);
    // Acknowledge the invoke before the upload, which can outlive the callback deadline.
    if (value.action === "accept")
      void upload(sender, item.file, item.post, value.uploadInfo).catch(() =>
        input.warn("Teams file failure notice could not be delivered."),
      );
    return new Response(null, { status: 200 });
  }
  async function upload(
    sender: string,
    file: ChannelFile,
    post: Post,
    info: Decision["uploadInfo"],
  ) {
    try {
      if (!info?.uniqueId || !info.fileType)
        throw new Error("Missing Teams upload information");
      const contentUrl = mediaUrl(info.contentUrl, sharepoint);
      const auth = await fileToken(info.uploadUrl, info.tenantId);
      if (!input.allowed?.(sender)) return;
      const size = file.bytes.length;
      const result = await fileHttp(info.uploadUrl, {
        method: "PUT",
        headers: {
          ...(auth ? { Authorization: auth } : {}),
          "Content-Type": "application/octet-stream",
          "Content-Length": String(size),
          "Content-Range": `bytes 0-${size - 1}/${size}`,
        },
        body: file.bytes,
      });
      if (result.status !== 200 && result.status !== 201)
        throw new Error("Teams file upload failed");
      if (input.allowed?.(sender))
        await post({
          attachments: [
            {
              contentType: "application/vnd.microsoft.teams.card.file.info",
              name: file.name,
              contentUrl,
              content: { uniqueId: info.uniqueId, fileType: info.fileType },
            },
          ],
        });
    } catch (error) {
      input.warn(
        "Teams file delivery failed. Check SharePoint authorization and file permissions.",
      );
      if (input.allowed?.(sender))
        await post({
          textFormat: "plain",
          text:
            input.fileNotSent?.(
              file.name,
              error instanceof ChannelFileAuthError,
            ) ?? "File unavailable. Open it in Eta.",
        });
    }
  }
  function download(
    content: { downloadUrl: string; tenantId?: string },
    name: string,
  ) {
    return async (limit: number) => {
      const auth = await fileToken(content.downloadUrl, content.tenantId);
      return media(
        fileHttp,
        sharepoint,
        () => content.downloadUrl,
        name,
        undefined,
        auth ? () => auth : undefined,
      )(limit);
    };
  }
  return { offer, decide, download };
}
