// What a link or an image of shown text points at: a site or another app (opened as before), a
// heading of the same text, or a file on the machine the conversation's project is on, which the
// app shows itself. Pure: the tests read it as written.

/** A link's or an image's target. */
export type LocalTarget =
  | { kind: "external"; url: string }
  | { kind: "anchor" }
  | {
      kind: "local";
      /** As the machine reads it: absolute, `~`, a drive, or relative to the project. */
      path: string;
      /** The line a `:12` or `#L12` names, from 1. */
      line?: number;
    };

/** `C:\x`, `C:/x`, `C:`. */
const DRIVE = /^[a-z]:(?:[\\/]|$)/i;
/** `https:`, `mailto:`, `vscode:`: a scheme, not a drive. */
const SCHEME = /^[a-z][a-z\d+.-]*:/i;
/** `#L12`, `#L12-L20`, `#L12C3`, at the end of a file URL. */
const LINE_FRAGMENT = /^L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i;
/** `:12`, `:12:5`, `:12-20` at the end of a path. */
const LINE_SUFFIX = /:(\d+)(?::\d+|-\d+)?$/;
/** `#L12` and its forms at the end of a path. */
const LINE_HASH = /#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i;

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** A path's line (`:12`, `#L12`), taken off it. */
function splitLine(path: string): { path: string; line?: number } {
  const match = LINE_HASH.exec(path) ?? LINE_SUFFIX.exec(path);
  if (!match || match.index === 0) return { path };
  const head = path.slice(0, match.index);
  // `C:1` is not a file `C` at line 1.
  if (/^[a-z]$/i.test(head)) return { path };
  return { path: head, line: Number(match[1]) };
}

const local = (raw: string): LocalTarget => {
  const { path, line } = splitLine(raw);
  if (path === "") return { kind: "anchor" };
  return line !== undefined && line > 0
    ? { kind: "local", path, line }
    : { kind: "local", path };
};

/** A `file:` URL's path: `file:///home/a` → `/home/a`, `file:///C:/a` → `C:/a`,
 * `file://server/share` → `//server/share`, `file:~/a` → `~/a`. */
function fileUrlPath(url: string): { path: string; fragment?: string } {
  let rest = url.replace(/^file:/i, "");
  let fragment: string | undefined;
  const hash = rest.indexOf("#");
  if (hash >= 0) {
    fragment = rest.slice(hash + 1);
    rest = rest.slice(0, hash);
  }
  const query = rest.indexOf("?");
  if (query >= 0) rest = rest.slice(0, query);
  if (rest.startsWith("//")) {
    const authority = rest.slice(2).split("/", 1)[0] ?? "";
    const after = rest.slice(2 + authority.length);
    rest =
      authority === "" || authority.toLowerCase() === "localhost"
        ? after
        : `//${authority}${after}`;
  }
  let path = decode(rest);
  // `/C:/x` is the drive's path.
  if (/^\/[a-z]:(?:[\\/]|$)/i.test(path)) path = path.slice(1);
  return fragment === undefined ? { path } : { path, fragment };
}

/**
 * What a link of shown text points at. `http:`, `mailto:` and any other scheme are external,
 * as they always were; `#…` is the text's own; a `file:` URL, an absolute path, `~`, a Windows
 * drive or UNC path, and any other relative path (`src/app.ts`, `./a.md`) are files, with a
 * line when `:12` or `#L12` ends them.
 */
export function linkTarget(url: string): LocalTarget {
  const raw = url.trim();
  if (raw === "" || raw.startsWith("#")) return { kind: "anchor" };
  if (/^file:/i.test(raw)) {
    const { path, fragment } = fileUrlPath(raw);
    const line = fragment ? LINE_FRAGMENT.exec(fragment) : null;
    if (line) {
      const target = local(path);
      return target.kind === "local"
        ? { ...target, line: Number(line[1]) }
        : target;
    }
    return local(path);
  }
  if (DRIVE.test(raw) || raw.startsWith("\\\\")) return local(raw);
  const scheme = SCHEME.exec(raw);
  // `README.md:12` reads as a scheme to a URL parser: a path with a line is a file.
  if (scheme && !/^\d+(?:[:-]\d+)?$/.test(raw.slice(scheme[0].length)))
    return { kind: "external", url: raw };
  return local(decode(raw));
}

/** Whether a path names a picture the app can show, by its extension. */
export function isPicturePath(path: string): boolean {
  return /\.(?:png|jpe?g|gif|webp)$/i.test(path);
}

/**
 * Where an image of shown text comes from: a local file (as `linkTarget` reads a link, without
 * a line), or anything else (`https:`, `data:`, `blob:`), which the view loads itself.
 */
export function imageTarget(
  src: string,
): { kind: "local"; path: string } | { kind: "remote"; src: string } {
  const target = linkTarget(src);
  if (target.kind === "local") return { kind: "local", path: target.path };
  return { kind: "remote", src };
}

/** A path's last part, for a title: `/a/b/c.ts` → `c.ts`, `C:\a\b` → `b`. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) ?? path;
}

/** The directory above an absolute path (`/a/b` → `/a`, `/a` → `/`, `C:/a` → `C:/`); the path
 * itself at a root. */
export function parentPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (slash < 0) return path;
  const head = trimmed.slice(0, slash);
  if (head === "") return "/";
  if (/^[a-z]:$/i.test(head)) return `${head}/`;
  return head;
}
