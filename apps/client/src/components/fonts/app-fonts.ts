import { platform, registerFont } from "nsh";

/**
 * The whole faces' files, by their app paths. Neither imported nor written out here: the web
 * runtime downloads before the app starts every font the entry names (an import, a `?url` import,
 * an `asset:/` string), and keeping that small is what the common cut is for. They ship because
 * `whole.ts` imports them.
 */
const wholeFiles = ["Regular", "Bold"].map(
  (weight) => `asset:/assets/AKRDWGSCNFM-${weight}.woff2`,
);

/**
 * Registers the shipped face, AKR DWG SC NFM, before the app mounts. A native app reads its whole
 * files from the package. The web app downloads them, and the whole CJK face is about 7 MB a
 * weight, so it starts with the common-character cut (GB2312 level 1, Latin, punctuation, the
 * icons and every character of the app's own text: about 1.4 MB a weight); `completeAppFonts`
 * then brings the whole face. Each is a chunk of its own, whose fonts the web runtime downloads
 * with it, and which a native build already holds.
 */
export function loadAppFonts(): Promise<unknown> {
  return platform.os === "web" ? import("./common") : import("./whole");
}

/** How long after the first frame the web app waits to download the whole face, leaving the
 * connection to what the first screen asks the host for. */
const WHOLE_FACE_DELAY = 1_500;

/**
 * On the web, downloads the whole face after the first frame and registers it under the same
 * family and weights (`registerFont`), so a character the common cut lacks is drawn in the shipped
 * face once it is in (text is laid out again then); until then it comes from the next family of
 * the stack. Does nothing on native platforms, which registered the whole face already.
 */
export function completeAppFonts() {
  if (platform.os !== "web") return;
  setTimeout(() => {
    for (const file of wholeFiles)
      registerFont(file).catch((error: unknown) =>
        console.error("eta: the whole app font did not load", error),
      );
  }, WHOLE_FACE_DELAY);
}
