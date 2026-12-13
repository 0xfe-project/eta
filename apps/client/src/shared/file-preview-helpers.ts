import { imageTarget, linkTarget } from "../services/local-target";
import { formatFileSize } from "./file-format";

/** Leading window read by the host for large text files (matches `MAX_PREVIEW_BYTES`). */
export const MAX_PREVIEW_BYTES = 256 * 1024;

/**
 * The project-relative path an image ref of the Markdown file at `mdPath` points at, or
 * `undefined` when it is not one: a URL, an absolute path, a Windows path, or one whose
 * `..` climbs out of the project. `./` and `../` are read against `mdPath`'s directory,
 * as a Markdown viewer would.
 */
export function resolveMarkdownImage(
  mdPath: string,
  ref: string,
): string | undefined {
  if (
    !ref ||
    ref.startsWith("/") ||
    /^[a-z][a-z0-9+.-]*:/i.test(ref) ||
    /^[a-z]:/i.test(ref) ||
    /[\\?]/.test(ref) ||
    Array.from(ref).some((part) => part.charCodeAt(0) < 32)
  )
    return;
  // A ref may name its file with escapes (`My%20Image.png`); a `%` that is not
  // an escape is a legal file name, so decoding is best-effort.
  let decoded = ref;
  try {
    decoded = decodeURIComponent(ref);
  } catch {
    // keep the ref as written
  }
  const parts = mdPath.split("/").slice(0, -1);
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length ? parts.join("/") : undefined;
}

/**
 * The project-relative path a link of the Markdown file at `mdPath` points at,
 * or `undefined` when it is not one — a URL, an absolute path, a Windows path,
 * or one whose `..` climbs out of the project — with the same bounds an image
 * ref keeps. A `#fragment` is dropped, so a heading link opens the file; the
 * view lands at its top, it does not scroll to the heading.
 */
export function resolveMarkdownLink(
  mdPath: string,
  ref: string,
): string | undefined {
  return resolveMarkdownImage(mdPath, ref.split("#")[0]);
}

/** Formats the subtitle line shown beneath a file/folder preview title. */
export function formatFilePreviewSubtitle(params: {
  where?: { machine: string; path: string };
  activePath: string;
  size?: number;
}): string {
  const parts = [
    params.where
      ? `${params.where.machine}:${params.where.path}`
      : params.activePath,
  ];
  if (params.size !== undefined) parts.push(formatFileSize(params.size));
  return parts.join(" · ");
}

/** Resolves a link press inside a Markdown file preview. */
export function resolvePreviewLinkAction(
  mdPath: string,
  url: string,
  machine?: boolean,
):
  | { kind: "anchor" }
  | { kind: "external"; url: string }
  | { kind: "path"; path: string }
  | { kind: "unavailable" } {
  if (url.startsWith("#")) return { kind: "anchor" };
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^[a-z]:/i.test(url))
    return { kind: "external", url };
  const local = linkTarget(url);
  const target =
    resolveMarkdownLink(mdPath, url) ??
    (machine && local.kind === "local" ? local.path : undefined);
  return target ? { kind: "path", path: target } : { kind: "unavailable" };
}

/** Resolves an image ref inside a Markdown file preview to a readable path, if any. */
export function resolvePreviewImageTarget(
  mdPath: string,
  src: string,
  machine?: boolean,
): string | undefined {
  const local = imageTarget(src);
  return (
    resolveMarkdownImage(mdPath, src) ??
    (machine && local.kind === "local" ? local.path : undefined)
  );
}
