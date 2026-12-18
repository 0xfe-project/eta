import type { ArtifactVersionView, ArtifactView } from "@eta/client-contracts";
import { platform } from "nsh";
import { uiText } from "../i18n";
import { light } from "./theme";

/**
 * Default opaque paper canvas behind direct `<WebView>` artifact previews.
 * Matches `previewDocument` (`background:#fff`) so HTML/Markdown artifacts without
 * an explicit page background do not inherit a dark modal backdrop in Dark mode.
 */
export const artifactPreviewBackdrop = light.canvas;

export type ArtifactPreviewMode = "frame" | "direct" | "render";

export type ArtifactFileExtension = "pdf" | "zip";

export type CaptureArtifactPdf = (signal: AbortSignal) => Promise<Uint8Array>;

export class ArtifactPdfResourcesError extends Error {
  constructor() {
    super(uiText("artifactPdfResourcesError"));
  }
}

export type ArtifactPreviewTarget = Pick<ArtifactView, "id" | "title"> & {
  versions?: ArtifactView["versions"];
};

export interface ResolvedArtifactState {
  title: string;
  versions: ArtifactVersionView[];
  latestNumber: number | undefined;
  version: number | undefined;
  entry: ArtifactVersionView | undefined;
  hasViewer: boolean;
  isDownloadOnly: boolean;
  hasNoVersion: boolean;
}

/**
 * Sandboxed HTML document framing a web artifact preview URL and relaying `eta:print`
 * messages from the outer app into the nested iframe.
 */
export function previewDocument(url: URL): string {
  const src = url.href
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
  return `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${url.origin}; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>html,body,iframe{border:0;margin:0;width:100%;height:100%;display:block;background:#fff}</style>
<iframe title="Artifact" src="${src}" sandbox="allow-scripts allow-forms allow-modals allow-downloads" referrerpolicy="no-referrer" allow="camera 'none'; microphone 'none'"></iframe>
<script>addEventListener("message",e=>{
  if(e.source!==document.querySelector("iframe").contentWindow && e.data==="eta:print"){
    document.querySelector("iframe").contentWindow.postMessage({type:"eta:print"},"*");
  }
})</script>`;
}

/**
 * Platform-specific rendering & PDF export capability flags:
 * - `frame` (web): sandboxed iframe wrapper + `eta:print` postMessage.
 * - `render` (HarmonyOS): `ArtifactPdfPreview` document renderer.
 * - `direct` (desktop & mobile native): direct `WebView`; desktops call `print()`, phones mount
 *   `ArtifactPdfPreview` on demand while exporting PDF.
 */
export function artifactPreviewPlatform(): {
  mode: ArtifactPreviewMode;
  printsInPage: boolean;
  rendersOnDemand: boolean;
} {
  const mode: ArtifactPreviewMode =
    platform.os === "web"
      ? "frame"
      : platform.name === "harmonyos"
        ? "render"
        : "direct";
  const printsInPage =
    mode === "direct" &&
    (platform.os === "macos" ||
      platform.os === "windows" ||
      platform.os === "linux");
  const rendersOnDemand = mode === "direct" && !printsInPage;
  return { mode, printsInPage, rendersOnDemand };
}

/** Localized version label marking the newest version when applicable. */
export function artifactVersionLabel(
  number: number,
  latestNumber?: number,
): string {
  return uiText("artifactVersionOption", {
    number,
    latest: number === latestNumber ? uiText("latestArtifactVersion") : "",
  });
}

/** Safe export filename `<title>-v<version>.<extension>`. */
export function artifactFilename(
  title: string,
  version: number,
  extension: ArtifactFileExtension,
): string {
  const cleaned = Array.from(title.replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").trim())
    .slice(0, 48)
    .join("");
  return `${cleaned.replace(/^\.+|[. ]+$/g, "") || "Artifact"}-v${version}.${extension}`;
}

/**
 * Where a saved file went: its full path (empty when the share sheet took it), its name there,
 * whether that is the Downloads folder, and the Downloads folder it could not be written into.
 */
export interface SavedFile {
  path: string;
  name: string;
  downloads: boolean;
  outside?: string;
}

/** The completed notification for a desktop save, or nothing for the share sheet and app storage elsewhere. */
export function savedNotice(saved: SavedFile | undefined) {
  if (saved?.downloads)
    return {
      title: uiText("savedToDownloads", { name: saved.name }),
      detail: undefined,
      path: saved.path,
      showWhenQuick: true,
    };
  if (saved?.outside)
    return {
      title: uiText("savedOutsideDownloads", { name: saved.name }),
      detail: uiText(
        saved.path ? "downloadsOutsideHomeStored" : "downloadsOutsideHome",
        { path: saved.outside },
      ),
      path: saved.path || undefined,
      showWhenQuick: true,
    };
  return undefined;
}

/** Reads a fetch response body into bytes, reporting determinate 0..1 progress when Content-Length is known. */
export async function readResponseBytes(
  response: Response,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  const lengthHeader = response.headers.get("content-length");
  const total = lengthHeader ? Number(lengthHeader) : 0;
  const reader =
    total > 0 && Number.isFinite(total) && response.body?.getReader
      ? response.body.getReader()
      : undefined;
  if (!reader) return new Uint8Array(await response.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let received = 0;
  onProgress?.(0);
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onProgress?.(Math.min(1, received / total));
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Resolves live artifact metadata, version list, selected version entry, and viewer mode
 * by merging the caller's target with reactive `host.artifacts()` records.
 */
export function resolveArtifactState(
  target: ArtifactPreviewTarget,
  hostArtifacts: readonly ArtifactView[],
  selectedVersion?: number,
): ResolvedArtifactState {
  const live = hostArtifacts.find((item) => item.id === target.id);
  const versions = live?.versions ?? target.versions ?? [];
  const latestNumber = versions[0]?.number;
  const version = selectedVersion ?? latestNumber;
  const entry =
    version !== undefined
      ? versions.find((candidate) => candidate.number === version)
      : undefined;
  const isDownloadOnly = entry?.viewer === "download";
  const hasViewer = entry ? entry.viewer === "iframe" : version !== undefined;
  const hasNoVersion =
    version === undefined &&
    (live !== undefined || target.versions !== undefined);
  return {
    title: live?.title ?? target.title,
    versions,
    latestNumber,
    version,
    entry,
    hasViewer,
    isDownloadOnly,
    hasNoVersion,
  };
}
