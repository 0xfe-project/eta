import { expect, open, test } from "nsh/test";
import manifest from "../nsh.json";

interface SavedPlacement {
  mode?: "normal" | "maximized" | "fullScreen";
  bounds: {
    origin: { x: number; y: number };
    size: { width: number; height: number };
  };
}

const entry = "../App.tsx";
const placementKey = "nsh.window:main";

test("apps/client/nsh.json enables window.restoreBounds without defaultSize or capabilities.windows", () => {
  const manifestWindow = (manifest as { window?: Record<string, unknown> })
    .window;
  const manifestCapabilities = (
    manifest as { capabilities?: Record<string, unknown> }
  ).capabilities;

  expect(manifestWindow).toBeDefined();
  expect(manifestWindow?.restoreBounds).toBe(true);
  expect(manifestWindow?.defaultSize).toBeUndefined();
  expect("defaultSize" in (manifestWindow ?? {})).toBe(false);
  expect(manifestCapabilities?.windows).toBeUndefined();
});

test("resizing the desktop window persists placement under nsh.window:main and restores across reopen", async () => {
  const app = await open(entry, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
  });
  await app.waitFor("id:app-safe-area");

  const initialState = app.window("main").state();
  expect(initialState).not.toBeNull();
  expect(initialState?.mode).toBe("normal");
  expect(initialState?.bounds.size).toEqual({ width: 1280, height: 800 });
  expect(app.layout("id:app-safe-area")).toMatchObject({
    width: 1280,
    height: 800,
  });

  await app.setViewport(1040, 720);
  await app.waitUntil(() => {
    const raw = app.storage()[placementKey];
    if (!raw) return false;
    const parsed = JSON.parse(raw) as SavedPlacement;
    return (
      parsed.bounds.size.width === 1040 && parsed.bounds.size.height === 720
    );
  });

  const saved = JSON.parse(app.storage()[placementKey]!) as SavedPlacement;
  expect(saved.mode).toBe("normal");
  expect(saved.bounds.size).toEqual({ width: 1040, height: 720 });
  expect(Number.isFinite(saved.bounds.origin.x)).toBe(true);
  expect(Number.isFinite(saved.bounds.origin.y)).toBe(true);
  expect(app.window("main").state()?.bounds.size).toEqual({
    width: 1040,
    height: 720,
  });
  expect(app.layout("id:app-safe-area")).toMatchObject({
    width: 1040,
    height: 720,
  });

  const savedStorage = app.storage();
  app.dispose();

  const reopened = await open(entry, {
    width: 1440,
    height: 900,
    locale: "en-US",
    platform: "macos",
    storage: savedStorage,
  });
  await reopened.waitFor("id:app-safe-area");

  const restoredState = reopened.window("main").state();
  expect(restoredState).not.toBeNull();
  expect(restoredState?.mode).toBe(saved.mode);
  expect(restoredState?.bounds.size).toEqual({ width: 1040, height: 720 });
  expect(restoredState?.bounds.origin).toEqual(saved.bounds.origin);
  expect(reopened.layout("id:app-safe-area")).toMatchObject({
    width: 1040,
    height: 720,
  });
  reopened.dispose();
});

test("reopening with saved nsh.window:main restores size, origin, and mode", async () => {
  const normalPlacement: SavedPlacement = {
    mode: "normal",
    bounds: {
      origin: { x: 140, y: 90 },
      size: { width: 1020, height: 680 },
    },
  };
  const normalApp = await open(entry, {
    width: 1440,
    height: 900,
    locale: "en-US",
    platform: "macos",
    storage: { [placementKey]: JSON.stringify(normalPlacement) },
  });
  await normalApp.waitFor("id:app-safe-area");

  const normalState = normalApp.window("main").state();
  expect(normalState?.mode).toBe("normal");
  expect(normalState?.bounds.origin).toEqual({ x: 140, y: 90 });
  expect(normalState?.bounds.size).toEqual({ width: 1020, height: 680 });
  expect(normalApp.layout("id:app-safe-area")).toMatchObject({
    width: 1020,
    height: 680,
  });
  normalApp.dispose();

  for (const mode of ["maximized", "fullScreen"] as const) {
    const placement: SavedPlacement = {
      mode,
      bounds: {
        origin: { x: 140, y: 90 },
        size: { width: 1020, height: 680 },
      },
    };
    const app = await open(entry, {
      width: 1440,
      height: 900,
      locale: "en-US",
      platform: "macos",
      storage: { [placementKey]: JSON.stringify(placement) },
    });
    await app.waitFor("id:app-safe-area");

    const state = app.window("main").state();
    expect(state?.mode).toBe(mode);
    expect(state?.placement.mode).toBe(mode);
    expect(state?.placement.bounds).toEqual({
      origin: { x: 140, y: 90 },
      size: { width: 1020, height: 680 },
    });
    expect(state?.bounds.size).toEqual({ width: 1920, height: 1080 });
    app.dispose();
  }
});

test("reopening with an off-screen saved origin clamps safely onto the visible display", async () => {
  for (const offscreenOrigin of [
    { x: 99999, y: 99999 },
    { x: -99999, y: -99999 },
  ]) {
    const placement: SavedPlacement = {
      mode: "normal",
      bounds: {
        origin: offscreenOrigin,
        size: { width: 1000, height: 700 },
      },
    };
    const app = await open(entry, {
      width: 1280,
      height: 800,
      locale: "en-US",
      platform: "macos",
      storage: { [placementKey]: JSON.stringify(placement) },
    });
    await app.waitFor("id:app-safe-area");

    const state = app.window("main").state();
    expect(state).not.toBeNull();
    expect(state?.display).toBeTruthy();
    expect(state!.bounds.origin.x).not.toBe(offscreenOrigin.x);
    expect(state!.bounds.origin.y).not.toBe(offscreenOrigin.y);
    expect(state!.bounds.origin.x).toBeGreaterThanOrEqual(0);
    expect(state!.bounds.origin.y).toBeGreaterThanOrEqual(0);
    expect(
      state!.bounds.origin.x + state!.bounds.size.width,
    ).toBeLessThanOrEqual(1920);
    expect(
      state!.bounds.origin.y + state!.bounds.size.height,
    ).toBeLessThanOrEqual(1080);
    expect(state!.bounds.origin).toEqual({ x: 460, y: 190 });
    expect(state!.bounds.size).toEqual({ width: 1000, height: 700 });
    app.dispose();
  }

  const oversizedPlacement: SavedPlacement = {
    mode: "normal",
    bounds: {
      origin: { x: 99999, y: 99999 },
      size: { width: 4000, height: 3000 },
    },
  };
  const oversized = await open(entry, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    storage: { [placementKey]: JSON.stringify(oversizedPlacement) },
  });
  await oversized.waitFor("id:app-safe-area");

  const oversizedState = oversized.window("main").state();
  expect(oversizedState?.bounds.origin).toEqual({ x: 0, y: 0 });
  expect(oversizedState?.bounds.size).toEqual({ width: 1920, height: 1080 });
  oversized.dispose();
});
