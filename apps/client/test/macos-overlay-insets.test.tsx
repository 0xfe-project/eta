import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/macos-overlay-insets.tsx";
const MAC_TITLE_BAR = 44;
const macTitleBar = (height: number) => ({
  modules: {
    "nsh/desktop": {
      titleBar: { height, left: height > 0 ? 78 : 0, right: 0 },
    },
  },
});

function expectFullBleed(
  app: Awaited<ReturnType<typeof open>>,
  selector: string,
  width: number,
  height: number,
) {
  const frame = app.layout(selector)!;
  expect(frame).toBeDefined();
  expect(frame.x).toBe(0);
  expect(frame.y).toBe(0);
  expect(frame.width).toBe(width);
  expect(frame.height).toBe(height);
}

test("macOS desktop keeps root SafeArea unpadded while Colorful overlays clear the 44px title bar", async () => {
  const width = 1280;
  const height = 800;
  const app = await open(fixture, {
    platform: "macos",
    width,
    height,
    locale: "en-US",
    reducedMotion: true,
    ...macTitleBar(MAC_TITLE_BAR),
  });

  await app.waitFor("id:window-state");
  expect(app.texts()).toContain(`tb=${MAC_TITLE_BAR},mode=normal`);

  const safeArea = app.layout("id:app-safe-area")!;
  expect(safeArea.y).toBe(0);
  expect(safeArea.height).toBe(height);

  // ArtifactPreviewModal
  await app.press("id:open-next-artifact");
  await app.waitFor("id:next-artifact-preview-modal");
  expect(app.shows("id:next-artifact-share-btn")).toBe(false);
  expectFullBleed(
    app,
    "id:next-artifact-preview-modal-backdrop",
    width,
    height,
  );
  const artifact = app.layout("id:next-artifact-preview-modal")!;
  expect(artifact.y).toBeGreaterThanOrEqual(MAC_TITLE_BAR);
  expect(artifact.y).toBe(MAC_TITLE_BAR + 8);
  expect(artifact.y + artifact.height).toBeLessThanOrEqual(height);
  await app.keyboard.press("escape");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

  // NextProcessModal
  await app.press("id:open-next-process");
  await app.waitFor("id:next-process-modal");
  expectFullBleed(app, "id:next-process-modal-backdrop", width, height);
  const proc = app.layout("id:next-process-modal")!;
  expect(proc.y).toBeGreaterThanOrEqual(MAC_TITLE_BAR);
  expect(proc.y + proc.height).toBeLessThanOrEqual(height);
  await app.keyboard.press("escape");
  await app.waitFor("id:next-process-modal", { state: "gone" });

  // Oversized Modal
  await app.press("id:open-next-oversized");
  await app.waitFor("id:next-oversized-modal");
  expectFullBleed(app, "id:next-oversized-modal-backdrop", width, height);
  const oversized = app.layout("id:next-oversized-modal")!;
  expect(oversized.y).toBe(MAC_TITLE_BAR + 8);
  expect(oversized.y + oversized.height).toBe(height - 24);
  await app.keyboard.press("escape");
  await app.waitFor("id:next-oversized-modal", { state: "gone" });

  // NextFilePreviewModal
  await app.press("id:open-next-file");
  await app.waitFor("id:next-local-file-viewer");
  expectFullBleed(app, "id:next-local-file-viewer-backdrop", width, height);
  const fileModal = app.layout("id:next-local-file-viewer")!;
  expect(fileModal.y).toBeGreaterThanOrEqual(MAC_TITLE_BAR);
  expect(fileModal.y + fileModal.height).toBeLessThanOrEqual(height);
  await app.keyboard.press("escape");
  await app.waitFor("id:next-local-file-viewer", { state: "gone" });

  // NextLightbox
  await app.press("id:open-next-lightbox");
  await app.waitFor("id:next-lightbox");
  expectFullBleed(app, "id:next-lightbox", width, height);
  const stage = app.layout("id:picture-stage")!;
  expect(stage.y).toBe(MAC_TITLE_BAR + 8);
  expect(stage.y + stage.height).toBeLessThanOrEqual(height);
  await app.keyboard.press("escape");
  await app.waitFor("id:next-lightbox", { state: "gone" });

  // NextSearchPalette
  await app.press("id:open-next-search");
  await app.waitFor("id:next-search-palette");
  expectFullBleed(app, "id:next-search-palette-backdrop", width, height);
  const palette = app.layout("id:next-search-palette")!;
  expect(palette.y).toBe(88);
  expect(palette.y).toBeGreaterThanOrEqual(MAC_TITLE_BAR);
  expect(palette.y + palette.height).toBeLessThanOrEqual(height);
});

test("macOS Colorful overlays stay below traffic lights on tablet, short, and narrow windows", async () => {
  // Tablet-width window (820x640)
  const tablet = await open(fixture, {
    platform: "macos",
    width: 820,
    height: 640,
    locale: "en-US",
    reducedMotion: true,
    ...macTitleBar(MAC_TITLE_BAR),
  });
  await tablet.press("id:open-next-artifact");
  await tablet.waitFor("id:next-artifact-preview-modal");
  const tabletArtifact = tablet.layout("id:next-artifact-preview-modal")!;
  expect(tabletArtifact.y).toBe(MAC_TITLE_BAR + 8);
  expect(tabletArtifact.y + tabletArtifact.height).toBeLessThanOrEqual(640);

  // Short desktop window (1280x420) clamps search palette inside viewport
  const short = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 420,
    locale: "en-US",
    reducedMotion: true,
    ...macTitleBar(MAC_TITLE_BAR),
  });
  await short.press("id:open-next-search");
  await short.waitFor("id:next-search-palette");
  const shortPalette = short.layout("id:next-search-palette")!;
  expect(shortPalette.y).toBeGreaterThanOrEqual(MAC_TITLE_BAR);
  expect(shortPalette.y + shortPalette.height).toBeLessThanOrEqual(420);

  // Narrow window (480x640) renders NextPhonePage and narrow NextSearchPalette below 44px
  const narrow = await open(fixture, {
    platform: "macos",
    width: 480,
    height: 640,
    locale: "en-US",
    reducedMotion: true,
    ...macTitleBar(MAC_TITLE_BAR),
  });
  await narrow.press("id:open-next-artifact");
  await narrow.waitFor("id:next-artifact-phone-header");
  expectFullBleed(narrow, "id:next-artifact-preview-modal", 480, 640);
  const phoneHeader = narrow.layout("id:next-artifact-phone-header")!;
  expect(phoneHeader.y).toBe(MAC_TITLE_BAR);
  await narrow.keyboard.press("escape");
  await narrow.waitFor("id:next-artifact-phone-header", { state: "gone" });

  await narrow.press("id:open-next-search");
  await narrow.waitFor("id:next-search-palette");
  const narrowPalette = narrow.layout("id:next-search-palette")!;
  expect(narrowPalette.y).toBe(MAC_TITLE_BAR + 8);
  expect(narrowPalette.y + narrowPalette.height).toBeLessThanOrEqual(640);
});

test("macOS Minimalist overlays clear 44px title bar and clamp heights without bottom clipping", async () => {
  const width = 1280;
  const height = 800;
  const app = await open(fixture, {
    platform: "macos",
    width,
    height,
    locale: "en-US",
    reducedMotion: true,
    ...macTitleBar(MAC_TITLE_BAR),
  });

  // Legacy ArtifactPreview
  await app.press("id:open-legacy-artifact");
  await app.waitFor("id:artifact-preview-modal");
  expect(app.shows("label:Share publicly")).toBe(false);
  expectFullBleed(app, "id:artifact-preview-modal-backdrop", width, height);
  const artifact = app.layout("id:artifact-preview-modal")!;
  expect(artifact.y).toBeGreaterThanOrEqual(MAC_TITLE_BAR);
  expect(artifact.height).toBe(height - (MAC_TITLE_BAR + 8) - 32);
  expect(artifact.y).toBe(64);
  expect(artifact.y + artifact.height).toBe(780);
  await app.keyboard.press("escape");
  await app.waitFor("id:artifact-preview-modal", { state: "gone" });

  // Legacy RunPanel (modalFocus / <NativeDialog>)
  await app.press("id:open-legacy-run");
  await app.waitFor("id:legacy-run-panel");
  expectFullBleed(app, "id:legacy-run-panel-backdrop", width, height);
  const run = app.layout("id:legacy-run-panel")!;
  expect(run.y).toBeGreaterThanOrEqual(MAC_TITLE_BAR);
  expect(run.y + run.height).toBeLessThanOrEqual(height);
  await app.keyboard.press("escape");
  await app.waitFor("id:legacy-run-panel", { state: "gone" });

  // Legacy full-height <Overlay> Modal
  await app.press("id:open-legacy-full");
  await app.waitFor("id:legacy-full-modal");
  expectFullBleed(app, "id:legacy-full-modal-backdrop", width, height);
  const full = app.layout("id:legacy-full-modal")!;
  expect(full.y).toBe(MAC_TITLE_BAR);
  expect(full.y + full.height).toBe(height);
  await app.keyboard.press("escape");
  await app.waitFor("id:legacy-full-modal", { state: "gone" });

  // Legacy Lightbox (PictureViewer)
  await app.press("id:open-legacy-lightbox");
  await app.waitFor("id:picture-viewer-surface");
  const surface = app.layout("id:picture-viewer-surface")!;
  expect(surface.y).toBe(0);
  expect(surface.x).toBe(0);
  const stage = app.layout("id:picture-stage")!;
  expect(stage.y).toBe(MAC_TITLE_BAR);
  expect(stage.y + stage.height).toBeLessThanOrEqual(height);
  await app.keyboard.press("escape");
  await app.waitFor("id:picture-viewer-surface", { state: "gone" });

  // Narrow window (480x640) phonePage Legacy ArtifactPreview
  const narrow = await open(fixture, {
    platform: "macos",
    width: 480,
    height: 640,
    locale: "en-US",
    reducedMotion: true,
    ...macTitleBar(MAC_TITLE_BAR),
  });
  await narrow.press("id:open-legacy-artifact");
  await narrow.waitFor("id:artifact-preview-modal");
  const narrowArtifact = narrow.layout("id:artifact-preview-modal")!;
  expect(narrowArtifact.y).toBe(MAC_TITLE_BAR);
  expect(narrowArtifact.y + narrowArtifact.height).toBe(640);
});

test("macOS removes title-bar offset reactively in fullscreen and default title-bar mode", async () => {
  const width = 1280;
  const height = 800;
  const app = await open(fixture, {
    platform: "macos",
    width,
    height,
    locale: "en-US",
    reducedMotion: true,
    ...macTitleBar(MAC_TITLE_BAR),
  });

  // Switch to native full screen
  await app.press("id:window-fullscreen");
  await app.waitUntil(() =>
    app.texts().some((t) => t.includes("mode=fullScreen")),
  );

  const fullScreenHeight = app.layout("id:app-safe-area")!.height;

  await app.press("id:open-next-artifact");
  await app.waitFor("id:next-artifact-preview-modal");
  expect(app.layout("id:next-artifact-preview-modal")!.y).toBe(24);
  await app.keyboard.press("escape");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

  await app.press("id:open-legacy-full");
  await app.waitFor("id:legacy-full-modal");
  expect(app.layout("id:legacy-full-modal")!.y).toBe(0);
  expect(app.layout("id:legacy-full-modal")!.height).toBe(fullScreenHeight);
  await app.keyboard.press("escape");
  await app.waitFor("id:legacy-full-modal", { state: "gone" });

  // Return to normal mode and confirm 44px clearance is restored
  await app.press("id:window-normal");
  await app.waitUntil(() => app.texts().some((t) => t.includes("mode=normal")));

  await app.press("id:open-next-artifact");
  await app.waitFor("id:next-artifact-preview-modal");
  expect(app.layout("id:next-artifact-preview-modal")!.y).toBe(
    MAC_TITLE_BAR + 8,
  );
  await app.keyboard.press("escape");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

  await app.press("id:open-legacy-artifact");
  await app.waitFor("id:artifact-preview-modal");
  expect(app.layout("id:artifact-preview-modal")!.y).toBe(64);
  expect(app.layout("id:artifact-preview-modal")!.height).toBe(
    height - (MAC_TITLE_BAR + 8) - 32,
  );
  await app.keyboard.press("escape");
  await app.waitFor("id:artifact-preview-modal", { state: "gone" });

  await app.press("id:open-legacy-full");
  await app.waitFor("id:legacy-full-modal");
  expect(app.layout("id:legacy-full-modal")!.y).toBe(MAC_TITLE_BAR);
  expect(app.layout("id:legacy-full-modal")!.height).toBe(
    height - MAC_TITLE_BAR,
  );
  await app.keyboard.press("escape");
  await app.waitFor("id:legacy-full-modal", { state: "gone" });

  // System default title bar (titleBar().height === 0) applies zero extra offset
  const defaultBarApp = await open(fixture, {
    platform: "macos",
    width,
    height,
    locale: "en-US",
    reducedMotion: true,
    ...macTitleBar(0),
  });
  await defaultBarApp.waitFor("id:window-state");
  expect(defaultBarApp.texts()).toContain("tb=0,mode=normal");

  await defaultBarApp.press("id:open-next-artifact");
  await defaultBarApp.waitFor("id:next-artifact-preview-modal");
  expect(defaultBarApp.layout("id:next-artifact-preview-modal")!.y).toBe(24);
  await defaultBarApp.keyboard.press("escape");
  await defaultBarApp.waitFor("id:next-artifact-preview-modal", {
    state: "gone",
  });

  await defaultBarApp.press("id:open-legacy-artifact");
  await defaultBarApp.waitFor("id:artifact-preview-modal");
  expect(defaultBarApp.layout("id:artifact-preview-modal")!.y).toBe(32);
  expect(defaultBarApp.layout("id:artifact-preview-modal")!.height).toBe(
    height - 64,
  );
  await defaultBarApp.keyboard.press("escape");
  await defaultBarApp.waitFor("id:artifact-preview-modal", { state: "gone" });

  await defaultBarApp.press("id:open-legacy-full");
  await defaultBarApp.waitFor("id:legacy-full-modal");
  expect(defaultBarApp.layout("id:legacy-full-modal")!.y).toBe(0);
  expect(defaultBarApp.layout("id:legacy-full-modal")!.height).toBe(height);
});

for (const platform of ["windows", "linux", "web"] as const) {
  test(`${platform} applies zero macOS title-bar offset to Colorful and Minimalist overlays`, async () => {
    const width = 1280;
    const height = 800;
    const app = await open(fixture, {
      platform,
      width,
      height,
      locale: "en-US",
      reducedMotion: true,
      ...macTitleBar(MAC_TITLE_BAR),
    });

    await app.press("id:open-next-artifact");
    await app.waitFor("id:next-artifact-preview-modal");
    expect(app.layout("id:next-artifact-preview-modal")!.y).toBe(24);
    await app.keyboard.press("escape");
    await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

    await app.press("id:open-legacy-artifact");
    await app.waitFor("id:artifact-preview-modal");
    expect(app.layout("id:artifact-preview-modal")!.y).toBe(32);
    expect(app.layout("id:artifact-preview-modal")!.height).toBe(height - 64);
    await app.keyboard.press("escape");
    await app.waitFor("id:artifact-preview-modal", { state: "gone" });

    await app.press("id:open-legacy-full");
    await app.waitFor("id:legacy-full-modal");
    expect(app.layout("id:legacy-full-modal")!.y).toBe(0);
    expect(app.layout("id:legacy-full-modal")!.height).toBe(height);
  });
}
