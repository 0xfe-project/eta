import type { ArtifactVersionView } from "@eta/client-contracts";
import type { PressEvent, ViewRef, WebViewRef } from "nsh";
import type { useHost } from "../services/host";
import type { CaptureArtifactPdf } from "./artifact-preview";
import type { ProgressHandle } from "./progress-store";
import { cleanup, Clipboard, platform, signal, untracked } from "nsh";
import { createArtifactFileSaver } from "../app/artifact-file-saver";
import { uiText } from "../i18n";
import { problemText } from "../services/problem-text";
import {
  ArtifactPdfResourcesError,
  readResponseBytes,
  savedNotice,
} from "./artifact-preview";
import { openExternalLink, openLinkOrPickBrowser } from "./browsers";
import { hostArtifactUrl } from "./preview-url";
import { startProgress } from "./progress-store";
import { showToast } from "./toast-store";

type HostClient = ReturnType<typeof useHost>;

export interface ArtifactPreviewControllerOptions {
  host: HostClient;
  artifactId: () => string;
  title: () => string;
  version: () => number | undefined;
  item: () => ArtifactVersionView | undefined;
  url: () => URL | undefined;
  mode: string;
  printsInPage: boolean;
  rendersOnDemand: boolean;
  onRetry: () => void;
  onRendererError: (message: string) => void;
  getFrame: () => WebViewRef | undefined;
  getExportAnchor: () => ViewRef | undefined;
  getDownloadAnchor: () => ViewRef | undefined;
}

/**
 * Shared headless controller for artifact preview PDF export, zip download,
 * capture orchestration, and external preview opening.
 * Consumed by both Legacy `ArtifactPreview` and Next `ArtifactPreviewModal`.
 */
export function useArtifactPreviewController(
  options: ArtifactPreviewControllerOptions,
) {
  const { host, mode, printsInPage, rendersOnDemand } = options;
  const files = createArtifactFileSaver();
  const downloading = signal(false);
  const downloadProblem = signal("");
  const pdfCapture = signal<CaptureArtifactPdf>();
  const exportingPdf = signal(false);
  const reloadingPdf = signal(false);
  /** The renderer is mounted for an export (`rendersOnDemand`). */
  const rendering = signal(false);

  let downloadRequest: AbortController | undefined;
  let downloadProgress: ProgressHandle | undefined;
  let exportController: AbortController | undefined;
  let exportProgress: ProgressHandle | undefined;
  let rendererWaiting:
    | {
        resolve: (capture: CaptureArtifactPdf) => void;
        reject: (error: Error) => void;
      }
    | undefined;

  function abortActiveWork() {
    exportController?.abort();
    exportProgress?.dismiss();
    downloadRequest?.abort();
    downloadProgress?.dismiss();
  }

  function abortDownloads() {
    downloadRequest?.abort();
    downloadProgress?.dismiss();
  }

  function resetForTarget() {
    pdfCapture.set(undefined);
    downloadProblem.set("");
    files.savedPath.set("");
    exportController?.abort();
    exportProgress?.dismiss();
  }

  cleanup(abortActiveWork);

  function captureReady(capture?: CaptureArtifactPdf) {
    pdfCapture.set(capture);
    if (capture) rendererWaiting?.resolve(capture);
  }

  function rendererFailed(message: string) {
    if (rendererWaiting) rendererWaiting.reject(new Error(message));
    else options.onRendererError(message);
  }

  async function openCapture(abort: AbortSignal) {
    const ready = pdfCapture();
    if (ready || !rendersOnDemand) return ready;
    return new Promise<CaptureArtifactPdf>((resolve, reject) => {
      function cancel() {
        settle();
        reject(new Error(uiText("cancel")));
      }
      function settle() {
        rendererWaiting = undefined;
        abort.removeEventListener("abort", cancel);
      }
      rendererWaiting = {
        resolve(capture) {
          settle();
          resolve(capture);
        },
        reject(error) {
          settle();
          reject(error);
        },
      };
      abort.addEventListener("abort", cancel, { once: true });
      rendering.set(true);
    });
  }

  function openPreview(event?: PressEvent) {
    const current = options.url();
    if (current) {
      void host.action(() =>
        openLinkOrPickBrowser(current.href, { modifiers: event?.modifiers }),
      );
    }
  }

  function retryPdf() {
    if (!reloadingPdf()) {
      void exportPdf();
      return;
    }
    exportController?.abort();
    exportingPdf.set(false);
    options.onRetry();
  }

  async function exportPdf() {
    if (downloading()) return;
    if (mode === "frame") {
      options.getFrame()?.postMessage("eta:print");
      return;
    }
    if (printsInPage) {
      options.getFrame()?.injectJavaScript("print()");
      return;
    }
    const number = options.version();
    if (
      (!pdfCapture() && !rendersOnDemand) ||
      number === undefined ||
      exportController
    )
      return;
    const artifactId = untracked(options.artifactId);
    const artifactTitle = untracked(options.title);
    const controller = new AbortController();
    exportController = controller;
    exportingPdf.set(true);
    reloadingPdf.set(false);
    const progress = startProgress({
      id: `artifact-pdf-${artifactId}-${number}`,
      icon: "file",
      title: uiText("exportPdf"),
      detail: artifactTitle,
      onCancel: () => controller.abort(),
    });
    exportProgress = progress;
    try {
      const capture = await openCapture(controller.signal);
      if (!capture) throw new Error(uiText("artifactPdfRenderError"));
      const bytes = await capture(controller.signal);
      if (controller.signal.aborted) {
        progress.dismiss();
        return;
      }
      const savedFile = await files.save(
        bytes,
        artifactTitle,
        number,
        "pdf",
        controller.signal,
        options.getExportAnchor(),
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
      const saved = files.savedPath();
      progress.complete({
        title: uiText("exportPdf"),
        detail: saved
          ? uiText("artifactSavedTo", { path: saved })
          : artifactTitle,
        onOpen: saved
          ? () =>
              void host.action(async () => {
                await Clipboard.writeText(saved);
                showToast({ title: uiText("copied") });
              })
          : undefined,
        showWhenQuick: Boolean(saved),
      });
    } catch (error) {
      if (controller.signal.aborted) {
        progress.dismiss();
      } else {
        reloadingPdf.set(error instanceof ArtifactPdfResourcesError);
        progress.fail({
          title: uiText("exportPdf"),
          detail:
            error instanceof Error && error.message
              ? error.message
              : uiText("artifactPdfRenderError"),
          onRetry: retryPdf,
        });
      }
    } finally {
      exportingPdf.set(false);
      if (rendersOnDemand) rendering.set(false);
      if (exportController === controller) exportController = undefined;
      if (exportProgress === progress) exportProgress = undefined;
    }
  }

  async function download() {
    const current = options.item();
    const address = host.address();
    if (!current || !address || downloading() || exportingPdf()) return;
    const artifactId = untracked(options.artifactId);
    const artifactTitle = untracked(options.title);
    const request = new AbortController();
    downloadRequest = request;
    downloading.set(true);
    downloadProblem.set("");
    const progress = startProgress({
      id: `artifact-zip-${artifactId}-${current.number}`,
      icon: "download",
      title: uiText("download"),
      detail: artifactTitle,
      onCancel: () => request.abort(),
    });
    downloadProgress = progress;
    try {
      const link = hostArtifactUrl(host, current.archiveUrl, "/artifacts/");
      if (platform.os === "web") {
        await openExternalLink(link.href);
        progress.dismiss();
        return;
      }
      const response = await fetch(link.href, {
        signal: request.signal,
        redirect: "error",
        headers: address.token
          ? { Authorization: `Bearer ${address.token}` }
          : undefined,
      });
      if (!response.ok)
        throw new Error(
          uiText("artifactDownloadFailed", { status: String(response.status) }),
        );
      if (!response.headers.get("content-type")?.includes("application/zip"))
        throw new Error(uiText("artifactUnexpectedDownload"));
      const bytes = await readResponseBytes(response, (fraction) =>
        progress.update({ progress: fraction }),
      );
      if (request.signal.aborted) {
        progress.dismiss();
        return;
      }
      const savedFile = await files.save(
        bytes,
        artifactTitle,
        current.number,
        "zip",
        request.signal,
        options.getDownloadAnchor(),
      );
      if (request.signal.aborted) {
        progress.dismiss();
        return;
      }
      const notice = savedNotice(savedFile);
      if (notice) {
        progress.complete(notice);
        return;
      }
      const saved = files.savedPath();
      progress.complete({
        title: uiText("download"),
        detail: saved
          ? uiText("artifactSavedTo", { path: saved })
          : artifactTitle,
        onOpen: saved
          ? () =>
              void host.action(async () => {
                await Clipboard.writeText(saved);
                showToast({ title: uiText("copied") });
              })
          : undefined,
        showWhenQuick: Boolean(saved),
      });
    } catch (error) {
      if (request.signal.aborted) {
        progress.dismiss();
      } else {
        const message = problemText(error);
        downloadProblem.set(message);
        progress.fail({
          title: uiText("download"),
          detail: message,
          onRetry: () => void download(),
        });
      }
    } finally {
      if (downloadRequest === request) {
        downloadRequest = undefined;
        downloading.set(false);
      }
      if (downloadProgress === progress) downloadProgress = undefined;
    }
  }

  return {
    files,
    downloading,
    downloadProblem,
    pdfCapture,
    exportingPdf,
    reloadingPdf,
    rendering,
    captureReady,
    rendererFailed,
    openPreview,
    exportPdf,
    retryPdf,
    download,
    abortDownloads,
    resetForTarget,
  };
}
