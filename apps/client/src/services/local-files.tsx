import type { ProjectResults } from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { TextViewImage, TextViewLinkPressEvent } from "nsh/base";
import type { ShownPicture } from "../components/picture-cards";
import { MAX_PATH_IMAGE_BYTES } from "@eta/client-contracts";
import { computed, context, effect, Image, platform, signal, View } from "nsh";
import { Label } from "../components/text";
import { colors } from "../components/theme";
import { space } from "../components/tokens";
import { uiText } from "../i18n";
import { formatFileSize } from "../pages/chat/files/format";
import { openLinkOrPickBrowser } from "../shared/browsers";
import { Host } from "./host";
import { baseName, imageTarget, linkTarget } from "./local-target";
import { pictureUrl } from "./pictures";
import { problemText } from "./problem-text";

// Files a shown text points at (`[notes](~/notes.md)`, `![](./shots/a.png)`), on the machine of
// the conversation's project: a link opens them in the app's own preview, an image shows them.
// The text says which project with `FileScope`; the app keeps one `LocalFiles`, which mounts the
// preview once.

/** The project a shown text belongs to: its relative paths are its directory's, its paths its
 * machine's. None reads them on the host's own machine, relative to its home. */
export const FileScope = context<() => string | undefined>(() => undefined);

/** A path opened from a link: what the preview shows. */
export interface OpenedPath {
  path: string;
  line?: number;
  projectId?: string;
}

/** What is open: a path (a file or a directory, in the preview), or a picture (in the lightbox). */
export type OpenedLocal =
  | ({ kind: "path" } & OpenedPath)
  | { kind: "picture"; picture: ShownPicture };

export function createLocalFiles() {
  const opened = signal<OpenedLocal | undefined>(undefined);
  return {
    opened,
    openPath: (path: OpenedPath) => opened.set({ kind: "path", ...path }),
    openPicture: (picture: ShownPicture) =>
      opened.set({ kind: "picture", picture }),
    close: () => opened.set(undefined),
  };
}

export const LocalFiles = context<
  ReturnType<typeof createLocalFiles> | undefined
>(undefined);

/** Only a connected host's hello can tell us that it lacks path previews. */
export function pathPreviewSupport(host: NonNullable<ReturnType<typeof Host>>) {
  if (host.state().status !== "open") return "offline";
  return host.can("projects.readPath") ? "supported" : "unsupported";
}

// The pictures, by host, project and path: fetched once and kept, so a reply that is still being
// written (its blocks drawn again as it grows) shows the same one without asking again. A failure
// is kept too, with why, until it is asked for again from the lightbox or a reload.
interface Entry {
  state: Signal<{ src?: string; problem?: string; at?: string }>;
  request?: Promise<void>;
}
const entries = new Map<string, Entry>();

const keyOf = (origin: string, projectId: string | undefined, path: string) =>
  `${origin} ${projectId ?? ""} ${path}`;

function entryOf(key: string): Entry {
  let entry = entries.get(key);
  if (!entry) {
    entry = {
      state: signal<{ src?: string; problem?: string; at?: string }>({}),
    };
    entries.set(key, entry);
  }
  return entry;
}

function load(
  host: NonNullable<ReturnType<typeof Host>>,
  origin: string,
  projectId: string | undefined,
  path: string,
) {
  const entry = entryOf(keyOf(origin, projectId, path));
  if (entry.request) return;
  entry.request = host
    .call<ProjectResults["readPath"]>("projects", "readPath", {
      path,
      ...(projectId === undefined ? {} : { projectId }),
    })
    .then((content) => {
      const at = `${content.machine.name}:${content.path}`;
      if (content.kind !== "image")
        throw new Error(uiText("pictureNotImage", { path: at }));
      if (content.data === undefined)
        throw new Error(
          uiText("pictureTooLarge", {
            path: at,
            size: formatFileSize(content.size),
            limit: formatFileSize(MAX_PATH_IMAGE_BYTES),
          }),
        );
      entry.state.set({
        at,
        // The native apps take the host's base64 as it is.
        src:
          platform.os === "web"
            ? pictureUrl(Buffer.from(content.data, "base64"), content.mime)
            : `data:${content.mime};base64,${content.data}`,
      });
    })
    .catch((error: unknown) => {
      entry.state.set({ problem: problemText(error) });
    });
}

/** A picture on the project's machine, as the chips, cards, the lightbox and `MarkdownPicture`
 * show it: loaded the first time one of them is drawn. None without a host (a lone text in a
 * test). */
function useLocalPicture() {
  const host = Host();
  if (!host) return undefined;
  const support = computed(() => pathPreviewSupport(host));
  return (
    path: string,
    projectId: string | undefined,
    name?: string,
  ): ShownPicture & { problem: () => string | undefined } => {
    const state = (): { src?: string; problem?: string; at?: string } => {
      if (support() === "unsupported")
        return { problem: uiText("filePreviewNeedsHostUpdate") };
      const address = host.address();
      const cached = address
        ? entryOf(keyOf(address.origin, projectId, path)).state()
        : {};
      return support() === "offline" && !cached.src
        ? { problem: uiText("problemOffline") }
        : cached;
    };
    const named = name || baseName(path);
    return {
      key: `local:${projectId ?? ""}:${path}`,
      name: named,
      // The caption says what went wrong, once something did.
      get caption() {
        return state().problem ?? state().at ?? path;
      },
      src: () => state().src,
      failed: () => state().problem !== undefined,
      problem: () => state().problem,
      load: () => {
        const address = host.address();
        if (address && support() === "supported")
          load(host, address.origin, projectId, path);
      },
    };
  };
}

/**
 * What shown text does with what it points at: a link to a file opens it in the preview, `#`
 * anchors stay inside the view, and any other link (sites and allowed non-http schemes such as
 * `x-apple.systempreferences:`) routes through `openLinkOrPickBrowser` (`links="report"` so
 * `openExternalLink` and `Cmd/Ctrl + Shift + Click` apply); an image on the machine is drawn by
 * `MarkdownPicture` and opens in the lightbox.
 */
export function useShownLocal() {
  const files = LocalFiles();
  const scope = FileScope();
  const picture = useLocalPicture();
  return {
    onLinkPress: (event: TextViewLinkPressEvent) => {
      const target = linkTarget(event.url);
      if (target.kind === "local" && files) {
        const projectId = scope();
        files.openPath({
          path: target.path,
          ...(target.line === undefined ? {} : { line: target.line }),
          ...(projectId === undefined ? {} : { projectId }),
        });
        return;
      }
      if (!event.url.startsWith("#") && target.kind !== "local") {
        void openLinkOrPickBrowser(event.url, { modifiers: event.modifiers });
      }
    },
    pictureOf: (image: Pick<TextViewImage, "src" | "alt" | "title">) => {
      const target = imageTarget(image.src);
      if (target.kind !== "local" || !picture) return undefined;
      return picture(target.path, scope(), image.alt || image.title);
    },
    /** A press on an image: one on the machine, or one from the web, larger. */
    openImage: (image: Pick<TextViewImage, "src" | "alt" | "title">) => {
      const target = imageTarget(image.src);
      const shown =
        target.kind === "local"
          ? picture?.(target.path, scope(), image.alt || image.title)
          : remotePicture(image);
      if (shown) files?.openPicture(shown);
    },
  };
}

/** An image from the web, as the lightbox shows it. */
function remotePicture(
  image: Pick<TextViewImage, "src" | "alt" | "title">,
): ShownPicture {
  const name = image.alt || image.title || baseName(image.src);
  return {
    key: `remote:${image.src}`,
    name,
    caption: name,
    src: () => image.src,
    failed: () => false,
    load: () => {},
  };
}

/** A picture's box until it is here, and where it failed. */
// design-value: a picture's stand-in, about a screenshot's thumbnail until its own size is known
const PLACEHOLDER = { width: 240, height: 140 };
/** The tallest a picture of shown text is drawn; the lightbox shows the rest. */
const MAX_HEIGHT = 360;

/**
 * An image of shown text (`renderImage`): one on the machine loaded through the host, one from
 * the web as it is; until it is here a box of its size saying so, and where it failed, why (its
 * machine and path), never a broken picture. Sized as the view asks, else its own size within the
 * text's width and `MAX_HEIGHT`; a press opens it larger (`onImagePress`).
 */
export function MarkdownPicture(props: {
  image: TextViewImage;
  picture?: ShownPicture & { problem?: () => string | undefined };
}) {
  const c = colors();
  const natural = signal<{ width: number; height: number } | undefined>(
    undefined,
  );
  const room = signal(0);
  const failedRemote = signal(false);
  effect(() => props.picture?.load());
  const src = () =>
    props.picture?.src() ?? (props.picture ? undefined : props.image.src);
  const problem = () =>
    props.picture?.problem?.() ??
    (failedRemote() ? uiText("pictureFailed") : undefined);
  const size = () => {
    const own = natural();
    if (!own) return PLACEHOLDER;
    const width = Math.min(own.width, room() || own.width);
    const scale = Math.min(1, width / own.width, MAX_HEIGHT / own.height);
    return {
      width: Math.max(1, Math.round(own.width * scale)),
      height: Math.max(1, Math.round(own.height * scale)),
    };
  };
  const name = () =>
    props.picture?.name ?? (props.image.alt || baseName(props.image.src));
  return (
    <View
      onLayout={(event) => room.set(event.bounds.size.width)}
      style={{ width: "100%", alignItems: "flex-start" }}
    >
      <If
        when={!problem() ? src() : undefined}
        else={
          <View
            testID="markdown-picture-placeholder"
            accessibilityLabel={
              problem() ?? uiText("pictureLoading", { name: name() })
            }
            style={{
              ...PLACEHOLDER,
              maxWidth: "100%",
              padding: space[8],
              gap: space[4],
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: c().selected,
              cursor: "zoom-in",
            }}
          >
            <Label
              variant="caption"
              tone={problem() ? "muted" : "faint"}
              lines={4}
            >
              {problem() ?? uiText("pictureLoading", { name: name() })}
            </Label>
          </View>
        }
      >
        {(shown) => (
          <Image
            src={shown()}
            fadeDuration={0}
            accessibilityLabel={name()}
            style={{ ...size(), objectFit: "contain", cursor: "zoom-in" }}
            onLoad={(event) => {
              if (event.size.width > 0 && event.size.height > 0)
                natural.set(event.size);
            }}
            onError={() => failedRemote.set(true)}
          />
        )}
      </If>
    </View>
  );
}
