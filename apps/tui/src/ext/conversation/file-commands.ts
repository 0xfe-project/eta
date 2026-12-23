import type { AttachmentView } from "@eta/client-contracts";
import type { SlashCommand } from "../../extensions/types";
import { homedir } from "node:os";
import process from "node:process";
import { attachmentPicturePath } from "@eta/client-contracts";
import { defineMessages } from "../../i18n/messages";
import { shownName } from "./composer/attachments";
import { ComposerEditor } from "./composer/editor";
import { typedPath } from "./composer/local-path";
import { feedFor } from "./feed/store";
import { frontConversation, usageError } from "./front";
import { attachmentsOf } from "./model/attachments";
import { writeNewFile } from "./save-file";

export const fileMessages = defineMessages({
  en: {
    noFiles: "No files in the messages loaded here",
    noSuchFile: "No file named {name} in the messages loaded here",
    saved: "Saved {path}",
    saveFailed: "Could not save {name}: {reason}",
    status: "the host answered {status}",
  },
  zh: {
    noFiles: "这里已读进来的消息里没有文件",
    noSuchFile: "这里已读进来的消息里没有叫 {name} 的文件",
    saved: "已存到 {path}",
    saveFailed: "存不下 {name}：{reason}",
    status: "host 回了 {status}",
  },
});

export const attachCommand: SlashCommand = {
  name: "attach",
  args: [
    {
      name: "path",
      required: true,
      summary: {
        en: "The file, from the directory eta was started in; Tab completes it",
        zh: "文件路径，相对于开 eta 的目录；Tab 补全",
      },
    },
  ],
  summary: {
    en: "Attach a file to the next message",
    zh: "给下一则消息附上一个文件",
  },
  examples: [
    {
      input: "/attach notes.txt",
      summary: {
        en: "Upload notes.txt and send it with the next message",
        zh: "上传 notes.txt，随下一则消息送出",
      },
    },
  ],
  requiredOps: ["conversations.attach", "conversations.send"],
  run: (ctx, argText) => {
    if (argText === "") {
      usageError(ctx, attachCommand);
      return;
    }
    const id = frontConversation(ctx);
    if (id === undefined) return;
    const editor = feedFor(ctx.wire, id).store.getState().ui.composer;
    if (!(editor instanceof ComposerEditor)) return;
    editor.host.attach?.(
      typedPath(argText, {
        cwd: process.cwd(),
        home: homedir(),
        windows: process.platform === "win32",
      }),
    );
  },
};

function chosen(
  newestFirst: readonly AttachmentView[],
  name: string,
): AttachmentView | undefined {
  if (name === "") return newestFirst[0];
  const wanted = name.toLowerCase();
  return (
    newestFirst.find((file) => file.name === name) ??
    newestFirst.find((file) => file.name.toLowerCase() === wanted) ??
    newestFirst.find((file) => file.name.toLowerCase().includes(wanted))
  );
}

export const saveCommand: SlashCommand = {
  name: "save",
  args: [
    {
      name: "name",
      required: false,
      summary: {
        en: "Part of the file's name; left out, the newest file",
        zh: "文件名或其中一段；不写就是最新的那个",
      },
    },
  ],
  summary: {
    en: "Save a file of this conversation to the current directory",
    zh: "把对话里的文件存到当前目录",
  },
  examples: [
    {
      input: "/save report.pdf",
      summary: {
        en: "Save report.pdf, without replacing a file already there",
        zh: "存下 report.pdf，不盖掉已有的文件",
      },
    },
  ],
  requiredOps: [],
  run: async (ctx, argText) => {
    const id = frontConversation(ctx);
    if (id === undefined) return;
    const t = ctx.messages(fileMessages);
    const { rows } = feedFor(ctx.wire, id).store.getState();
    const file = chosen(
      [...rows].reverse().flatMap((row) => attachmentsOf(row.data).reverse()),
      argText,
    );
    if (file === undefined) {
      ctx.notify(
        argText === "" ? t("noFiles") : t("noSuchFile", { name: argText }),
        "warning",
      );
      return;
    }
    try {
      const response = await ctx.connection.fetchFile(
        attachmentPicturePath(file.id),
      );
      if (!response.ok)
        throw new Error(t("status", { status: response.status }));
      const path = await writeNewFile(
        process.cwd(),
        file.name,
        new Uint8Array(await response.arrayBuffer()),
      );
      ctx.notify(t("saved", { path }));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      ctx.notify(
        t("saveFailed", { name: shownName(file.name), reason }),
        "error",
      );
    }
  },
};
