import type { AttachmentView } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { useHost } from "./host";
import {
  attachmentPicturePath,
  attachmentVideoType,
} from "@eta/client-contracts";
import { fileSize } from "@eta/client-contracts/composer-draft";
import { Clipboard, context, effect, signal } from "nsh";
import { usePrimitive } from "nsh-ui-sdk";
import { createLayerStack } from "nsh-ui-sdk/behaviors";
import { dialog } from "nsh-ui-sdk/primitives";
import { createFileSaver } from "../app/artifact-file-saver";
import { startProgress } from "../components/progress-notification";
import { showToast } from "../components/toast";
import { uiText } from "../i18n";
import { readResponseBytes, savedNotice } from "../shared/artifact-preview";
import { problemText } from "./problem-text";

// A file a message carried, saved on a press: the host's copy (`GET /attachments/<id>`, served as
// bytes to save), on a desktop into the Downloads folder, elsewhere through the share sheet where
// there is one, else into the app's storage; a browser downloads it. One at a time; the app mounts `writer` once.

/** A file's name as it can be saved: no path separators or control characters. */
function savedName(name: string) {
  const cleaned = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").trim();
  return cleaned.replace(/^\.+/, "") || "file";
}

/** The primary action of a non-picture chip or card, in either skin. */
export function attachmentLabel(file: AttachmentView) {
  return uiText(
    attachmentVideoType(file.name, file.contentType) ? "openVideo" : "saveFile",
    {
      name: file.name,
      size: fileSize(file.size),
    },
  );
}

export function createAttachmentFiles(host: ReturnType<typeof useHost>) {
  const saver = createFileSaver();
  const video = signal<{
    file: AttachmentView;
    mime: string;
    origin: string;
  }>();
  // Each skin's Modal registers on the shared dismissal stack itself.
  const viewer = usePrimitive(dialog, {
    stack: createLayerStack(),
    onOpenChange(open) {
      if (!open) video.set(undefined);
    },
  });
  effect(() => {
    const current = video();
    if (current && current.origin !== host.address()?.origin)
      viewer.api.close();
  });
  function open(file: AttachmentView, anchor?: ViewRef | null) {
    const mime = attachmentVideoType(file.name, file.contentType);
    if (!mime) return void save(file, anchor);
    const origin = host.address()?.origin;
    if (!origin || !file.id) return;
    video.set({ file, mime, origin });
    viewer.api.open();
  }
  const busy = signal<string>();
  async function save(
    file: Pick<AttachmentView, "id" | "name" | "contentType">,
    anchor?: ViewRef | null,
  ) {
    const address = host.address();
    if (!address || busy()) return;
    busy.set(file.id);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120_000);
    const progress = startProgress({
      id: `attachment-${file.id}`,
      icon: "download",
      title: uiText("download"),
      detail: file.name,
      onCancel: () => controller.abort(),
    });
    try {
      const path = attachmentPicturePath(file.id);
      const response = await fetch(new URL(path, address.origin), {
        credentials: "same-origin",
        redirect: "error",
        headers: address.token
          ? { Authorization: `Bearer ${address.token}` }
          : undefined,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`${file.name}: ${response.status}`);
      const bytes = await readResponseBytes(response, (fraction) =>
        progress.update({ progress: fraction }),
      );
      if (controller.signal.aborted) {
        progress.dismiss();
        return;
      }
      const savedFile = await saver.save(
        bytes,
        savedName(file.name),
        file.contentType || "application/octet-stream",
        controller.signal,
        anchor,
      );
      if (controller.signal.aborted) {
        progress.dismiss();
        return;
      }
      const notice = savedNotice(savedFile);
      if (notice) {
        progress.complete(notice);
        return;
      }
      const saved = saver.savedPath();
      progress.complete({
        title: uiText("fileSaved", { name: file.name }),
        detail: saved || file.name,
        onOpen: saved
          ? () =>
              void Clipboard.writeText(saved)
                .then(() => showToast({ title: uiText("copied") }))
                .catch(() => {})
          : undefined,
        showWhenQuick: Boolean(saved),
      });
    } catch (error) {
      if (controller.signal.aborted) {
        progress.dismiss();
      } else {
        progress.fail({
          title: uiText("fileSaveFailed", { name: file.name }),
          detail: problemText(error),
          onRetry: () => void save(file, anchor),
        });
      }
    } finally {
      clearTimeout(timeout);
      busy.set(undefined);
    }
  }
  return {
    open,
    save,
    busy: () => busy(),
    writer: saver.writer,
    video: () => (viewer.state().open ? video() : undefined),
    closeVideo: () => viewer.api.close(),
  };
}

/** The app's saver of message files; none in a test that does not provide one. */
export const AttachmentFiles = context<
  ReturnType<typeof createAttachmentFiles> | undefined
>(undefined);
