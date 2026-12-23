import type { ArtifactView } from "@eta/client-contracts";
import type { PressEvent, ViewRef, WebViewRef } from "nsh";
import type { Layout } from "../../../components";
import type { ProgressHandle } from "../../../components/progress-notification";
import type { CaptureArtifactPdf } from "../../../shared/artifact-preview";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  platform,
  signal,
  View,
  WebView,
  windowSize,
} from "nsh";
import { artifactsApi } from "../../../api/domains/artifacts";
import { useRead } from "../../../api/use-read";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { createArtifactFileSaver } from "../../../app/artifact-file-saver";
import { ArtifactPdfPreview } from "../../../app/artifact-pdf-preview";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  DetailSkeleton,
  fill,
  grow,
  Label,
  Modal,
  row,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { settled } from "../../../components/pending";
import { startProgress } from "../../../components/progress-notification";
import { overlaySafeInsets } from "../../../components/safe-area";
import { showToast } from "../../../components/toast";
import { icon, space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  ArtifactPdfResourcesError,
  artifactPreviewBackdrop,
  artifactPreviewPlatform,
  previewDocument,
  readResponseBytes,
  savedNotice,
} from "../../../shared/artifact-preview";
import {
  openExternalLink,
  openLinkOrPickBrowser,
} from "../../../shared/browsers";
import {
  canShareArtifact,
  hostArtifactUrl,
  validateArtifactShareUrl,
} from "../../../shared/preview-url";
import { showShare, useShareAvailable } from "../../../shared/system-share";
import { CopyButton } from "../../../ui";

import { ArtifactToolbar } from "./toolbar";

export function ArtifactPreview(props: {
  artifact: ArtifactView;
  initialVersion?: number;
  layout: Layout;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const insets = overlaySafeInsets();
  const canShare = useShareAvailable();
  const phone = () => props.layout === "phone";
  const modalMargin = space[32];
  const modalWidth = () =>
    Math.max(
      0,
      windowSize().width - insets().left - insets().right - modalMargin * 2,
    );
  const modalHeight = () => {
    if (phone()) return "100%" as const;
    const topReserve = Math.max(modalMargin, insets().top + space[8]);
    const bottomReserve = insets().bottom + modalMargin;
    return Math.max(0, windowSize().height - topReserve - bottomReserve);
  };
  /**
   * How the version shows:
   * - `frame` (the browser): an `html` page around a sandboxed iframe; Export PDF asks the frame
   *   to print itself (`eta:print`).
   * - `direct` (macOS, Windows, Linux, iOS, Android): the web view navigates to the `/preview/`
   *   page itself, as a browser tab would. The host's `Content-Security-Policy: sandbox` keeps it
   *   in an opaque origin all the same.
   * - `render` (HarmonyOS): the app fetches the page and renders it in its own document.
   *
   * Export PDF: the desktops run `print()` in the page (the system's print dialog). The phones'
   * web views print nothing, so there the app's own renderer (`ArtifactPdfPreview`) rasterizes the
   * page: always mounted in `render`, and in `direct` only while an export runs, under the page.
   */
  const { mode, printsInPage, rendersOnDemand } = artifactPreviewPlatform();
  const version = signal(
    props.initialVersion ?? props.artifact.versions[0]?.number,
  );
  const artifact = () =>
    host.artifacts().find((item) => item.id === props.artifact.id) ??
    props.artifact;
  const item = () =>
    artifact().versions.find((entry) => entry.number === version());
  /** Why the PDF renderer gave up, which replaces the preview. */
  const rendererProblem = signal<unknown>(undefined);
  const retry = signal(0);
  const sharing = createSubmitLock();
  const publish = useSubmit(artifactsApi.mutations.share, {
    errorPolicy: "banner",
    lock: sharing,
  });
  const withdraw = useSubmit(artifactsApi.mutations.unshare, {
    errorPolicy: "banner",
    lock: sharing,
  });
  const busy = () => sharing.pending();
  const copied = signal(false);
  const confirmingShare = signal(false);
  const publicShare = computed(() =>
    canShareArtifact(host.address()?.origin, item()?.shareUrl),
  );
  const files = createArtifactFileSaver();
  const saveArtifactFile = files.save;
  const downloading = signal(false);
  const downloadProblem = signal("");
  let downloadRequest: AbortController | undefined;
  let downloadProgress: ProgressHandle | undefined;
  const viewer = computed(() => item()?.viewer);
  let addresses = 0;
  const addressed = computed(() => {
    host.address();
    return ++addresses;
  });
  const preview = useRead(artifactsApi.queries.preview, {
    errorPolicy: "inline",
    vars: () => {
      const number = version();
      return viewer() === "iframe" && number !== undefined && host.address()
        ? {
            artifactId: props.artifact.id,
            version: number,
            ask: `${retry()} ${addressed()}`,
          }
        : undefined;
    },
  });
  const url = preview.data;
  /** Why the preview did not open: the raw failure, or `noVersion` for an artifact with none. */
  const problem = () => {
    if (rendererProblem() !== undefined) return rendererProblem();
    if (viewer() !== "iframe") return undefined;
    if (version() === undefined) return "noVersion";
    return host.address() ? preview.error() : new Error("not connected");
  };
  const previewSettled = settled(
    () => Boolean(url()) || Boolean(problem()) || viewer() === "download",
  );
  const pdfCapture = signal<CaptureArtifactPdf>();
  const exportingPdf = signal(false);
  const reloadingPdf = signal(false);
  let exportController: AbortController | undefined;
  let exportProgress: ProgressHandle | undefined;
  let exportBtnRef: ViewRef | undefined;
  let downloadBtnRef: ViewRef | undefined;
  let phoneMenuRef: ViewRef | undefined;
  let shareLinkBtnRef: ViewRef | undefined;
  let frame: WebViewRef | undefined;
  /** The renderer is mounted for an export (`rendersOnDemand`). */
  const rendering = signal(false);
  let rendererWaiting:
    | {
        resolve: (capture: CaptureArtifactPdf) => void;
        reject: (error: Error) => void;
      }
    | undefined;
  function captureReady(capture?: CaptureArtifactPdf) {
    pdfCapture.set(capture);
    if (capture) rendererWaiting?.resolve(capture);
  }
  function rendererFailed(message: string) {
    if (rendererWaiting) rendererWaiting.reject(new Error(message));
    else rendererProblem.set(message);
  }
  /** The renderer's capture, mounting it first where it renders only for an export. */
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
  cleanup(() => {
    exportController?.abort();
    exportProgress?.dismiss();
    downloadRequest?.abort();
    downloadProgress?.dismiss();
  });
  function hostUrl(value: string, prefix: string): URL {
    return hostArtifactUrl(host, value, prefix);
  }
  effect(() => {
    retry();
    version();
    viewer();
    host.address();
    cleanup(() => {
      downloadRequest?.abort();
      downloadProgress?.dismiss();
    });
    rendererProblem.set(undefined);
    copied.set(false);
    pdfCapture.set(undefined);
    downloadProblem.set("");
    files.savedPath.set("");
    exportController?.abort();
    exportProgress?.dismiss();
  });
  async function share() {
    const number = version();
    if (number === undefined || busy() || !publicShare()) return;
    await publish.run(
      { artifactId: props.artifact.id, version: number },
      { onSuccess: () => confirmingShare.set(false) },
    );
  }
  async function unshare() {
    const number = version();
    if (number === undefined || busy()) return;
    await withdraw.run(
      { artifactId: props.artifact.id, version: number },
      { onSettled: () => copied.set(false) },
    );
  }
  function openPreview(event?: PressEvent) {
    const current = url();
    if (current)
      void host.action(() =>
        openLinkOrPickBrowser(current.href, { modifiers: event?.modifiers }),
      );
  }

  function retryPdf() {
    if (!reloadingPdf()) {
      void exportPdf();
      return;
    }
    exportController?.abort();
    exportingPdf.set(false);
    retry.update((attempt) => attempt + 1);
  }

  async function exportPdf() {
    if (downloading()) return;
    if (mode === "frame") {
      frame?.postMessage("eta:print");
      return;
    }
    if (printsInPage) {
      frame?.injectJavaScript("print()");
      return;
    }
    const number = version();
    if (
      (!pdfCapture() && !rendersOnDemand) ||
      number === undefined ||
      exportController
    )
      return;
    const controller = new AbortController();
    exportController = controller;
    exportingPdf.set(true);
    reloadingPdf.set(false);
    const progress = startProgress({
      id: `artifact-pdf-${props.artifact.id}-${number}`,
      icon: "file",
      title: uiText("exportPdf"),
      detail: props.artifact.title,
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
      const savedFile = await saveArtifactFile(
        bytes,
        props.artifact.title,
        number,
        "pdf",
        controller.signal,
        exportBtnRef,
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
          : props.artifact.title,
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
    const current = item();
    const address = host.address();
    if (!current || !address || downloading() || exportingPdf()) return;
    const request = new AbortController();
    downloadRequest = request;
    downloading.set(true);
    downloadProblem.set("");
    const progress = startProgress({
      id: `artifact-zip-${props.artifact.id}-${current.number}`,
      icon: "download",
      title: uiText("download"),
      detail: props.artifact.title,
      onCancel: () => request.abort(),
    });
    downloadProgress = progress;
    try {
      const link = hostUrl(current.archiveUrl, "/artifacts/");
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
      const savedFile = await saveArtifactFile(
        bytes,
        props.artifact.title,
        current.number,
        "zip",
        request.signal,
        downloadBtnRef ?? phoneMenuRef,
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
          : props.artifact.title,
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
  function phoneMenu() {
    return (
      <ActionMenu
        label={uiText("artifactActions")}
        iconSize={icon.lg}
        triggerRef={(node) => {
          phoneMenuRef = node;
        }}
        triggerStyle={{
          width: space[40],
          height: space[40],
          paddingHorizontal: 0,
        }}
      >
        <If when={url()}>
          <ActionItem label={uiText("openInBrowser")} onSelect={openPreview} />
        </If>
        <If when={item()}>
          <ActionItem
            label={uiText(downloading() ? "downloading" : "download")}
            disabled={downloading() || exportingPdf()}
            onSelect={() => void download()}
          />
        </If>
      </ActionMenu>
    );
  }

  return (
    <Modal
      testID="artifact-preview-modal"
      title={props.artifact.title}
      width={modalWidth()}
      height={modalHeight()}
      phone={phone()}
      phonePage={phone()}
      hideHeader={!phone()}
      blurBackdrop={props.layout === "desktop"}
      overPhoneNavigation
      headerActions={phone() ? phoneMenu() : undefined}
      onClose={props.onClose}
    >
      <ArtifactToolbar
        title={props.artifact.title}
        layout={props.layout}
        version={version()}
        versions={artifact().versions}
        item={Boolean(item())}
        hasViewer={item()?.viewer === "iframe"}
        previewReady={Boolean(url())}
        shared={Boolean(item()?.shareUrl)}
        canShare={publicShare()}
        sharing={busy()}
        exportDisabled={
          !url() ||
          (mode === "render" && !pdfCapture()) ||
          exportingPdf() ||
          downloading()
        }
        downloading={downloading()}
        downloadDisabled={!item() || downloading() || exportingPdf()}
        onVersion={version.set}
        onShare={() =>
          item()?.shareUrl ? void unshare() : confirmingShare.set(true)
        }
        onExport={() => void exportPdf()}
        onDownload={() => void download()}
        onExportRef={(node) => {
          exportBtnRef = node;
        }}
        onDownloadRef={(node) => {
          downloadBtnRef = node;
        }}
        onPreview={openPreview}
        onClose={props.onClose}
      />
      {files.writer()}
      <If when={downloadProblem()}>
        <View style={{ ...row, padding: space[8], gap: space[8] }}>
          <Label variant="small" style={{ flex: 1 }} tone="red">
            {downloadProblem()}
          </Label>
          <Button label={uiText("retry")} onPress={() => void download()} />
        </View>
      </If>
      <If when={files.savedPath()}>
        <View style={{ ...row, padding: space[8], gap: space[8] }}>
          <Label variant="small" style={{ flex: 1 }}>
            {uiText("artifactSavedTo", { path: files.savedPath() })}
          </Label>
          <CopyButton
            label={uiText("artifactCopyPath")}
            value={files.savedPath}
          />
        </View>
      </If>
      <If when={publicShare() ? item()?.shareUrl : undefined}>
        {(shareUrl) => (
          <View
            style={{
              ...row,
              padding: space[8],
              gap: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <Label variant="small" lines={1} style={{ flex: 1 }}>
              {shareUrl()}
            </Label>
            <If when={canShare()}>
              <Button
                label={uiText("share")}
                icon="share"
                controlRef={(node) => {
                  shareLinkBtnRef = node;
                }}
                onPress={() =>
                  void host.action(async () => {
                    const address = host.address();
                    if (!address) return;
                    const link = validateArtifactShareUrl(
                      shareUrl(),
                      address.origin,
                    );
                    await showShare({
                      title: props.artifact.title,
                      url: link.href,
                      anchor: shareLinkBtnRef,
                    });
                  })
                }
              />
            </If>
            <Button
              label={copied() ? uiText("copied") : uiText("copyPublicLink")}
              onPress={() =>
                void host.action(async () => {
                  const address = host.address();
                  if (!address) return;
                  const link = validateArtifactShareUrl(
                    shareUrl(),
                    address.origin,
                  );
                  await Clipboard.writeText(link.href);
                  copied.set(true);
                })
              }
            />
          </View>
        )}
      </If>
      <If
        when={problem() !== undefined}
        else={
          <If
            when={previewSettled() ? url() : undefined}
            else={
              <EmptyState
                size="page"
                status={item()?.viewer === "download" ? "empty" : "loading"}
                loading={
                  <DetailSkeleton
                    label={uiText("openingPreview")}
                    style={grow}
                  />
                }
                error={null}
                empty={{
                  art: "artifacts",
                  title: uiText("availableAsAZipDownload"),
                }}
              />
            }
          >
            {(link) =>
              mode === "render" ? (
                <ArtifactPdfPreview
                  url={link()}
                  loading={
                    <EmptyState
                      size="page"
                      status="loading"
                      loading={uiText("openingPreview")}
                      error={null}
                      empty={{ title: uiText("openingPreview") }}
                    />
                  }
                  onCapture={captureReady}
                  onError={rendererFailed}
                />
              ) : mode === "direct" ? (
                <View style={grow}>
                  {/* The renderer lays the page out at its own width, so it can sit under the
                      page the user sees, for as long as an export needs it. */}
                  <If when={rendering()}>
                    <View style={fill}>
                      <ArtifactPdfPreview
                        url={link()}
                        loading={
                          <EmptyState
                            size="page"
                            status="loading"
                            loading={uiText("openingPreview")}
                            error={null}
                            empty={{ title: uiText("openingPreview") }}
                          />
                        }
                        onCapture={captureReady}
                        onError={rendererFailed}
                      />
                    </View>
                  </If>
                  <View
                    testID="artifact-preview-surface"
                    style={{
                      ...fill,
                      backgroundColor: artifactPreviewBackdrop,
                    }}
                  >
                    <WebView
                      src={link().href}
                      incognito
                      style={{
                        ...grow,
                        backgroundColor: artifactPreviewBackdrop,
                      }}
                      ref={(node) => {
                        frame = node;
                      }}
                      onError={(error) => rendererProblem.set(error)}
                    />
                  </View>
                </View>
              ) : (
                <WebView
                  html={previewDocument(link())}
                  incognito
                  style={grow}
                  ref={(node) => {
                    frame = node;
                  }}
                  onError={(error) => rendererProblem.set(error)}
                />
              )
            }
          </If>
        }
      >
        <EmptyState
          size="page"
          status="error"
          loading={null}
          error={{
            title: uiText("previewUnavailable"),
            description:
              problem() === "noVersion"
                ? uiText("previewNoVersion")
                : `${problemText(problem())} ${uiText("previewSafe")}`,
            problem: problem() === "noVersion" ? undefined : problem(),
            retry:
              problem() === "noVersion"
                ? undefined
                : () => retry.update((attempt) => attempt + 1),
            actions: url()
              ? [{ label: uiText("openInBrowser"), onPress: openPreview }]
              : undefined,
          }}
          empty={{ title: uiText("previewUnavailable") }}
        />
      </If>
      <If when={publicShare() && confirmingShare()}>
        <Modal
          title={uiText("shareThisVersionPublicly")}
          phone={phone()}
          sheet={phone()}
          onClose={() => confirmingShare.set(false)}
        >
          <View style={{ padding: space[16], gap: space[8] }}>
            <Label>{uiText("anyoneWithTheLinkCanOpen")}</Label>
            <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
              <Button
                label={uiText("cancel")}
                disabled={busy()}
                onPress={() => confirmingShare.set(false)}
              />
              <Button
                label={uiText("sharePublicly")}
                tone="primary"
                busy={busy()}
                onPress={() => void share()}
              />
            </View>
          </View>
        </Modal>
      </If>
    </Modal>
  );
}
