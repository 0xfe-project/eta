import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";

/**
 * Shared Playwright & ffmpeg helpers for recording human-readable Eta UI videos.
 *
 * Designed to be imported by PR-specific recording scripts so every clip:
 * 1. Pre-seeds the exact `nsh:dev.eta.client:` localStorage keys (no onboarding trap).
 * 2. Renders a visible cursor, click ripples, and a step caption bar with deliberate pauses.
 * 3. Transcodes Playwright `.webm` output to H.264 `.mp4` (`yuv420p` + `+faststart`) for
 *    inline Chrome & Safari playback in GitHub PR comments.
 * 4. Extracts keyframe PNGs for mandatory `read_file` inspection before upload.
 */

export type EtaUiMode = "legacy" | "next";
export type EtaThemeMode = "light" | "dark" | "system";

export const NSH_STORAGE_PREFIX = "nsh:dev.eta.client:";
export const ONBOARDING_STORAGE_KEY = "eta.onboarding.steps";
export const ONBOARDING_STORAGE_VALUE = JSON.stringify([
  "appearance",
  "model",
  "agents",
]);
export const UI_VERSION_STORAGE_KEY = "eta.appearance.uiVersion";
export const THEME_STORAGE_KEY = "eta.appearance";

export interface EtaStorageInitOptions {
  /** Client shell version: `"legacy"` (Minimalist) or `"next"` (Colorful). */
  ui?: EtaUiMode;
  /** Optional explicit theme preference (`"light"`, `"dark"`, or `"system"`). */
  theme?: EtaThemeMode;
  /** Additional unprefixed keys to write under both `""` and `nsh:dev.eta.client:`. */
  extra?: Record<string, string>;
}

export interface VideoPlaywrightContextLike {
  addInitScript: (
    script: string | ((arg: never) => void),
    arg?: unknown,
  ) => Promise<void>;
}

export interface VideoLocatorLike {
  boundingBox: (options?: {
    timeout?: number;
  }) => Promise<{ x: number; y: number; width: number; height: number } | null>;
}

export interface VideoPlaywrightPageLike {
  evaluate: <R = unknown>(
    fn: string | ((arg: never) => R),
    arg?: unknown,
  ) => Promise<R>;
  waitForTimeout: (ms: number) => Promise<void>;
  mouse: {
    move: (x: number, y: number, options?: { steps?: number }) => Promise<void>;
    click: (
      x: number,
      y: number,
      options?: {
        button?: "left" | "right" | "middle";
        clickCount?: number;
        delay?: number;
      },
    ) => Promise<void>;
  };
  locator: (selector: string) => {
    first: () => VideoLocatorLike;
  };
}

export interface VideoOverlayOptions {
  /** Initial caption text shown immediately after installation. */
  initialCaption?: string;
  /** Where to pin the step caption bar. Defaults to `"bottom"`. */
  position?: "bottom" | "top";
  /** Accent color for the cursor dot and click ripple. Defaults to `"#2563eb"`. */
  accentColor?: string;
}

export interface MoveAndClickOptions {
  /** Optional step caption displayed before moving to the target. */
  caption?: string;
  /** Mouse interpolation steps for smooth cursor glide. Defaults to `14`. */
  steps?: number;
  /** Pause (ms) after arriving on target before clicking. Defaults to `220`. */
  prePauseMs?: number;
  /** Deliberate pause (ms) after clicking so reviewers see the result. Defaults to `650`. */
  postPauseMs?: number;
  /** Mouse button. Defaults to `"left"`. */
  button?: "left" | "right" | "middle";
  /** Optional offset from the target center in CSS pixels. */
  offset?: { x?: number; y?: number };
}

export interface TranscodeMp4Options {
  /** x264 CRF quality (lower = higher quality). Defaults to `23`. */
  crf?: number;
  /** x264 encoding preset. Defaults to `"veryfast"`. */
  preset?: string;
  /** Optional target frames per second. */
  fps?: number;
}

export interface TranscodeMp4Result {
  /** Path to the resulting video file (`.mp4` if transcoded, otherwise original `.webm`). */
  path: string;
  /** Whether `ffmpeg` transcoded the video to H.264 `.mp4`. */
  transcoded: boolean;
}

export interface ExtractKeyframesOptions {
  /** Number of evenly spaced keyframes when `timestampsSec` is omitted. Defaults to `4`. */
  count?: number;
  /** Explicit timestamps (in seconds) to capture instead of evenly spaced frames. */
  timestampsSec?: number[];
  /** Filename prefix for extracted PNGs. Defaults to `"keyframe"`. */
  prefix?: string;
}

/**
 * Build the exact localStorage key/value pairs needed to bypass onboarding and
 * select the target Eta UI version and theme.
 *
 * Writes both unprefixed keys and `nsh:dev.eta.client:`-prefixed keys so the
 * Native Shell web runtime (`apps/client/nsh.json` -> `id: "dev.eta.client"`)
 * always reads them on first boot.
 */
export function buildEtaStorageInitEntries(
  options: EtaStorageInitOptions = {},
): Record<string, string> {
  const base: Record<string, string> = {
    [ONBOARDING_STORAGE_KEY]: ONBOARDING_STORAGE_VALUE,
    [UI_VERSION_STORAGE_KEY]: options.ui ?? "legacy",
    ...(options.theme ? { [THEME_STORAGE_KEY]: options.theme } : {}),
    ...(options.extra ?? {}),
  };
  const entries: Record<string, string> = {};
  for (const prefix of ["", NSH_STORAGE_PREFIX]) {
    for (const [key, value] of Object.entries(base)) {
      entries[`${prefix}${key}`] = value;
    }
  }
  return entries;
}

/**
 * Register a Playwright `context.addInitScript` hook that pre-seeds Eta's
 * `nsh:dev.eta.client:` localStorage keys before any page script executes.
 */
export async function addEtaStorageInitScript(
  context: VideoPlaywrightContextLike,
  options: EtaStorageInitOptions = {},
): Promise<void> {
  const entries = buildEtaStorageInitEntries(options);
  const script = `(() => {
    const entries = ${JSON.stringify(entries)};
    for (const [key, value] of Object.entries(entries)) {
      try {
        globalThis.localStorage?.setItem(key, value);
      } catch {
        // Ignore restricted storage contexts.
      }
    }
  })();`;
  await context.addInitScript(script);
}

/**
 * Inject a non-interactive visual overlay into the page with:
 * - a high-contrast cursor indicator that tracks real mouse movement,
 * - animated click ripples on every pointer down (and programmatic clicks),
 * - a readable bottom (or top) step caption bar.
 *
 * Safe to call multiple times (idempotent).
 */
export async function installVideoOverlay(
  page: VideoPlaywrightPageLike,
  options: VideoOverlayOptions = {},
): Promise<void> {
  const config = {
    initialCaption: options.initialCaption ?? "",
    position: options.position ?? "bottom",
    accentColor: options.accentColor ?? "#2563eb",
  };

  await page.evaluate(`(() => {
    const cfg = ${JSON.stringify(config)};
    const ROOT_ID = "eta-video-overlay-root";
    const STYLE_ID = "eta-video-overlay-style";

    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = \`
        #\${ROOT_ID} {
          position: fixed;
          inset: 0;
          pointer-events: none;
          z-index: 2147483647;
          overflow: hidden;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        #eta-video-cursor {
          position: fixed;
          top: 0;
          left: 0;
          width: 18px;
          height: 18px;
          border-radius: 999px;
          background: \${cfg.accentColor};
          border: 2.5px solid #ffffff;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(0, 0, 0, 0.25);
          transform: translate(-100px, -100px) translate(-50%, -50%);
          transition: transform 40ms linear;
          will-change: transform;
        }
        .eta-video-ripple {
          position: fixed;
          width: 16px;
          height: 16px;
          border-radius: 999px;
          border: 3px solid \${cfg.accentColor};
          background: rgba(37, 99, 235, 0.22);
          box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.75);
          transform: translate(-50%, -50%) scale(0.5);
          opacity: 0.95;
          animation: eta-video-ripple-pop 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes eta-video-ripple-pop {
          0% { transform: translate(-50%, -50%) scale(0.5); opacity: 0.95; }
          100% { transform: translate(-50%, -50%) scale(3.1); opacity: 0; }
        }
        #eta-video-caption {
          position: fixed;
          left: 50%;
          \${cfg.position === "top" ? "top: 14px;" : "bottom: 14px;"}
          transform: translateX(-50%);
          max-width: calc(100vw - 28px);
          padding: 8px 14px;
          border-radius: 10px;
          background: rgba(15, 18, 24, 0.88);
          color: #f8fafc;
          border: 1px solid rgba(255, 255, 255, 0.18);
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
          font-size: 13px;
          font-weight: 550;
          line-height: 1.35;
          letter-spacing: 0.01em;
          text-align: center;
          white-space: pre-wrap;
          backdrop-filter: blur(8px);
        }
        #eta-video-caption:empty {
          display: none;
        }
      \`;
      document.head.appendChild(style);
    }

    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = ROOT_ID;
      const cursor = document.createElement("div");
      cursor.id = "eta-video-cursor";
      const caption = document.createElement("div");
      caption.id = "eta-video-caption";
      root.appendChild(cursor);
      root.appendChild(caption);
      document.body.appendChild(root);
    }

    const moveCursor = (x, y) => {
      const cursor = document.getElementById("eta-video-cursor");
      if (!cursor) return;
      cursor.style.transform = \`translate(\${x}px, \${y}px) translate(-50%, -50%)\`;
    };

    const spawnRipple = (x, y) => {
      const container = document.getElementById(ROOT_ID);
      if (!container) return;
      const ring = document.createElement("div");
      ring.className = "eta-video-ripple";
      ring.style.left = \`\${x}px\`;
      ring.style.top = \`\${y}px\`;
      container.appendChild(ring);
      setTimeout(() => ring.remove(), 560);
    };

    const setCaptionText = (text) => {
      const caption = document.getElementById("eta-video-caption");
      if (!caption) return;
      caption.textContent = text || "";
    };

    if (!globalThis.__etaVideoOverlayInstalled) {
      globalThis.__etaVideoOverlayInstalled = true;
      window.addEventListener(
        "pointermove",
        (ev) => moveCursor(ev.clientX, ev.clientY),
        { capture: true, passive: true },
      );
      window.addEventListener(
        "pointerdown",
        (ev) => {
          moveCursor(ev.clientX, ev.clientY);
          spawnRipple(ev.clientX, ev.clientY);
        },
        { capture: true, passive: true },
      );
    }

    globalThis.__etaVideoOverlay = {
      move: moveCursor,
      ripple: spawnRipple,
      setCaption: setCaptionText,
    };

    if (cfg.initialCaption) {
      setCaptionText(cfg.initialCaption);
    }
  })();`);
}

/**
 * Update the on-screen step caption bar and optionally pause so a human reviewer
 * can read the step before or after an interaction.
 */
export async function setCaption(
  page: VideoPlaywrightPageLike,
  text: string,
  pauseMs = 0,
): Promise<void> {
  await page.evaluate(
    `globalThis.__etaVideoOverlay?.setCaption(${JSON.stringify(text)});`,
  );
  if (pauseMs > 0) {
    await page.waitForTimeout(pauseMs);
  }
}

/**
 * Deliberate pacing pause (`500–900ms` recommended) so motion transitions and
 * resulting UI states are clearly visible to human reviewers.
 */
export async function pause(
  page: VideoPlaywrightPageLike,
  ms = 700,
): Promise<void> {
  if (ms > 0) {
    await page.waitForTimeout(ms);
  }
}

type ClickTarget = string | VideoLocatorLike | { x: number; y: number };

async function resolveTargetPoint(
  page: VideoPlaywrightPageLike,
  target: ClickTarget,
  offset?: { x?: number; y?: number },
): Promise<{ x: number; y: number }> {
  let point: { x: number; y: number };
  if (typeof target === "string") {
    const box = await page.locator(target).first().boundingBox();
    if (!box) {
      throw new Error(`moveAndClick: selector "${target}" is not visible`);
    }
    point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  } else if ("boundingBox" in target) {
    const box = await target.boundingBox();
    if (!box) {
      throw new Error("moveAndClick: locator has no visible boundingBox");
    }
    point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  } else {
    point = { x: target.x, y: target.y };
  }
  return {
    x: Math.round(point.x + (offset?.x ?? 0)),
    y: Math.round(point.y + (offset?.y ?? 0)),
  };
}

/**
 * Smoothly glide the cursor to a target (CSS selector, Playwright locator, or
 * `{ x, y }` coordinates), show a click ripple, click, and hold a deliberate
 * post-click pause so reviewers immediately see what was clicked and what changed.
 */
export async function moveAndClick(
  page: VideoPlaywrightPageLike,
  target: ClickTarget,
  options: MoveAndClickOptions = {},
): Promise<{ x: number; y: number }> {
  const {
    caption,
    steps = 14,
    prePauseMs = 220,
    postPauseMs = 650,
    button = "left",
    offset,
  } = options;

  if (caption !== undefined) {
    await setCaption(page, caption);
  }

  const point = await resolveTargetPoint(page, target, offset);
  await page.mouse.move(point.x, point.y, { steps });
  await page.evaluate(
    `globalThis.__etaVideoOverlay?.move(${point.x}, ${point.y});`,
  );

  if (prePauseMs > 0) {
    await page.waitForTimeout(prePauseMs);
  }

  await page.evaluate(
    `globalThis.__etaVideoOverlay?.ripple(${point.x}, ${point.y});`,
  );
  await page.mouse.click(point.x, point.y, { button });

  if (postPauseMs > 0) {
    await page.waitForTimeout(postPauseMs);
  }

  return point;
}

/** Return `true` when `ffmpeg` is available on `PATH`. */
export function hasFfmpeg(): boolean {
  const result = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  return result.status === 0;
}

/**
 * Transcode a Playwright `.webm` recording to a GitHub-friendly H.264 `.mp4`
 * (`-pix_fmt yuv420p -movflags +faststart`) so it plays inline in both Chrome
 * and Safari. Falls back to returning the original `.webm` path when `ffmpeg`
 * is not installed.
 */
export function transcodeWebmToMp4(
  inputWebm: string,
  outputMp4?: string,
  options: TranscodeMp4Options = {},
): TranscodeMp4Result {
  const resolvedInput = resolve(inputWebm);
  if (!existsSync(resolvedInput)) {
    throw new Error(
      `transcodeWebmToMp4: input file not found: ${resolvedInput}`,
    );
  }
  if (!hasFfmpeg()) {
    return { path: resolvedInput, transcoded: false };
  }

  const targetMp4 = resolve(
    outputMp4 ??
      join(
        dirname(resolvedInput),
        `${basename(resolvedInput, extname(resolvedInput))}.mp4`,
      ),
  );
  mkdirSync(dirname(targetMp4), { recursive: true });

  const crf = String(options.crf ?? 23);
  const preset = options.preset ?? "veryfast";
  // Enforce even dimensions required by yuv420p.
  const vfParts = ["scale=trunc(iw/2)*2:trunc(ih/2)*2"];
  if (options.fps && options.fps > 0) {
    vfParts.push(`fps=${options.fps}`);
  }

  const args = [
    "-y",
    "-i",
    resolvedInput,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-preset",
    preset,
    "-crf",
    crf,
    "-vf",
    vfParts.join(","),
    "-an",
    targetMp4,
  ];
  const proc = spawnSync("ffmpeg", args, { encoding: "utf8" });
  if (proc.status !== 0) {
    throw new Error(
      `ffmpeg transcode failed (exit ${proc.status ?? "null"}): ${proc.stderr || proc.stdout}`,
    );
  }
  return { path: targetMp4, transcoded: true };
}

function probeVideoDurationSec(videoPath: string): number | undefined {
  const proc = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      videoPath,
    ],
    { encoding: "utf8" },
  );
  if (proc.status !== 0) return undefined;
  const duration = Number(proc.stdout.trim());
  return Number.isFinite(duration) && duration > 0 ? duration : undefined;
}

/**
 * Extract keyframe PNGs from a recorded video into `outDir` so they can be
 * visually inspected with `read_file` BEFORE uploading the video to a PR.
 */
export function extractKeyframes(
  videoPath: string,
  outDir: string,
  options: ExtractKeyframesOptions = {},
): string[] {
  const resolvedVideo = resolve(videoPath);
  if (!existsSync(resolvedVideo)) {
    throw new Error(`extractKeyframes: video not found: ${resolvedVideo}`);
  }
  if (!hasFfmpeg()) {
    throw new Error("extractKeyframes: ffmpeg is required on PATH");
  }

  const resolvedOut = resolve(outDir);
  mkdirSync(resolvedOut, { recursive: true });
  const prefix = options.prefix ?? "keyframe";

  let timestamps = options.timestampsSec;
  if (!timestamps || timestamps.length === 0) {
    const duration = probeVideoDurationSec(resolvedVideo);
    const count = Math.max(1, options.count ?? 4);
    if (duration && duration > 0.2) {
      timestamps =
        count === 1
          ? [Number((duration * 0.5).toFixed(2))]
          : Array.from({ length: count }, (_, idx) => {
              const ratio = 0.08 + (idx / (count - 1)) * 0.84;
              return Number((duration * ratio).toFixed(2));
            });
    }
  }

  const outputs: string[] = [];
  if (timestamps && timestamps.length > 0) {
    for (const [idx, sec] of timestamps.entries()) {
      const label = `${String(idx + 1).padStart(2, "0")}-${sec.toFixed(2)}s`;
      const outFile = join(resolvedOut, `${prefix}-${label}.png`);
      const proc = spawnSync(
        "ffmpeg",
        [
          "-y",
          "-ss",
          String(sec),
          "-i",
          resolvedVideo,
          "-frames:v",
          "1",
          outFile,
        ],
        { encoding: "utf8" },
      );
      if (proc.status === 0 && existsSync(outFile)) {
        outputs.push(outFile);
      }
    }
    if (outputs.length > 0) return outputs;
  }

  // Fallback when duration probing fails: sample 1 frame per second (capped).
  const pattern = join(resolvedOut, `${prefix}-%02d.png`);
  const fallback = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      resolvedVideo,
      "-vf",
      "fps=1",
      "-frames:v",
      String(Math.max(1, options.count ?? 4)),
      pattern,
    ],
    { encoding: "utf8" },
  );
  if (fallback.status !== 0) {
    throw new Error(
      `extractKeyframes failed (exit ${fallback.status ?? "null"}): ${fallback.stderr || fallback.stdout}`,
    );
  }
  return readdirSync(resolvedOut)
    .filter((name) => name.startsWith(`${prefix}-`) && name.endsWith(".png"))
    .sort()
    .map((name) => join(resolvedOut, name));
}
