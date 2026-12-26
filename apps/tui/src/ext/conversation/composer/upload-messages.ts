import type { ShellContext } from "../../../extensions/types";
import type { UploadFailure } from "./upload";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "@eta/client-contracts";
import { defineMessages } from "../../../i18n/messages";
import { formatSize } from "../render/text";
import { shownName } from "./attachments";

export const uploadMessages = defineMessages({
  en: {
    failed: "Could not attach {name}: {reason}",
    notFile: "it is not a file",
    empty: "the file is empty",
    tooLarge: "a file is at most {size}",
    tooMany: "a message carries at most {count} files",
    changed: "the file changed while it was uploading",
  },
  zh: {
    failed: "附不上 {name}：{reason}",
    notFile: "它不是文件",
    empty: "文件是空的",
    tooLarge: "单个文件最多 {size}",
    tooMany: "一则消息最多带 {count} 个文件",
    changed: "上传时文件变了",
  },
});

export function uploadFailed(
  ctx: Pick<ShellContext, "messages">,
  name: string,
  failure: UploadFailure,
): string {
  const t = ctx.messages(uploadMessages);
  const reason =
    "reason" in failure
      ? failure.reason
      : t(failure.why, {
          size: formatSize(MAX_ATTACHMENT_BYTES),
          count: MAX_ATTACHMENTS,
        });
  return t("failed", { name: shownName(name), reason });
}
