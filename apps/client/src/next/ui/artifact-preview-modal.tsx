import type { ArtifactResults } from "@eta/client-contracts";
import type { PressEvent, ViewRef, WebViewRef } from "nsh";
import type {
  ArtifactPreviewTarget,
  CaptureArtifactPdf,
} from "../../shared/artifact-preview";
import type { ProgressHandle } from "../../shared/progress-store";
import type { KubaiIconName } from "./kubai-icon";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  platform,
  signal,
  untracked,
  View,
  WebView,
  windowSize,
} from "nsh";
import { createArtifactFileSaver } from "../../app/artifact-file-saver";
import { ArtifactPdfPreview } from "../../app/artifact-pdf-preview";
import { uiText, useText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import {
  ArtifactPdfResourcesError,
  artifactPreviewBackdrop,
  artifactPreviewPlatform,
  artifactVersionLabel,
  previewDocument,
  readResponseBytes,
  resolveArtifactState,
  savedNotice,
} from "../../shared/artifact-preview";
import { openExternalLink, openLinkOrPickBrowser } from "../../shared/browsers";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { settled } from "../../shared/pending";
import { canHover } from "../../shared/pointer";
import {
  canShareArtifact,
  hostArtifactUrl,
  validateArtifactShareUrl,
} from "../../shared/preview-url";
import { startProgress } from "../../shared/progress-store";
import { showShare, useShareAvailable } from "../../shared/system-share";
import {
  colors,
  fill,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../shared/theme";
import { showToast } from "../../shared/toast-store";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextEmptyState } from "./load-state";
import { Modal, NextPhonePage } from "./modal";
import { NextPopover } from "./popover";
import { NextSelect } from "./select";
import { NextDetailSkeleton } from "./skeleton";
import { NextStatusBanner } from "./status-banner";
import { NextText } from "./text";

const toolbarHeight = control.touch;
const shareBannerHeight = 36;
const versionSelectMinWidth = 128;
const phoneVersionSelectMinWidth = 92;
const phoneMenuMinWidth = 188;

function PhoneMenuItem(props: {
  label: string;
  icon: KubaiIconName;
  iconTone?: Parameters<typeof KubaiIcon>[0]["tone"];
  active?: boolean;
  disabled?: boolean;
  testID?: string;
  onPress: (event: PressEvent) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View
      testID={props.testID}
      role="menuitem"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onPress={props.disabled ? undefined : props.onPress}
      hoverStyle={
        props.disabled || !canHover
          ? undefined
          : { backgroundColor: el().cardHover }
      }
      activeStyle={
        props.disabled
          ? undefined
          : { backgroundColor: el().cardHover, opacity: opacity.hover }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        gap: space[8],
        minHeight: control.lg,
        paddingHorizontal: space[12],
        borderRadius: radius.sm,
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <KubaiIcon
        name={props.icon}
        sm
        tone={props.iconTone ?? (props.active ? "green" : undefined)}
      />
      <NextText
        variant="small"
        tone={props.active ? "green" : "ink"}
        weight={weight.medium}
        lines={1}
        style={{ flex: 1, minWidth: 0 }}
      >
        {props.label}
      </NextText>
    </View>
  );
}

function ToolbarButton(props: {
  label: string;
  accessibilityLabel?: string;
  icon: KubaiIconName;
  iconTone?: Parameters<typeof KubaiIcon>[0]["tone"];
  active?: boolean;
  disabled?: boolean;
  grouped?: boolean;
  testID?: string;
  buttonRef?: (node: ViewRef) => void;
  onPress: (event: PressEvent) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const grouped = () => Boolean(props.grouped);
  return (
    <View
      ref={props.buttonRef}
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: props.disabled }}
      activeStyle={props.disabled ? undefined : { opacity: opacity.hover }}
      onPress={props.disabled ? undefined : props.onPress}
      hoverStyle={
        props.disabled
          ? undefined
          : {
              backgroundColor: grouped()
                ? props.active
                  ? el().card
                  : el().isDark
                    ? el().cardHover
                    : c().selected
                : el().cardHover,
            }
      }
      focusVisibleStyle={focusRing(c(), grouped() ? "inset" : "ring")}
      style={{
        ...row,
        gap: space[4],
        height: grouped() ? control.sm : control.md,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        flexShrink: 0,
        ...(grouped()
          ? props.active
            ? el().cardStyle
            : el().cardGhostStyle
          : el().cardStyle),
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <KubaiIcon
        name={props.icon}
        sm
        tone={props.iconTone ?? (props.active ? "green" : undefined)}
      />
      <NextText
        variant="small"
        tone={props.active ? "green" : grouped() ? "mutedInk" : "ink"}
        weight={weight.medium}
      >
        {props.label}
      </NextText>
    </View>
  );
}

/**
 * Full-bleed Next UI artifact preview modal with full Legacy parity:
 * - Single clean `popoverStyle` modal container (`hideHeader` + `flush`, zero nested border)
 * - Compact 44px single-row Colorful toolbar with title, live version switcher, Share/Unshare,
 *   Export PDF, Open in Browser (`Option/Alt+Click` browser picker), Download ZIP, and Close
 * - Flush share-link / saved-path / download-error banners directly beneath the toolbar
 * - Edge-to-edge WebView / sandboxed iframe / HarmonyOS renderer / download-only / error views
 */
export function ArtifactPreviewModal(props: {
  artifact: ArtifactPreviewTarget;
  version?: number;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const canShare = useShareAvailable();
  const { mode, printsInPage, rendersOnDemand } = artifactPreviewPlatform();

  follow(() => "artifacts");

  const selectedVersion = signal<number | undefined>(
    props.version ?? props.artifact.versions?.[0]?.number,
  );
  let lastArtifactKey = `${props.artifact.id}:${props.version ?? ""}`;
  effect(() => {
    const nextKey = `${props.artifact.id}:${props.version ?? ""}`;
    if (nextKey !== lastArtifactKey) {
      lastArtifactKey = nextKey;
      selectedVersion.set(
        props.version ??
          untracked(
            () =>
              host.artifacts().find((entry) => entry.id === props.artifact.id)
                ?.versions[0]?.number,
          ) ??
          props.artifact.versions?.[0]?.number,
      );
    }
  });
  effect(() => {
    if (selectedVersion() !== undefined) return;
    const first = host
      .artifacts()
      .find((entry) => entry.id === props.artifact.id)?.versions[0]?.number;
    if (first !== undefined) selectedVersion.set(first);
  });

  const state = computed(() =>
    resolveArtifactState(props.artifact, host.artifacts(), selectedVersion()),
  );
  const title = computed(() => state().title);
  const versions = computed(() => state().versions);
  const latestNumber = computed(() => state().latestNumber);
  const version = computed(() => state().version);
  const item = computed(() => state().entry);
  const publicShare = computed(() =>
    canShareArtifact(host.address()?.origin, item()?.shareUrl),
  );
  const hasViewer = computed(() => state().hasViewer);
  const isDownloadOnly = computed(() => state().isDownloadOnly);
  const hasNoVersion = computed(() => state().hasNoVersion);

  const url = signal<URL | undefined>(undefined);
  /** Why the preview did not open: the raw failure, or `"noVersion"` for an artifact with none. */
  const problem = signal<unknown>(undefined);
  const retry = signal(0);
  const busy = signal(false);
  const copied = signal(false);
  const confirmingShare = signal(false);
  const phoneMenuOpen = signal(false);
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const files = createArtifactFileSaver();
  const saveArtifactFile = files.save;
  const downloading = signal(false);
  const downloadProblem = signal("");
  let downloadRequest: AbortController | undefined;
  let downloadProgress: ProgressHandle | undefined;
  const viewer = computed(() => item()?.viewer);
  const previewSettled = settled(
    () => Boolean(url()) || Boolean(problem()) || viewer() === "download",
  );
  const pdfCapture = signal<CaptureArtifactPdf>();
  const exportingPdf = signal(false);
  const reloadingPdf = signal(false);
  let exportController: AbortController | undefined;
  let exportProgress: ProgressHandle | undefined;
  let exportPdfBtnRef: ViewRef | undefined;
  let downloadBtnRef: ViewRef | undefined;
  let phoneMenuRef: ViewRef | undefined;
  let nativeShareLinkBtnRef: ViewRef | undefined;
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
    else problem.set(message);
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

  cleanup(() => {
    exportController?.abort();
    exportProgress?.dismiss();
    downloadRequest?.abort();
    downloadProgress?.dismiss();
  });

  effect(() => {
    retry();
    const number = version();
    const isDownload = isDownloadOnly();
    const noVersion = hasNoVersion();
    const address = host.address();
    let active = true;
    cleanup(() => {
      active = false;
      downloadRequest?.abort();
      downloadProgress?.dismiss();
    });
    url.set(undefined);
    problem.set(undefined);
    copied.set(false);
    pdfCapture.set(undefined);
    downloadProblem.set("");
    files.savedPath.set("");
    exportController?.abort();
    exportProgress?.dismiss();
    if (noVersion) {
      problem.set("noVersion");
      return;
    }
    if (isDownload || number === undefined) return;
    if (!address) {
      problem.set(new Error("not connected"));
      return;
    }
    void host
      .call<ArtifactResults["preview"]>("artifacts", "preview", {
        artifactId: props.artifact.id,
        version: number,
      })
      .then((result) => {
        if (active) url.set(hostArtifactUrl(host, result.url, "/preview/"));
      })
      .catch((error: unknown) => {
        if (active) problem.set(error ?? new Error("failed"));
      });
  });

  async function share() {
    const number = version();
    if (number === undefined || busy() || !publicShare()) return;
    busy.set(true);
    const result = await host.action(() =>
      host.call<ArtifactResults["share"]>("artifacts", "share", {
        artifactId: props.artifact.id,
        version: number,
      }),
    );
    busy.set(false);
    if (result) confirmingShare.set(false);
  }

  async function unshare() {
    const number = version();
    if (number === undefined || busy()) return;
    busy.set(true);
    await host.action(() =>
      host.call("artifacts", "unshare", {
        artifactId: props.artifact.id,
        version: number,
      }),
    );
    copied.set(false);
    busy.set(false);
  }

  function openPreview(event?: PressEvent) {
    const current = url();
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
      detail: untracked(title),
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
        untracked(title),
        number,
        "pdf",
        controller.signal,
        exportPdfBtnRef ?? phoneMenuRef,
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
          : untracked(title),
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
      detail: untracked(title),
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
      const savedFile = await saveArtifactFile(
        bytes,
        untracked(title),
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
          : untracked(title),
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

  const hairlineColor = () => (el().isDark ? el().surfaceBorder : c().border);
  const versionOptions = () =>
    versions().map((entry) => ({
      value: String(entry.number),
      label: artifactVersionLabel(entry.number, latestNumber()),
    }));

  const exportDisabled = () =>
    !url() ||
    (mode === "render" && !pdfCapture()) ||
    exportingPdf() ||
    downloading();
  const downloadDisabled = () => !item() || downloading() || exportingPdf();

  const previewBody = () => (
    <>
      {files.writer()}

      <If when={downloadProblem()}>
        <NextStatusBanner
          testID="next-artifact-download-error"
          tone="danger"
          flush="bottom"
          compact
          lines={1}
          role="alert"
          message={downloadProblem()}
          style={{
            height: shareBannerHeight,
            paddingVertical: 0,
            justifyContent: "center",
            borderBottomWidth: border.hair,
            borderColor: hairlineColor(),
            flexShrink: 0,
          }}
          trailing={
            <ToolbarButton
              label={uiText("retry")}
              icon="refresh"
              iconTone="red"
              onPress={() => void download()}
            />
          }
        />
      </If>

      <If when={files.savedPath()}>
        <View
          testID="next-artifact-saved-banner"
          style={{
            ...row,
            height: shareBannerHeight,
            paddingHorizontal: space[12],
            gap: space[8],
            backgroundColor: el().recessed,
            borderBottomWidth: border.hair,
            borderColor: hairlineColor(),
            flexShrink: 0,
          }}
        >
          <NextText
            variant="caption"
            tone="mutedInk"
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {uiText("artifactSavedTo", { path: files.savedPath() })}
          </NextText>
          <ToolbarButton
            label={uiText("artifactCopyPath")}
            icon="copy"
            onPress={() =>
              void Clipboard.writeText(files.savedPath())
                .then(() => showToast({ title: uiText("copied") }))
                .catch(() => {})
            }
          />
        </View>
      </If>

      <If when={publicShare() ? item()?.shareUrl : undefined}>
        {(shareUrl) => (
          <View
            testID="next-artifact-share-banner"
            style={{
              ...row,
              height: shareBannerHeight,
              paddingHorizontal: space[12],
              gap: space[8],
              backgroundColor: el().recessed,
              borderBottomWidth: border.hair,
              borderColor: hairlineColor(),
              flexShrink: 0,
            }}
          >
            <KubaiIcon name="link" sm tone="green" />
            <NextText
              variant="caption"
              tone="mutedInk"
              mono
              lines={1}
              style={{ flex: 1, minWidth: 0 }}
            >
              {shareUrl()}
            </NextText>
            <If when={canShare()}>
              <View
                ref={(node) => {
                  nativeShareLinkBtnRef = node;
                }}
                testID="next-artifact-native-share-btn"
                role="button"
                accessibilityLabel={uiText("share")}
                onPress={() =>
                  void host.action(async () => {
                    const address = host.address();
                    if (!address) return;
                    const link = validateArtifactShareUrl(
                      shareUrl(),
                      address.origin,
                    );
                    await showShare({
                      title: title(),
                      url: link.href,
                      anchor: nativeShareLinkBtnRef,
                    });
                  })
                }
                hoverStyle={{ backgroundColor: el().cardHover }}
                activeStyle={{
                  backgroundColor: el().cardHover,
                  opacity: opacity.hover,
                }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  ...el().cardStyle,
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="share" sm />
                <NextText variant="caption" weight={weight.medium}>
                  {uiText("share")}
                </NextText>
              </View>
            </If>
            <View
              testID="next-artifact-copy-share-btn"
              role="button"
              accessibilityLabel={
                copied() ? uiText("copied") : uiText("copyPublicLink")
              }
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
                  showToast({ title: uiText("copied") });
                })
              }
              hoverStyle={{ backgroundColor: el().cardHover }}
              activeStyle={{
                backgroundColor: el().cardHover,
                opacity: opacity.hover,
              }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                ...el().cardStyle,
                flexShrink: 0,
                cursor: "pointer",
              }}
            >
              <KubaiIcon
                name={copied() ? "check" : "copy"}
                sm
                tone={copied() ? "green" : undefined}
              />
              <NextText variant="caption" weight={weight.medium}>
                {copied() ? uiText("copied") : uiText("copyPublicLink")}
              </NextText>
            </View>
          </View>
        )}
      </If>

      <View style={grow}>
        <If
          when={problem() !== undefined}
          else={
            <If
              when={previewSettled() ? url() : undefined}
              else={
                <NextEmptyState
                  testID={
                    item()?.viewer === "download"
                      ? "next-artifact-download-only"
                      : "next-artifact-preview-loading"
                  }
                  size="page"
                  status={item()?.viewer === "download" ? "empty" : "loading"}
                  loading={
                    <NextDetailSkeleton
                      label={uiText("openingPreview")}
                      style={grow}
                    />
                  }
                  error={null}
                  empty={{
                    icon: "download",
                    title: uiText("availableAsAZipDownload"),
                    actions: item()
                      ? [
                          {
                            testID: "next-artifact-download-only-btn",
                            label: uiText(
                              downloading() ? "downloading" : "download",
                            ),
                            icon: "download",
                            onPress: () => void download(),
                          },
                        ]
                      : undefined,
                  }}
                />
              }
            >
              {(link) => (
                <View testID="next-artifact-preview-frame" style={grow}>
                  {mode === "render" ? (
                    <ArtifactPdfPreview
                      url={link()}
                      loading={
                        <NextDetailSkeleton
                          label={uiText("openingPreview")}
                          style={grow}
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
                            onCapture={captureReady}
                            onError={rendererFailed}
                          />
                        </View>
                      </If>
                      <View
                        testID="next-artifact-preview-surface"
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
                          onError={(error) => problem.set(error)}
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
                      onError={(error) => problem.set(error)}
                    />
                  )}
                </View>
              )}
            </If>
          }
        >
          <NextEmptyState
            testID="next-artifact-preview-error"
            size="page"
            status="error"
            loading={null}
            error={{
              title: uiText("previewUnavailable"),
              description:
                problem() === "noVersion"
                  ? uiText("previewNoVersion")
                  : `${problemText(problem())} ${uiText("previewSafe")}`,
              retry:
                problem() === "noVersion"
                  ? undefined
                  : () => retry.update((attempt) => attempt + 1),
              actions: url()
                ? [
                    {
                      testID: "next-artifact-error-open-btn",
                      label: uiText("openInBrowser"),
                      icon: "external",
                      onPress: () => openPreview(),
                    },
                  ]
                : undefined,
            }}
            empty={{ title: uiText("previewUnavailable") }}
          />
        </If>
      </View>

      <If when={publicShare() && confirmingShare()}>
        <Modal
          testID="next-artifact-share-confirm"
          title={uiText("shareThisVersionPublicly")}
          dismissible={!busy()}
          onClose={() => confirmingShare.set(false)}
          footer={
            <>
              <View />
              <View style={{ ...row, gap: space[8] }}>
                <View
                  role="button"
                  accessibilityLabel={uiText("cancel")}
                  accessibilityState={{ disabled: busy() }}
                  onPress={
                    busy() ? undefined : () => confirmingShare.set(false)
                  }
                  hoverStyle={
                    busy() ? undefined : { backgroundColor: el().cardHover }
                  }
                  activeStyle={
                    busy()
                      ? undefined
                      : {
                          backgroundColor: el().cardHover,
                          opacity: opacity.hover,
                        }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...el().cardStyle,
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <NextText variant="small" tone="mutedInk">
                    {uiText("cancel")}
                  </NextText>
                </View>
                <View
                  testID="next-artifact-share-confirm-btn"
                  role="button"
                  accessibilityLabel={uiText("sharePublicly")}
                  accessibilityState={{ busy: busy(), disabled: busy() }}
                  onPress={busy() ? undefined : () => void share()}
                  hoverStyle={busy() ? undefined : { opacity: opacity.hover }}
                  activeStyle={busy() ? undefined : { opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {uiText("sharePublicly")}
                  </NextText>
                </View>
              </View>
            </>
          }
        >
          <NextText variant="small" tone="mutedInk">
            {uiText("anyoneWithTheLinkCanOpen")}
          </NextText>
        </Modal>
      </If>
    </>
  );

  return (
    <If
      when={isPhone()}
      else={
        <Modal
          testID="next-artifact-preview-modal"
          title={title()}
          width="100%"
          scroll={false}
          hideHeader
          flush
          panelStyle={{ height: "100%" }}
          onClose={props.onClose}
        >
          <View
            testID="next-artifact-preview-toolbar"
            style={{
              ...row,
              height: toolbarHeight,
              paddingHorizontal: space[12],
              gap: space[8],
              backgroundColor: el().popover,
              borderBottomWidth: border.hair,
              borderColor: hairlineColor(),
              flexShrink: 0,
            }}
          >
            <View style={{ ...row, flex: 1, minWidth: 0, gap: space[8] }}>
              <KubaiIcon name="artifact" sm />
              <NextText
                variant="small"
                weight={weight.strong}
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {title()}
              </NextText>
            </View>

            <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
              <If when={versions().length > 0}>
                <NextSelect
                  testID="next-artifact-version-select"
                  popupTestID="next-artifact-version-list"
                  label={uiText("artifactVersion")}
                  value={version() !== undefined ? String(version()) : ""}
                  options={versionOptions()}
                  minWidth={versionSelectMinWidth}
                  align="end"
                  onChange={(next) => selectedVersion.set(Number(next))}
                />
              </If>

              <View
                testID="next-artifact-action-group"
                role="group"
                style={{
                  ...row,
                  padding: space[2],
                  gap: space[2],
                  borderRadius: radius.lg,
                  backgroundColor: el().isDark ? el().canvas : c().selectedSoft,
                  borderWidth: el().isDark ? border.hair : 0,
                  borderColor: el().isDark ? el().surfaceBorder : undefined,
                  flexShrink: 0,
                }}
              >
                <If when={publicShare() || item()?.shareUrl}>
                  <ToolbarButton
                    grouped
                    testID="next-artifact-share-btn"
                    label={
                      item()?.shareUrl
                        ? uiText("unshare")
                        : uiText("sharePublicly")
                    }
                    icon="globe"
                    active={Boolean(item()?.shareUrl)}
                    disabled={busy() || !item()}
                    onPress={() =>
                      item()?.shareUrl
                        ? void unshare()
                        : confirmingShare.set(true)
                    }
                  />
                </If>

                <If when={hasViewer()}>
                  <ToolbarButton
                    grouped
                    testID="next-artifact-export-pdf-btn"
                    buttonRef={(node) => {
                      exportPdfBtnRef = node;
                    }}
                    label={uiText("exportPdf")}
                    icon="printer"
                    disabled={exportDisabled()}
                    onPress={() => void exportPdf()}
                  />
                </If>

                <If when={hasViewer()}>
                  <ToolbarButton
                    grouped
                    testID="next-artifact-open-browser-btn"
                    label={text("nextOpen")}
                    accessibilityLabel={text("nextOpenInBrowser")}
                    icon="external"
                    disabled={!url()}
                    onPress={(event) => openPreview(event)}
                  />
                </If>

                <ToolbarButton
                  grouped
                  testID="next-artifact-download-btn"
                  buttonRef={(node) => {
                    downloadBtnRef = node;
                  }}
                  label={uiText(downloading() ? "downloading" : "download")}
                  icon="download"
                  disabled={downloadDisabled()}
                  onPress={() => void download()}
                />
              </View>

              <View
                testID="next-artifact-close-btn"
                role="button"
                accessibilityLabel="Close"
                onPress={props.onClose}
                hoverStyle={{ backgroundColor: el().cardHover }}
                activeStyle={{
                  backgroundColor: el().cardHover,
                  opacity: opacity.hover,
                }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.md,
                  height: control.md,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <KubaiIcon name="close" sm />
              </View>
            </View>
          </View>
          {previewBody()}
        </Modal>
      }
    >
      <NextPhonePage
        testID="next-artifact-preview-modal"
        headerTestID="next-artifact-phone-header"
        closeTestID="next-artifact-close-btn"
        title={title()}
        scroll={false}
        flush
        background="popover"
        onClose={props.onClose}
        headerActions={
          <>
            <If when={versions().length > 0}>
              <NextSelect
                testID="next-artifact-version-select"
                popupTestID="next-artifact-version-list"
                label={uiText("artifactVersion")}
                value={version() !== undefined ? String(version()) : ""}
                options={versionOptions()}
                minWidth={phoneVersionSelectMinWidth}
                align="end"
                onChange={(next) => selectedVersion.set(Number(next))}
              />
            </If>
            <NextPopover
              open={phoneMenuOpen()}
              placement="bottom"
              align="end"
              onOpenChange={phoneMenuOpen.set}
              popupStyle={{
                minWidth: phoneMenuMinWidth,
                padding: space[4],
              }}
              trigger={
                <View
                  ref={(node) => {
                    phoneMenuRef = node;
                  }}
                  testID="next-artifact-phone-menu-btn"
                  role="button"
                  accessibilityLabel={uiText("artifactActions")}
                  accessibilityState={{ expanded: phoneMenuOpen() }}
                  onPress={() => phoneMenuOpen.set(!phoneMenuOpen())}
                  hitSlop={(control.touch - control.lg) / 2}
                  hoverStyle={
                    canHover ? { backgroundColor: el().cardHover } : undefined
                  }
                  activeStyle={{
                    backgroundColor: el().cardHover,
                    opacity: opacity.hover,
                  }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    width: control.lg,
                    height: control.lg,
                    borderRadius: radius.md,
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    flexShrink: 0,
                  }}
                >
                  <KubaiIcon name="more" sm />
                </View>
              }
            >
              <View testID="next-artifact-phone-menu" style={{ gap: space[2] }}>
                <If when={publicShare() || item()?.shareUrl}>
                  <PhoneMenuItem
                    testID="next-artifact-share-btn"
                    label={
                      item()?.shareUrl
                        ? uiText("unshare")
                        : uiText("sharePublicly")
                    }
                    icon="globe"
                    active={Boolean(item()?.shareUrl)}
                    disabled={busy() || !item()}
                    onPress={() => {
                      phoneMenuOpen.set(false);
                      if (item()?.shareUrl) void unshare();
                      else confirmingShare.set(true);
                    }}
                  />
                </If>
                <If when={hasViewer()}>
                  <PhoneMenuItem
                    testID="next-artifact-export-pdf-btn"
                    label={uiText("exportPdf")}
                    icon="printer"
                    disabled={exportDisabled()}
                    onPress={() => {
                      phoneMenuOpen.set(false);
                      void exportPdf();
                    }}
                  />
                </If>
                <If when={hasViewer()}>
                  <PhoneMenuItem
                    testID="next-artifact-open-browser-btn"
                    label={text("nextOpenInBrowser")}
                    icon="external"
                    disabled={!url()}
                    onPress={(event) => {
                      phoneMenuOpen.set(false);
                      openPreview(event);
                    }}
                  />
                </If>
                <PhoneMenuItem
                  testID="next-artifact-download-btn"
                  label={uiText(downloading() ? "downloading" : "download")}
                  icon="download"
                  disabled={downloadDisabled()}
                  onPress={() => {
                    phoneMenuOpen.set(false);
                    void download();
                  }}
                />
              </View>
            </NextPopover>
          </>
        }
      >
        {previewBody()}
      </NextPhonePage>
    </If>
  );
}
