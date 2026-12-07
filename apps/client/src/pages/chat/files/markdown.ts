/**
 * Markdown preview: which image refs of a Markdown file point back into its
 * own project, and where they live. The rendering itself is `TextView`'s —
 * `Markdown` draws the document and a `renderImage` asks here per image, the
 * way the skills reader draws its documents.
 */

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
