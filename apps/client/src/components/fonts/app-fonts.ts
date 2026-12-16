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
 * Registers the shipped faces before the app mounts: AKR DWG SC NFM (for Legacy UI and fallback)
 * plus the Next UI (Colorful) typography stack (`Plus Jakarta Sans`, `MiSans VF` common-character
 * subset, `Commit Mono` via `./next`). On web, AKR DWG SC NFM starts with its common-character
 * cut and `completeAppFonts` loads the whole files after the first frame.
 */
export function loadAppFonts(): Promise<unknown> {
  return Promise.all([
    platform.os === "web" ? import("./common") : import("./whole"),
    import("./next"),
  ]);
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
