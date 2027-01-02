import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { Database } from "bun:sqlite";
import {
  attachScreenshotsToPr,
  DEFAULT_PR_REPO,
  DEFAULT_PR_SECTION_TITLE,
  ensureClientWebBundle,
} from "../../../../scripts/ui-snap.ts";
import { buildEtaStorageInitEntries } from "./video-helpers.ts";

type ThemeMode = "light" | "dark";
type UiMode = "legacy" | "next";
type SeedPreset =
  | "none"
  | "basic"
  | "rich"
  | "inbox"
  | "markdown-blocks"
  | "reply-watches"
  | "plugins"
  | "typography"
  | "long-reply";

interface ViewportSpec {
  width: number;
  height: number;
  label: string;
}

interface ShotSpec {
  name: string;
  route: string;
  viewport: ViewportSpec;
  theme: ThemeMode;
  ui: UiMode;
  touch?: boolean;
}

interface ShotActionSpec {
  shot?: string;
  selector: string;
}

interface ShotFillSpec {
  shot?: string;
  selector: string;
  value: string;
}

interface InputStyleSnapshot {
  ariaLabel: string;
  placeholder: string;
  value: string;
  hasPhClass: boolean;
  color: string;
  placeholderColor: string;
  caretColor: string;
}

interface CliConfig {
  webDir: string;
  outDir: string;
  buildMode: "none" | "incremental" | "rebuild";
  attachPr?: number;
  prRepo: string;
  prSectionTitle: string;
  dryRun: boolean;
  shots: ShotSpec[];
  scale: number;
  seed: SeedPreset;
  ui: UiMode;
  locale: string;
  clicks: ShotActionSpec[];
  fills: ShotFillSpec[];
  types: ShotFillSpec[];
  storageEntries: ShotFillSpec[];
  html: boolean;
  title: string;
  fullPage: boolean;
  waitMs: number;
  port: number;
  timeoutMs: number;
  keepHome: boolean;
  sshConfig?: string;
}

interface SeedSummary {
  projectId?: string;
  conversationId?: string;
  conversationIds?: Record<string, string>;
  expectedTexts?: Record<string, string>;
  agentIds: string[];
  taskIds: string[];
  routineId?: string;
}

interface CapturedShot {
  index: number;
  file: string;
  name: string;
  route: string;
  url: string;
  width: number;
  height: number;
  scale: number;
  theme: ThemeMode;
  ui: UiMode;
  bytes: number;
  inputs?: InputStyleSnapshot[];
}

interface PlaywrightPage {
  goto: (
    url: string,
    options?: { waitUntil?: "load" | "domcontentloaded"; timeout?: number },
  ) => Promise<unknown>;
  setViewportSize: (size: { width: number; height: number }) => Promise<void>;
  emulateMedia: (options: {
    colorScheme?: "light" | "dark";
    reducedMotion?: "reduce" | "no-preference";
  }) => Promise<void>;
  waitForFunction: (
    fn: string | (() => boolean),
    arg?: unknown,
    options?: { timeout?: number },
  ) => Promise<unknown>;
  waitForTimeout: (ms: number) => Promise<void>;
  screenshot: (options: {
    path: string;
    fullPage?: boolean;
  }) => Promise<Uint8Array>;
  evaluate: <R = unknown>(
    fn: string | ((arg: never) => R),
    arg?: unknown,
  ) => Promise<R>;
  keyboard: {
    type: (text: string, options?: { delay?: number }) => Promise<void>;
  };
  locator: (selector: string) => {
    first: () => {
      isVisible: (options?: { timeout?: number }) => Promise<boolean>;
      click: (options?: { timeout?: number }) => Promise<void>;
      fill: (value: string, options?: { timeout?: number }) => Promise<void>;
      focus: (options?: { timeout?: number }) => Promise<void>;
    };
  };
}

interface PlaywrightContext {
  addInitScript: (
    fn: (entries: Record<string, string>) => void,
    arg: Record<string, string>,
  ) => Promise<void>;
  newPage: () => Promise<PlaywrightPage>;
  close: () => Promise<void>;
}

interface PlaywrightBrowser {
  newContext: (options: {
    viewport: { width: number; height: number };
    deviceScaleFactor: number;
    colorScheme: ThemeMode;
    reducedMotion: "reduce";
    locale: string;
    hasTouch?: boolean;
    permissions?: string[];
  }) => Promise<PlaywrightContext>;
  close: () => Promise<void>;
}

interface PlaywrightChromium {
  launch: (options?: {
    headless?: boolean;
    executablePath?: string;
    args?: string[];
  }) => Promise<PlaywrightBrowser>;
}

interface PlaywrightLike {
  chromium?: PlaywrightChromium;
  default?: { chromium?: PlaywrightChromium };
}

const REPO_ROOT = resolve(import.meta.dir, "../../../..");
const DEFAULT_WEB_DIR = resolve(REPO_ROOT, "apps/client/dist/Eta");
const HOST_ENTRY = resolve(REPO_ROOT, "apps/eta/src/main.ts");

const VIEWPORT_PRESETS: Record<string, ViewportSpec> = {
  desktop: { width: 1280, height: 800, label: "1280x800" },
  wide: { width: 1440, height: 900, label: "1440x900" },
  tablet: { width: 1024, height: 768, label: "1024x768" },
  phone: { width: 390, height: 844, label: "390x844" },
};

const KNOWN_ROUTES = new Set([
  "chat",
  "tasks",
  "routines",
  "plugins",
  "market",
  "usage",
  "settings",
  "captain",
  "pending",
  "more",
  "onboard",
]);

function logInfo(message: string): void {
  process.stdout.write(`${message}\n`);
}

function logError(message: string): void {
  process.stderr.write(`${message}\n`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function usageText(): string {
  return [
    "Usage: bun run ui:snap -- [options]",
    "   or: bun .agents/skills/eta-screenshot/scripts/capture-ui.ts [options]",
    "",
    "Optionally build apps/client/dist/Eta incrementally with pinned nsh and warm",
    "caches, boot an isolated Eta host, seed sample workspace data via WS RPC,",
    "capture screenshots with Playwright, optionally generate an index.html gallery,",
    "and optionally attach a ## Screenshots table inline to a GitHub PR.",
    "",
    "Options:",
    `  --web-dir <dir>           Built web directory (default: ${DEFAULT_WEB_DIR})`,
    "  --out <dir>               Output directory (default: /tmp/eta-shots/capture-<ts>)",
    "  --build                   Build apps/client/dist/Eta when missing or stale (default in ui:snap)",
    "  --rebuild                 Force a clean package:web rebuild before capture",
    "  --no-build                Skip build/freshness check (overrides --build)",
    "  --routes <csv>            Routes to capture (default: chat)",
    "                            Examples: chat,tasks,settings or /settings?settings=update",
    "  --widths <csv>            Viewports (default: 1280x800)",
    "                            Presets: desktop, wide, tablet, phone, WxH, or width",
    "  --themes <csv>            Themes: light, dark, or light,dark (default: light,dark)",
    "  --shots <csv>             Explicit shot list overriding --routes:",
    "                            name:route[@WxH][@light|dark][@legacy|next][@touch]",
    "                            Example: chat-dark:/chat@1280x800@dark,tasks-m:tasks@phone@light@touch",
    "  --ui <legacy|next>        Default UI shell version (default: legacy)",
    '  --locale <bcp47>          Browser context locale (default: "en-US")',
    "  --click, --clicks <spec>  Repeatable click before capture: [shotName:]selector",
    "  --fill <spec>             Repeatable fill before capture: [shotName:]selector=value",
    "  --type <spec>             Repeatable focus + keyboard.type before capture: [shotName:]selector=value",
    "  --storage <spec>          Repeatable localStorage init entry: [shotName:]key=value",
    "  --scale <number>          Device scale factor (default: 2)",
    "  --seed <preset>           Seed preset: none | basic | rich | inbox | markdown-blocks | reply-watches | plugins | typography | long-reply (default: basic)",
    "  --html                    Generate self-contained <out>/index.html for publish_artifact",
    '  --title <text>            HTML gallery title (default: "Eta UI Captures")',
    "  --full-page               Capture full scrollable page instead of viewport",
    "  --wait-ms <ms>            Extra settle wait after ready check (default: 400)",
    "  --port <number>           Host port, 0 for ephemeral free port (default: 0)",
    "  --timeout-ms <ms>         Startup & render timeout in ms (default: 30000)",
    "  --keep-home               Keep temporary isolated HOME directory on exit",
    "  --ssh-config <path>       Copy an SSH config into the isolated host's ~/.ssh/config",
    "  --attach-pr <number>      Merge ## Screenshots table into PR and upload PNGs via gh pr edit --attach",
    `  --pr-repo <owner/repo>    Target GitHub repo for --attach-pr (default: ${DEFAULT_PR_REPO})`,
    `  --pr-section-title <text> Heading title for --attach-pr (default: "${DEFAULT_PR_SECTION_TITLE}")`,
    "  --dry-run                 Preview --attach-pr Markdown and gh command without mutating the PR",
    "  -h, --help                Show this help message",
    "",
  ].join("\n");
}

function failCli(message: string): never {
  logError(`error: ${message}\n\n${usageText()}`);
  process.exit(1);
}

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseViewport(raw: string): ViewportSpec {
  const token = raw.trim().toLowerCase();
  const preset = VIEWPORT_PRESETS[token];
  if (preset) return preset;

  const pairMatch = /^(\d+)x(\d+)$/.exec(token);
  if (pairMatch) {
    const width = Number(pairMatch[1]);
    const height = Number(pairMatch[2]);
    if (width < 200 || height < 200 || width > 4096 || height > 4096) {
      failCli(`viewport dimensions out of range: ${raw}`);
    }
    return { width, height, label: `${width}x${height}` };
  }

  if (/^\d+$/.test(token)) {
    const width = Number(token);
    if (width < 200 || width > 4096) {
      failCli(`viewport width out of range: ${raw}`);
    }
    const height =
      width >= 1400 ? 900 : width >= 1200 ? 800 : width >= 600 ? 768 : 844;
    return { width, height, label: `${width}x${height}` };
  }

  failCli(
    `invalid viewport "${raw}" (expected desktop, wide, tablet, phone, WxH, or width)`,
  );
}

function parseTheme(raw: string): ThemeMode {
  const token = raw.trim().toLowerCase();
  if (token === "light" || token === "dark") return token;
  failCli(`invalid theme "${raw}" (expected light or dark)`);
}

function parseUiMode(raw: string): UiMode {
  const token = raw.trim().toLowerCase();
  if (token === "legacy" || token === "next") return token;
  failCli(`invalid --ui value "${raw}" (expected legacy or next)`);
}

function parseSeedPreset(raw: string): SeedPreset {
  const token = raw.trim().toLowerCase();
  if (
    token === "none" ||
    token === "basic" ||
    token === "rich" ||
    token === "inbox" ||
    token === "markdown-blocks" ||
    token === "reply-watches" ||
    token === "plugins" ||
    token === "typography" ||
    token === "long-reply"
  ) {
    return token;
  }
  failCli(
    `invalid --seed value "${raw}" (expected none, basic, rich, inbox, markdown-blocks, reply-watches, plugins, typography, or long-reply)`,
  );
}

function parsePositiveNumber(raw: string, flag: string): number {
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value <= 0) {
    failCli(`${flag} must be a positive number, got "${raw}"`);
  }
  return value;
}

function parseNonNegativeInt(raw: string, flag: string): number {
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < 0) {
    failCli(`${flag} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

function normalizeRoute(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "/";
  if (trimmed.startsWith("/")) {
    return trimmed === "/chat" ? "/" : trimmed;
  }
  const [head, ...rest] = trimmed.split("?");
  const query = rest.length > 0 ? `?${rest.join("?")}` : "";
  if (head === "chat" || head === "") return `/${query}`;
  if (KNOWN_ROUTES.has(head)) return `/${head}${query}`;
  return `/${trimmed}`;
}

function routeSlug(route: string): string {
  if (route === "/" || route.startsWith("/?")) return "chat";
  return (
    route
      .replace(/^\/+/, "")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "page"
  );
}

function sanitizeSlug(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "shot"
  );
}

function buildShots(options: {
  routesRaw?: string;
  shotsRaw?: string;
  widthsRaw?: string;
  themesRaw?: string;
  defaultUi: UiMode;
}): ShotSpec[] {
  const viewports = splitCsv(options.widthsRaw ?? "1280x800").map(
    parseViewport,
  );
  const themes = splitCsv(options.themesRaw ?? "light,dark").map(parseTheme);
  if (viewports.length === 0) failCli("--widths produced no viewports");
  if (themes.length === 0) failCli("--themes produced no themes");

  const result: ShotSpec[] = [];
  if (options.shotsRaw !== undefined && options.shotsRaw.trim() !== "") {
    for (const entry of splitCsv(options.shotsRaw)) {
      const colonIdx = entry.indexOf(":");
      const explicitName =
        colonIdx > 0 ? entry.slice(0, colonIdx).trim() : undefined;
      const specBody =
        colonIdx > 0 ? entry.slice(colonIdx + 1).trim() : entry.trim();
      const parts = specBody
        .split("@")
        .map((part) => part.trim())
        .filter(Boolean);
      if (parts.length === 0) failCli(`empty shot spec "${entry}"`);

      const route = normalizeRoute(parts[0]!);
      let explicitViewport: ViewportSpec | undefined;
      let explicitTheme: ThemeMode | undefined;
      let explicitUi: UiMode | undefined;
      let explicitTouch = false;

      for (const modifier of parts.slice(1)) {
        const lower = modifier.toLowerCase();
        if (lower === "light" || lower === "dark") {
          explicitTheme = lower;
        } else if (lower === "legacy" || lower === "next") {
          explicitUi = lower;
        } else if (lower === "touch") {
          explicitTouch = true;
        } else {
          explicitViewport = parseViewport(modifier);
        }
      }

      const targetViewports = explicitViewport ? [explicitViewport] : viewports;
      const targetThemes = explicitTheme ? [explicitTheme] : themes;
      const ui = explicitUi ?? options.defaultUi;
      const multi = targetViewports.length * targetThemes.length > 1;

      for (const viewport of targetViewports) {
        for (const theme of targetThemes) {
          const baseName = explicitName ?? routeSlug(route);
          const name = multi
            ? `${baseName}-${viewport.label}-${theme}`
            : baseName;
          result.push({
            name,
            route,
            viewport,
            theme,
            ui,
            touch: explicitTouch || undefined,
          });
        }
      }
    }
    return result;
  }

  const routes = splitCsv(options.routesRaw ?? "chat").map(normalizeRoute);
  if (routes.length === 0) failCli("--routes produced no routes");
  for (const route of routes) {
    for (const viewport of viewports) {
      for (const theme of themes) {
        result.push({
          name: `${routeSlug(route)}-${viewport.label}-${theme}`,
          route,
          viewport,
          theme,
          ui: options.defaultUi,
        });
      }
    }
  }
  return result;
}

function defaultOutDir(): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .slice(0, 19);
  return `/tmp/eta-shots/capture-${stamp}`;
}

function parseShotAction(raw: string): ShotActionSpec {
  const colonIdx = raw.indexOf(":");
  if (colonIdx > 0) {
    const candidate = raw.slice(0, colonIdx).trim();
    const rest = raw.slice(colonIdx + 1).trim();
    if (/^[a-z0-9._-]+$/i.test(candidate) && rest.length > 0) {
      return { shot: candidate, selector: rest };
    }
  }
  const selector = raw.trim();
  if (!selector) failCli(`empty --click spec "${raw}"`);
  return { selector };
}

function parseShotFill(raw: string): ShotFillSpec {
  let bracketDepth = 0;
  let quote: string | undefined;
  let eqIdx = -1;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === "\\" && i + 1 < raw.length) {
        i++;
      } else if (ch === quote) {
        quote = undefined;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth--;
    } else if (ch === "=" && bracketDepth === 0) {
      eqIdx = i;
      break;
    }
  }
  if (eqIdx <= 0) {
    failCli(
      `invalid --fill spec "${raw}" (expected [shotName:]selector=value)`,
    );
  }
  const target = parseShotAction(raw.slice(0, eqIdx));
  return { ...target, value: raw.slice(eqIdx + 1) };
}

function parsePrNumber(raw: string): number {
  const normalized = raw.trim().replace(/^#/, "");
  if (!/^\d+$/.test(normalized)) {
    failCli(
      `invalid --attach-pr value "${raw}" (expected a positive PR number)`,
    );
  }
  const num = Number(normalized);
  if (!Number.isSafeInteger(num) || num < 1) {
    failCli(`--attach-pr must be a positive integer, got "${raw}"`);
  }
  return num;
}

function parseCli(argv: string[]): CliConfig {
  const cleanedArgv = argv.filter((arg) => arg !== "--");
  let values: {
    "web-dir"?: string;
    out?: string;
    build?: boolean;
    rebuild?: boolean;
    "no-build"?: boolean;
    routes?: string;
    widths?: string;
    themes?: string;
    shots?: string;
    ui?: string;
    locale?: string;
    click?: string[];
    clicks?: string[];
    fill?: string[];
    type?: string[];
    storage?: string[];
    scale?: string;
    seed?: string;
    html?: boolean;
    title?: string;
    "full-page"?: boolean;
    "wait-ms"?: string;
    port?: string;
    "timeout-ms"?: string;
    "keep-home"?: boolean;
    "ssh-config"?: string;
    "attach-pr"?: string;
    "pr-repo"?: string;
    "pr-section-title"?: string;
    "dry-run"?: boolean;
    help?: boolean;
  };
  try {
    ({ values } = parseArgs({
      args: cleanedArgv,
      strict: true,
      allowPositionals: false,
      options: {
        "web-dir": { type: "string" },
        out: { type: "string" },
        build: { type: "boolean", default: false },
        rebuild: { type: "boolean", default: false },
        "no-build": { type: "boolean", default: false },
        routes: { type: "string" },
        widths: { type: "string" },
        themes: { type: "string" },
        shots: { type: "string" },
        ui: { type: "string" },
        locale: { type: "string" },
        click: { type: "string", multiple: true },
        clicks: { type: "string", multiple: true },
        fill: { type: "string", multiple: true },
        type: { type: "string", multiple: true },
        storage: { type: "string", multiple: true },
        scale: { type: "string" },
        seed: { type: "string" },
        html: { type: "boolean", default: false },
        title: { type: "string" },
        "full-page": { type: "boolean", default: false },
        "wait-ms": { type: "string" },
        port: { type: "string" },
        "timeout-ms": { type: "string" },
        "keep-home": { type: "boolean", default: false },
        "ssh-config": { type: "string" },
        "attach-pr": { type: "string" },
        "pr-repo": { type: "string" },
        "pr-section-title": { type: "string" },
        "dry-run": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (error) {
    failCli(errorMessage(error));
  }

  if (values.help) {
    process.stdout.write(usageText());
    process.exit(0);
  }

  if (values["no-build"] && values.rebuild) {
    failCli("--no-build cannot be combined with --rebuild");
  }
  const buildMode: "none" | "incremental" | "rebuild" = values["no-build"]
    ? "none"
    : values.rebuild
      ? "rebuild"
      : values.build
        ? "incremental"
        : "none";

  const webDir = resolve(values["web-dir"]?.trim() || DEFAULT_WEB_DIR);
  if (buildMode !== "none" && webDir !== DEFAULT_WEB_DIR) {
    failCli(
      `--build/--rebuild only supports the default web bundle (${DEFAULT_WEB_DIR}); pass --no-build when using --web-dir`,
    );
  }
  const indexPath = join(webDir, "index.html");
  if (buildMode === "none" && !existsSync(indexPath)) {
    failCli(
      [
        `built web bundle not found at ${indexPath}`,
        "Use `bun run ui:snap -- ...` (auto-builds with pinned nsh and warm caches), or pass --build.",
      ].join("\n"),
    );
  }

  const outDir = resolve(values.out?.trim() || defaultOutDir());
  const ui = parseUiMode(values.ui ?? "legacy");
  const seed = parseSeedPreset(values.seed ?? "basic");
  const scale =
    values.scale !== undefined
      ? parsePositiveNumber(values.scale, "--scale")
      : 2;
  if (scale > 4) failCli(`--scale must be <= 4, got ${scale}`);
  const waitMs =
    values["wait-ms"] !== undefined
      ? parseNonNegativeInt(values["wait-ms"], "--wait-ms")
      : 400;
  const port =
    values.port !== undefined ? parseNonNegativeInt(values.port, "--port") : 0;
  if (port > 65_535) failCli(`--port must be <= 65535, got ${port}`);
  const timeoutMs =
    values["timeout-ms"] !== undefined
      ? parsePositiveNumber(values["timeout-ms"], "--timeout-ms")
      : 30_000;
  const attachPr =
    values["attach-pr"] !== undefined
      ? parsePrNumber(values["attach-pr"])
      : undefined;

  const shots = buildShots({
    routesRaw: values.routes,
    shotsRaw: values.shots,
    widthsRaw: values.widths,
    themesRaw: values.themes,
    defaultUi: ui,
  });

  return {
    webDir,
    outDir,
    buildMode,
    attachPr,
    prRepo: values["pr-repo"]?.trim() || DEFAULT_PR_REPO,
    prSectionTitle:
      values["pr-section-title"]?.trim() || DEFAULT_PR_SECTION_TITLE,
    dryRun: values["dry-run"] ?? false,
    shots,
    scale,
    seed,
    ui,
    locale: values.locale?.trim() || "en-US",
    clicks: [...(values.click ?? []), ...(values.clicks ?? [])].map(
      parseShotAction,
    ),
    fills: (values.fill ?? []).map(parseShotFill),
    types: (values.type ?? []).map(parseShotFill),
    storageEntries: (values.storage ?? []).map(parseShotFill),
    html: values.html ?? false,
    title: values.title?.trim() || "Eta UI Captures",
    fullPage: values["full-page"] ?? false,
    waitMs,
    port,
    timeoutMs,
    keepHome: values["keep-home"] ?? false,
    sshConfig: values["ssh-config"]?.trim() || undefined,
  };
}

function listPlaywrightModuleCandidates(): string[] {
  const candidates: string[] = [];
  const envOverride = process.env.PLAYWRIGHT_MODULE?.trim();
  if (envOverride) candidates.push(resolve(envOverride));

  candidates.push("playwright-core", "playwright");

  const home = homedir();
  const bunCacheDir = join(home, ".bun", "install", "cache");
  if (existsSync(bunCacheDir)) {
    const cached = readdirSync(bunCacheDir)
      .filter(
        (entry) =>
          entry.startsWith("playwright-core") ||
          entry.startsWith("playwright@"),
      )
      .sort()
      .reverse();
    for (const entry of cached) {
      const idx = join(bunCacheDir, entry, "index.js");
      if (existsSync(idx)) candidates.push(idx);
    }
  }

  const npxDir = join(home, ".npm", "_npx");
  if (existsSync(npxDir)) {
    for (const entry of readdirSync(npxDir)) {
      const idx = join(
        npxDir,
        entry,
        "node_modules",
        "playwright-core",
        "index.js",
      );
      if (existsSync(idx)) candidates.push(idx);
    }
  }

  const sysTmp = tmpdir();
  if (existsSync(sysTmp)) {
    for (const entry of readdirSync(sysTmp)) {
      if (!entry.startsWith("bunx-") || !entry.includes("playwright")) continue;
      const idx = join(
        sysTmp,
        entry,
        "node_modules",
        "playwright-core",
        "index.js",
      );
      if (existsSync(idx)) candidates.push(idx);
    }
  }

  return [...new Set(candidates)];
}

async function loadChromium(): Promise<PlaywrightChromium> {
  const errors: string[] = [];
  for (const specifier of listPlaywrightModuleCandidates()) {
    try {
      const loaded = (await import(specifier)) as PlaywrightLike;
      const chromium = loaded.chromium ?? loaded.default?.chromium;
      if (chromium) return chromium;
    } catch (error) {
      errors.push(`${specifier}: ${errorMessage(error)}`);
    }
  }
  throw new Error(
    [
      "could not load playwright-core or playwright.",
      "Run via `bunx -p playwright-core bun .agents/skills/eta-screenshot/scripts/capture-ui.ts ...` or set PLAYWRIGHT_MODULE.",
      `Tried: ${errors.slice(0, 4).join("; ")}`,
    ].join("\n"),
  );
}

function findChromiumExecutable(): string | undefined {
  const explicit = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (explicit && existsSync(explicit)) return explicit;

  const browserRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH?.trim(),
    join(homedir(), ".cache", "ms-playwright"),
    join(homedir(), "Library", "Caches", "ms-playwright"),
  ].filter((item): item is string => Boolean(item && existsSync(item)));

  const hits: { path: string; mtimeMs: number }[] = [];
  for (const root of browserRoots) {
    for (const entry of readdirSync(root)) {
      if (
        !entry.startsWith("chromium-") &&
        !entry.startsWith("chromium_headless_shell-")
      ) {
        continue;
      }
      const dir = join(root, entry);
      const candidates = [
        join(dir, "chrome-linux64", "chrome"),
        join(dir, "chrome-linux", "chrome"),
        join(dir, "chrome-headless-shell-linux64", "chrome-headless-shell"),
        join(dir, "chrome-headless-shell-linux", "chrome-headless-shell"),
        join(
          dir,
          "chrome-mac-arm64",
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
          "Google Chrome for Testing",
        ),
        join(
          dir,
          "chrome-mac",
          "Chromium.app",
          "Contents",
          "MacOS",
          "Chromium",
        ),
      ];
      for (const candidate of candidates) {
        if (existsSync(candidate)) {
          hits.push({ path: candidate, mtimeMs: statSync(candidate).mtimeMs });
        }
      }
    }
  }

  hits.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (hits.length > 0) return hits[0]!.path;

  const systemBins = [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  return systemBins.find((bin) => existsSync(bin));
}

async function launchChromium(
  chromium: PlaywrightChromium,
): Promise<PlaywrightBrowser> {
  const launchArgs = [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu-sandbox",
  ];
  try {
    return await chromium.launch({ headless: true, args: launchArgs });
  } catch (initialError) {
    const fallbackExecutable = findChromiumExecutable();
    if (!fallbackExecutable) throw initialError;
    return await chromium.launch({
      headless: true,
      executablePath: fallbackExecutable,
      args: launchArgs,
    });
  }
}

async function startIsolatedHost(options: {
  shotHome: string;
  nshHome: string;
  port: number;
  webDir: string;
  timeoutMs: number;
}): Promise<{ child: ChildProcess; port: number; stderrLines: string[] }> {
  const child = spawn(
    "bun",
    [
      HOST_ENTRY,
      "--port",
      String(options.port),
      "--host",
      "127.0.0.1",
      "--web-dir",
      options.webDir,
      "--no-llm",
      "--no-web",
    ],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        HOME: options.shotHome,
        // Node's homedir() on Windows reads USERPROFILE, not HOME: without this the
        // isolated host would open the user's real ~/.eta instead of the shot's home.
        ...(process.platform === "win32"
          ? { USERPROFILE: options.shotHome }
          : {}),
        NSH_HOME: options.nshHome,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  const stderrLines: string[] = [];
  const stdoutDecoder = new TextDecoder();
  const stderrDecoder = new TextDecoder();
  let stdoutBuf = "";
  let stderrBuf = "";
  let resolvedPort: number | undefined;
  let exitInfo: string | undefined;

  child.stdout?.on("data", (chunk: Uint8Array) => {
    stdoutBuf += stdoutDecoder.decode(chunk, { stream: true });
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      try {
        const parsed = JSON.parse(trimmed) as { port?: unknown };
        if (typeof parsed.port === "number" && parsed.port > 0) {
          resolvedPort = parsed.port;
        }
      } catch {
        // Ignore non-JSON log lines.
      }
    }
  });

  child.stderr?.on("data", (chunk: Uint8Array) => {
    stderrBuf += stderrDecoder.decode(chunk, { stream: true });
    const lines = stderrBuf.split(/\r?\n/);
    stderrBuf = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) {
        stderrLines.push(line);
        if (stderrLines.length > 60) stderrLines.shift();
      }
    }
  });

  child.once("exit", (code, signal) => {
    exitInfo = `code=${code ?? "null"} signal=${signal ?? "null"}`;
  });

  const deadline = Date.now() + options.timeoutMs;
  while (Date.now() < deadline) {
    if (exitInfo !== undefined) {
      throw new Error(
        `isolated host exited early (${exitInfo}):\n${stderrLines.join("\n")}`,
      );
    }
    if (resolvedPort !== undefined) {
      try {
        const res = await fetch(`http://127.0.0.1:${resolvedPort}/up`, {
          signal: AbortSignal.timeout(2_000),
        });
        if (res.ok) {
          return { child, port: resolvedPort, stderrLines };
        }
      } catch {
        // Host listener still warming up.
      }
    }
    await Bun.sleep(50);
  }

  throw new Error(
    `timed out waiting for isolated host on /up:\n${stderrLines.join("\n")}`,
  );
}

async function stopChildProcess(
  child: ChildProcess | undefined,
): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolveStop) => {
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Process already exited.
      }
      resolveStop();
    }, 3_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolveStop();
    });
    try {
      child.kill("SIGTERM");
    } catch {
      clearTimeout(timer);
      resolveStop();
    }
  });
}

interface WireRpcClient {
  call: <T = unknown>(
    target: string,
    action: string,
    args?: unknown,
  ) => Promise<T>;
  close: () => void;
}

async function connectWireRpc(
  port: number,
  timeoutMs: number,
): Promise<WireRpcClient> {
  const url = `ws://127.0.0.1:${port}/ws`;
  const socket = new WebSocket(url);
  const pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();
  let nextId = 1;
  let helloReceived = false;

  await new Promise<void>((resolveHello, rejectHello) => {
    const timer = setTimeout(() => {
      rejectHello(new Error(`timed out waiting for WS hello at ${url}`));
    }, timeoutMs);

    socket.addEventListener("error", () => {
      clearTimeout(timer);
      rejectHello(new Error(`WS connection failed at ${url}`));
    });

    socket.addEventListener("message", (event) => {
      let frame: {
        type?: string;
        requestId?: string;
        ok?: boolean;
        result?: unknown;
        error?: string;
      };
      try {
        frame = JSON.parse(String(event.data)) as typeof frame;
      } catch {
        return;
      }
      if (frame.type === "hello" && !helloReceived) {
        helloReceived = true;
        clearTimeout(timer);
        resolveHello();
        return;
      }
      if (frame.type === "reply" && typeof frame.requestId === "string") {
        const waiter = pending.get(frame.requestId);
        if (!waiter) return;
        pending.delete(frame.requestId);
        if (frame.ok) waiter.resolve(frame.result);
        else waiter.reject(new Error(frame.error ?? "wire call failed"));
      }
    });
  });

  return {
    call<T = unknown>(
      target: string,
      action: string,
      args?: unknown,
    ): Promise<T> {
      const requestId = `shot-${nextId++}`;
      const frame = {
        op: "call",
        target,
        action,
        ...(args === undefined ? {} : { args }),
        requestId,
      };
      return new Promise<T>((resolveCall, rejectCall) => {
        const timer = setTimeout(() => {
          pending.delete(requestId);
          rejectCall(new Error(`wire call timeout: ${target}.${action}`));
        }, timeoutMs);
        pending.set(requestId, {
          resolve: (value) => {
            clearTimeout(timer);
            resolveCall(value as T);
          },
          reject: (err) => {
            clearTimeout(timer);
            rejectCall(err);
          },
        });
        socket.send(JSON.stringify(frame));
      });
    },
    close() {
      for (const [id, waiter] of pending) {
        waiter.reject(new Error(`wire closed before reply to ${id}`));
      }
      pending.clear();
      socket.close();
    },
  };
}

async function findFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.once("error", rejectPort);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolvePort(port));
      } else {
        srv.close(() => rejectPort(new Error("could not allocate free port")));
      }
    });
  });
}

async function seedPluginsShowcase(
  wire: WireRpcClient,
  shotHome: string,
): Promise<() => void> {
  const pluginsRoot = join(shotHome, ".eta", "plugins");
  const reposRoot = join(shotHome, "market-repos");
  const pgRepoDir = join(reposRoot, "postgres-ro");
  const PLUGIN_SCHEMA =
    "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
  const MCP_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";

  // 0. Local git repository for postgres-ro served over git:// so MarketPreviewModal resolves cleanly
  mkdirSync(join(pgRepoDir, "skills", "explain-query"), { recursive: true });
  writeFileSync(
    join(pgRepoDir, "plugin.json"),
    JSON.stringify({
      $schema: PLUGIN_SCHEMA,
      name: "postgres-ro",
      version: "1.2.1",
      description:
        "Read-only schema inspection, slow query explain plans, and index tips.",
      extensions: {
        "tech.0xfe.eta": {
          config: {
            database_url: {
              type: "string",
              title: "DATABASE_URL",
              description: "Read-only PostgreSQL connection string.",
              required: true,
              secret: true,
            },
          },
          requires: ["node"],
        },
      },
    }),
  );
  writeFileSync(
    join(pgRepoDir, "mcp.json"),
    JSON.stringify({
      $schema: MCP_SCHEMA,
      mcpServers: {
        postgres: {
          type: "stdio",
          command: "node",
          args: ["index.js"],
          env: { PG_READONLY: "1" },
        },
      },
    }),
  );
  writeFileSync(
    join(pgRepoDir, "skills", "explain-query", "SKILL.md"),
    "---\nname: explain-query\ndescription: Run EXPLAIN ANALYZE on slow SQL statements.\n---\n\nInspect query plan.\n",
  );
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Eta Shot",
    GIT_AUTHOR_EMAIL: "shot@example.com",
    GIT_COMMITTER_NAME: "Eta Shot",
    GIT_COMMITTER_EMAIL: "shot@example.com",
  };
  spawnSync("git", ["init", "-q", "-b", "main"], {
    cwd: pgRepoDir,
    env: gitEnv,
  });
  spawnSync("git", ["add", "."], { cwd: pgRepoDir, env: gitEnv });
  spawnSync("git", ["commit", "-qm", "feat: initial postgres-ro plugin"], {
    cwd: pgRepoDir,
    env: gitEnv,
  });
  const gitPort = await findFreePort();
  const gitDaemon = spawn(
    "git",
    [
      "daemon",
      "--reuseaddr",
      "--export-all",
      "--listen=127.0.0.1",
      `--port=${gitPort}`,
      `--base-path=${reposRoot}`,
      reposRoot,
    ],
    { stdio: "ignore" },
  );
  const pgRepoUrl = `git://127.0.0.1:${gitPort}/postgres-ro`;
  // Give git-daemon a moment to bind the loopback port
  const gitDeadline = Date.now() + 2_000;
  while (Date.now() < gitDeadline) {
    const probe = spawnSync("git", ["ls-remote", pgRepoUrl, "HEAD"], {
      timeout: 500,
    });
    if (probe.status === 0) break;
    await Bun.sleep(50);
  }

  // 1. Healthy active plugin served over git:// and installed via plugins.add so Market shows real "✓ Installed" + capability metadata
  const ghRepoDir = join(reposRoot, "github-mcp");
  mkdirSync(join(ghRepoDir, "skills", "pr-review"), { recursive: true });
  writeFileSync(
    join(ghRepoDir, "plugin.json"),
    JSON.stringify({
      $schema: PLUGIN_SCHEMA,
      name: "github-mcp",
      version: "2.3.1",
      description:
        "Read and review repositories, pull requests, Actions runs, and issues.",
      extensions: {
        "tech.0xfe.eta": {
          config: {
            github_host: {
              type: "string",
              title: "GitHub Host",
              description: "Hostname for github.com or Enterprise Server.",
              default: "github.com",
            },
            auto_label: {
              type: "boolean",
              title: "Auto-label PRs",
              description: "Apply size labels automatically on open PRs.",
              default: true,
            },
          },
          requires: ["node"],
        },
      },
    }),
  );
  writeFileSync(
    join(ghRepoDir, "mcp.json"),
    JSON.stringify({
      $schema: MCP_SCHEMA,
      mcpServers: {
        github: {
          type: "stdio",
          command: "node",
          args: ["server.js"],
          env: { GITHUB_HOST: "github.com" },
        },
      },
    }),
  );
  writeFileSync(
    join(ghRepoDir, "skills", "pr-review", "SKILL.md"),
    "---\nname: pr-review\ndescription: Review pull request diffs for bugs and style drift.\n---\n\nInspect the diff carefully.\n",
  );
  spawnSync("git", ["init", "-q", "-b", "main"], {
    cwd: ghRepoDir,
    env: gitEnv,
  });
  spawnSync("git", ["add", "."], { cwd: ghRepoDir, env: gitEnv });
  spawnSync("git", ["commit", "-qm", "feat: initial github-mcp plugin"], {
    cwd: ghRepoDir,
    env: gitEnv,
  });
  const ghSha = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: ghRepoDir,
    encoding: "utf8",
  }).stdout.trim();
  const ghRepoUrl = `git://127.0.0.1:${gitPort}/github-mcp`;
  const ghDeadline = Date.now() + 2_000;
  while (Date.now() < ghDeadline) {
    const probe = spawnSync("git", ["ls-remote", ghRepoUrl, "HEAD"], {
      timeout: 500,
    });
    if (probe.status === 0) break;
    await Bun.sleep(50);
  }

  // 2. Needs-config plugin with missing required secret credential
  const linearDir = join(pluginsRoot, "linear-sync");
  mkdirSync(linearDir, { recursive: true });
  writeFileSync(
    join(linearDir, "plugin.json"),
    JSON.stringify({
      $schema: PLUGIN_SCHEMA,
      name: "linear-sync",
      version: "1.3.2",
      description:
        "Sync sprint cycles, issue triage, and engineering roadmaps with Linear.",
      extensions: {
        "tech.0xfe.eta": {
          config: {
            linear_api_key: {
              type: "string",
              title: "LINEAR_API_KEY",
              description: "Personal or workspace API key from Linear.",
              required: true,
              secret: true,
            },
            team_key: {
              type: "string",
              title: "Default team key",
              default: "ETA",
            },
          },
        },
      },
    }),
  );
  writeFileSync(
    join(linearDir, "mcp.json"),
    JSON.stringify({
      $schema: MCP_SCHEMA,
      mcpServers: {
        linear: {
          type: "streamable-http",
          url: "https://mcp.linear.app/mcp",
        },
      },
    }),
  );

  // 3. Healthy plugin with bundled skill and bundled agent
  const figmaDir = join(pluginsRoot, "figma-design");
  mkdirSync(join(figmaDir, "skills", "inspect-frame"), { recursive: true });
  mkdirSync(join(figmaDir, "agents"), { recursive: true });
  writeFileSync(
    join(figmaDir, "plugin.json"),
    JSON.stringify({
      $schema: PLUGIN_SCHEMA,
      name: "figma-design",
      version: "1.1.0",
      description:
        "Inspect Figma frames, design tokens, variables, and component specs.",
      agents: "./agents/",
    }),
  );
  writeFileSync(
    join(figmaDir, "skills", "inspect-frame", "SKILL.md"),
    "---\nname: inspect-frame\ndescription: Extract spacing, radii, and palette values from a Figma node.\n---\n\nInspect node properties.\n",
  );
  writeFileSync(
    join(figmaDir, "agents", "design-auditor.md"),
    "---\nname: Design Auditor\ndescription: Audits UI implementation parity against approved Figma frames.\n---\n\nCompare UI captures to design specs.\n",
  );

  // 4. Local ephemeral catalog server serving two clean marketplace.json catalogs
  const officialCatalog = {
    name: "Official",
    plugins: [
      {
        name: "postgres-ro",
        description:
          "Read-only schema inspection, slow query explain plans, and index tips.",
        author: "0xfe-project",
        version: "1.2.1",
        source: { source: "url", url: pgRepoUrl },
      },
      {
        name: "github-mcp",
        description:
          "Read and review repositories, pull requests, Actions runs, and issues.",
        author: "0xfe-project",
        version: "2.3.1",
        source: { source: "url", url: ghRepoUrl },
      },
      {
        name: "context7-docs",
        description:
          "Look up up-to-date library docs, API references, and migration guides.",
        author: "0xfe-project",
        version: "1.4.0",
        source: { source: "github", repo: "0xfe-project/eta-plugin-context7" },
      },
      {
        name: "notion-sync",
        description:
          "Search workspace pages, meeting notes, and structured project wikis.",
        author: "0xfe-project",
        version: "1.1.2",
        source: { source: "github", repo: "0xfe-project/eta-plugin-notion" },
      },
      {
        name: "linear-sync",
        description:
          "Sync sprint cycles, issue triage, and engineering roadmaps with Linear.",
        author: "0xfe-project",
        version: "1.3.2",
        source: { source: "github", repo: "0xfe-project/eta-plugin-linear" },
      },
    ],
  };

  const communityCatalog = {
    name: "Community",
    plugins: [
      {
        name: "sentry-triage",
        description:
          "Pull stack traces, group regressions, and draft incident summaries.",
        author: "community",
        version: "0.9.4",
        source: { source: "github", repo: "eta-community/sentry-triage" },
      },
      {
        name: "slack-digest",
        description:
          "Search channel threads and post async standup or release digests.",
        author: "community",
        version: "1.0.8",
        source: { source: "github", repo: "eta-community/slack-digest" },
      },
      {
        name: "cloudflare-edge",
        description:
          "Inspect Workers logs, KV namespaces, D1 tables, and Pages previews.",
        author: "community",
        version: "1.1.3",
        source: { source: "github", repo: "eta-community/cloudflare-edge" },
      },
      {
        name: "stripe-billing",
        description:
          "Look up invoices, subscriptions, webhook events, and dispute status.",
        author: "community",
        version: "0.7.2",
        source: { source: "github", repo: "eta-community/stripe-billing" },
      },
      {
        name: "bad--entry",
        description: "Invalid entry name to demonstrate Skipped diagnostics.",
        source: { source: "github", repo: "eta-community/bad-entry" },
      },
    ],
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/official.json") {
        return Response.json(officialCatalog);
      }
      if (url.pathname === "/community.json") {
        return Response.json(communityCatalog);
      }
      return new Response("not found", { status: 404 });
    },
  });

  const existing = await wire.call<{
    sources: Array<{ url: string; kind?: string }>;
  }>("plugins", "marketSettings", {});
  for (const src of existing.sources) {
    if (src.kind === "composio") {
      await wire.call("plugins", "marketSetSourceEnabled", {
        url: src.url,
        enabled: false,
      });
    } else {
      await wire.call("plugins", "marketRemoveSource", { url: src.url });
    }
  }
  await wire.call("plugins", "marketAddSource", {
    name: "Official",
    url: `http://127.0.0.1:${server.port}/official.json`,
  });
  await wire.call("plugins", "marketAddSource", {
    name: "Community",
    url: `http://127.0.0.1:${server.port}/community.json`,
  });
  await wire.call("plugins", "add", {
    repo: ghRepoUrl,
    path: "",
    sha: ghSha,
  });
  await wire.call("plugins", "recheck", {});
  await wire.call("plugins", "marketCatalog", {});

  return () => {
    server.stop(true);
    try {
      gitDaemon.kill("SIGTERM");
    } catch {
      // Already stopped.
    }
  };
}

async function seedHostData(
  wire: WireRpcClient,
  shotHome: string,
  preset: SeedPreset,
): Promise<{ summary: SeedSummary; close?: () => void }> {
  const summary: SeedSummary = { agentIds: [], taskIds: [] };
  if (preset === "none") return { summary };

  const demoProjectPath = join(shotHome, "workspace", "demo-project");
  const skillsDir = join(demoProjectPath, ".agents", "skills");
  mkdirSync(join(skillsDir, "deploy-check"), { recursive: true });
  writeFileSync(
    join(skillsDir, "deploy-check", "SKILL.md"),
    "---\nname: deploy-check\ndescription: Verify production release readiness.\n---\n\nRun release checks.\n",
  );
  mkdirSync(join(skillsDir, "review-pr"), { recursive: true });
  writeFileSync(
    join(skillsDir, "review-pr", "SKILL.md"),
    "---\nname: review-pr\ndescription: Inspect pull request diffs for regressions.\n---\n\nReview the diff.\n",
  );
  const { project } = await wire.call<{
    project: { id: string; machineId: string };
  }>("projects", "create", { path: demoProjectPath, name: "demo-project" });
  summary.projectId = project.id;
  await wire.call("machines", "rename", {
    machineId: project.machineId,
    name: "studio",
  });

  const { agent: ada } = await wire.call<{ agent: { id: string } }>(
    "agents",
    "create",
    {
      name: "Ada",
      model: "demo:claude-sonnet",
      instructions: "Frontend and design systems engineer.",
    },
  );
  const { agent: lin } = await wire.call<{ agent: { id: string } }>(
    "agents",
    "create",
    {
      name: "Lin",
      model: "demo:gpt-5",
      instructions: "Backend and protocol reviewer.",
    },
  );
  summary.agentIds.push(ada.id, lin.id);

  if (preset === "markdown-blocks") {
    const showcases: Array<{
      id: string;
      name: string;
      prompt: string;
      readyText: string;
      reply: string;
    }> = [
      {
        id: "md-plot",
        name: "Plot",
        prompt: "Show API and Worker P95 latency over the last 5 days.",
        readyText: "API & Worker P95 Latency",
        reply: [
          '```plot type="bar" title="API & Worker P95 Latency" subtitle="Rolling 5-day window" unit="ms"',
          '[{"day":"Mon","api":120,"worker":48},{"day":"Tue","api":98,"worker":42},{"day":"Wed","api":112,"worker":54},{"day":"Thu","api":91,"worker":39},{"day":"Fri","api":84,"worker":35}]',
          "```",
        ].join("\n"),
      },
      {
        id: "md-diff",
        name: "Diff",
        prompt:
          "Show the renderer mode switch diff for apps/client/src/app.ts.",
        readyText: "apps/client/src/app.ts",
        reply: [
          '```diff path="apps/client/src/app.ts"',
          "--- a/apps/client/src/app.ts",
          "+++ b/apps/client/src/app.ts",
          "@@ -1,5 +1,6 @@",
          " const a = 1;",
          " const b = 2;",
          '-const mode = "legacy";',
          '+const mode = "native";',
          "+const plots = true;",
          " export { a, b, mode };",
          "```",
        ].join("\n"),
      },
      {
        id: "md-metrics",
        name: "Metrics",
        prompt: "Summarize release health KPIs for this rollout.",
        readyText: "Release Health",
        reply: [
          '```metrics columns=3 title="Release Health"',
          "[",
          '  { "label": "P95 Latency", "value": "142 ms", "delta": "-18%", "tone": "positive", "detail": "Down from 173 ms", "prompt": "Break down P95 latency by endpoint" },',
          '  { "label": "Error Rate", "value": "0.12%", "delta": "+0.03%", "tone": "warning", "detail": "Retry spikes on eu-west" },',
          '  { "label": "Throughput", "value": "4,280 rps", "delta": "+11%", "tone": "info", "detail": "Peak load window" }',
          "]",
          "```",
        ].join("\n"),
      },
      {
        id: "md-tabs",
        name: "Tabs",
        prompt:
          "Organize rollout notes, endpoint status, and checklist in tabs.",
        readyText: "Endpoints",
        reply: [
          ":::tabs",
          ":::tab[Summary]",
          "Native Markdown UI blocks now render directly with NSH views across **Colorful** and **Minimalist** themes.",
          "",
          "- Zero WebView overhead for charts, diffs, metrics, and tabs",
          "- Tab selection persists while later prose continues streaming",
          ":::",
          ":::tab[Endpoints]",
          "| Service | Region | Status |",
          "| --- | --- | --- |",
          "| API | us-east | Healthy |",
          "| Worker | eu-west | Healthy |",
          ":::",
          ":::tab[Rollout]",
          "Canary traffic holds at **25%** with automatic rollback armed.",
          ":::",
          ":::",
        ].join("\n"),
      },
      {
        id: "md-tabs-diff",
        name: "Tabs + Diff",
        prompt: "Put the patch diffs into tabs with verification notes.",
        readyText: "client/app.ts",
        reply: [
          ":::tabs",
          ":::tab[client/app.ts]",
          '```diff path="apps/client/src/app.ts"',
          "--- a/apps/client/src/app.ts",
          "+++ b/apps/client/src/app.ts",
          "@@ -1,5 +1,6 @@",
          " const a = 1;",
          " const b = 2;",
          '-const mode = "legacy";',
          '+const mode = "native";',
          "+const plots = true;",
          " export { a, b, mode };",
          "```",
          ":::",
          ":::tab[server/tools.ts]",
          '```diff path="apps/eta/src/widget/tools.ts"',
          "--- a/apps/eta/src/widget/tools.ts",
          "+++ b/apps/eta/src/widget/tools.ts",
          "@@ -10,3 +10,3 @@",
          " export const toolSpec = {",
          '-  name: "show_widget",',
          '+  name: "show_html",',
          " };",
          "```",
          ":::",
          ":::tab[Verification]",
          "All parser unit tests and `nsh/test` component tests passed.",
          ":::",
          ":::",
        ].join("\n"),
      },
      {
        id: "md-tabs-plot",
        name: "Tabs + Plot",
        prompt: "Show latency trends and error budget breakdown in tabs.",
        readyText: "P50 vs P95 Trend",
        reply: [
          ":::tabs",
          ":::tab[Latency Trend]",
          '```plot type="line" title="P50 vs P95 Trend" unit="ms"',
          "day,p50,p95",
          "Mon,42,120",
          "Tue,38,104",
          "Wed,41,116",
          "Thu,35,94",
          "Fri,33,86",
          "```",
          ":::",
          ":::tab[Error Budget]",
          '```plot type="bar" title="Budget Burn" unit="%"',
          '[{"week":"W1","used":12},{"week":"W2","used":18},{"week":"W3","used":9}]',
          "```",
          ":::",
          ":::tab[Notes]",
          "Latency improved steadily after switching to native `<Plot>`.",
          ":::",
          ":::",
        ].join("\n"),
      },
      {
        id: "md-tabs-metrics",
        name: "Tabs + Metrics",
        prompt: "Present KPI summary cards and regional split inside tabs.",
        readyText: "KPI Summary",
        reply: [
          ":::tabs",
          ":::tab[KPI Summary]",
          "Release candidate **v0.10.0** meets all latency and reliability targets across production regions.",
          "",
          "```metrics columns=3",
          "[",
          '  { "label": "Availability", "value": "99.98%", "delta": "+0.02%", "tone": "positive", "detail": "Last 30 days" },',
          '  { "label": "P95 Latency", "value": "142 ms", "delta": "-18%", "tone": "positive", "prompt": "Compare P95 by region" },',
          '  { "label": "Retry Rate", "value": "0.12%", "delta": "+0.03%", "tone": "warning", "detail": "eu-west bursts" }',
          "]",
          "```",
          ":::",
          ":::tab[Regional Split]",
          "| Region | P95 | Status |",
          "| --- | --- | --- |",
          "| us-east | 128 ms | Healthy |",
          "| eu-west | 159 ms | Monitoring |",
          ":::",
          ":::tab[Follow-ups]",
          "Investigate transient retry spikes during batch sync in `eu-west`.",
          ":::",
          ":::",
        ].join("\n"),
      },
      {
        id: "md-report",
        name: "Report Composition",
        prompt:
          "Give me a concise release readiness report with metrics, chart, and diff.",
        readyText: "Latency by Region",
        reply: [
          "Rollout checks passed across all canary regions.",
          "",
          "```metrics columns=3",
          "[",
          '  { "label": "P95 Latency", "value": "142 ms", "delta": "-18%", "tone": "positive" },',
          '  { "label": "Error Rate", "value": "0.12%", "delta": "+0.03%", "tone": "warning" },',
          '  { "label": "Throughput", "value": "4,280 rps", "delta": "+11%", "tone": "info" }',
          "]",
          "```",
          "",
          '```plot type="bar" title="Latency by Region" unit="ms"',
          '[{"region":"us-east","p50":44,"p95":128},{"region":"eu-west","p50":52,"p95":159},{"region":"ap-east","p50":47,"p95":136}]',
          "```",
          "",
          '```diff path="config.ts"',
          "--- a/config.ts",
          "+++ b/config.ts",
          "@@ -1,3 +1,3 @@",
          " export const config = {",
          "-  canaryPct: 10,",
          "+  canaryPct: 25,",
          " };",
          "```",
        ].join("\n"),
      },
    ];
    const conversationIds: Record<string, string> = {};
    const expectedTexts: Record<string, string> = {};
    for (const item of showcases) {
      const { conversation } = await wire.call<{
        conversation: { id: string };
      }>("conversations", "create", {
        projectId: project.id,
        agentIds: [ada.id, lin.id],
        stewardId: null,
        name: item.name,
      });
      conversationIds[item.id] = conversation.id;
      expectedTexts[conversation.id] = item.readyText;
    }
    summary.conversationIds = conversationIds;
    summary.expectedTexts = expectedTexts;
    summary.conversationId = conversationIds["md-report"];
    const dbPath = join(shotHome, ".eta", "eta.sqlite");
    const db = new Database(dbPath);
    try {
      db.exec("PRAGMA busy_timeout = 5000;");
      const baseNow = Date.now();
      const msgStmt = db.query(
        `INSERT INTO message
           (id, conversation_id, seq, kind, author, agent_id, text, thinking, status, revision,
            mentions, root_message_id, reply_to_id, data, created_at, updated_at)
         VALUES (?, ?, ?, 'message', ?, ?, ?, '', 'done', 1, '[]', ?, ?, '{}', ?, ?)`,
      );
      const takeSeqStmt = db.query<{ last_seq: number }, [number, string]>(
        "UPDATE conversation SET last_seq = last_seq + 1, updated_at = ? WHERE id = ? RETURNING last_seq",
      );
      const insertAll = db.transaction(() => {
        for (let idx = 0; idx < showcases.length; idx++) {
          const item = showcases[idx]!;
          const realId = conversationIds[item.id]!;
          const ts = baseNow + idx * 10;
          const userSeq = takeSeqStmt.get(ts, realId);
          if (!userSeq)
            throw new Error(`missing seeded conversation: ${realId}`);
          const userId = `msg-shot-user-${item.id}`;
          const replyId = `msg-shot-reply-${item.id}`;
          msgStmt.run(
            userId,
            realId,
            userSeq.last_seq,
            "user",
            null,
            item.prompt,
            null,
            null,
            ts,
            ts,
          );
          const replySeq = takeSeqStmt.get(ts + 1, realId);
          if (!replySeq)
            throw new Error(`missing seeded conversation: ${realId}`);
          msgStmt.run(
            replyId,
            realId,
            replySeq.last_seq,
            "agent",
            ada.id,
            item.reply,
            userId,
            userId,
            ts + 1,
            ts + 1,
          );
        }
      });
      insertAll();
    } finally {
      db.close();
    }
    return { summary };
  }

  if (preset === "reply-watches") {
    const { conversation } = await wire.call<{ conversation: { id: string } }>(
      "conversations",
      "create",
      {
        projectId: project.id,
        agentIds: [ada.id, lin.id],
        stewardId: null,
        name: "Reply Triggers",
      },
    );
    summary.conversationId = conversation.id;
    const db = new Database(join(shotHome, ".eta", "eta.sqlite"));
    try {
      db.exec("PRAGMA busy_timeout = 5000;");
      const baseNow = Date.now();
      const takeSeqStmt = db.query<{ last_seq: number }, [number, string]>(
        "UPDATE conversation SET last_seq = last_seq + 1, updated_at = ? WHERE id = ? RETURNING last_seq",
      );
      const msgStmt = db.query(
        `INSERT INTO message
           (id, conversation_id, seq, kind, author, agent_id, text, thinking, status, revision,
            mentions, root_message_id, reply_to_id, data, created_at, updated_at)
         VALUES (?, ?, ?, 'message', ?, ?, ?, '', 'done', 1, '[]', ?, ?, '{}', ?, ?)`,
      );
      const watchStmt = db.query(
        `INSERT INTO task_watch
           (id, owner_kind, owner_id, task_id, agent_id, turn_message_id, dedupe_key, notify_on_timeout,
            run_id, machine_id, mode, status, summary, handoff, spec_json, current_state,
            phase_label, vars_json, history_json, last_effects_json, last_result_json,
            last_error, consecutive_failures, consecutive_timeouts, next_check_at, expires_at,
            created_at, updated_at, finished_at)
         VALUES (?, 'conversation', ?, NULL, ?, 'msg-shot-reply-watches', NULL, 0, NULL, NULL, ?, 'active', ?, '', ?, ?, ?, '{}', '[]', '[]', NULL, ?, ?, 0, ?, ?, ?, ?, NULL)`,
      );
      const insertAll = db.transaction(() => {
        const userSeq = takeSeqStmt.get(baseNow - 10_000, conversation.id);
        if (!userSeq) {
          throw new Error(`missing seeded conversation: ${conversation.id}`);
        }
        msgStmt.run(
          "msg-shot-user-watches",
          conversation.id,
          userSeq.last_seq,
          "user",
          null,
          "Watch PR #1694 CI, staging health, steward reply, and reminder timer.",
          null,
          null,
          baseNow - 10_000,
          baseNow - 10_000,
        );
        const replySeq = takeSeqStmt.get(baseNow - 5_000, conversation.id);
        if (!replySeq) {
          throw new Error(`missing seeded conversation: ${conversation.id}`);
        }
        msgStmt.run(
          "msg-shot-reply-watches",
          conversation.id,
          replySeq.last_seq,
          "agent",
          ada.id,
          "Armed four background triggers on this reply — polling CI & health checks, waiting on a reply event, and holding a 4-minute reminder timer.",
          "msg-shot-user-watches",
          "msg-shot-user-watches",
          baseNow - 5_000,
          baseNow - 5_000,
        );

        const timerSpec = {
          mode: "timer",
          kind: "timer",
          wakeAt: baseNow + 252_000,
          delayMs: 252_000,
          handoff: "",
        };
        watchStmt.run(
          "w-shot-timer",
          conversation.id,
          ada.id,
          "timer",
          "Recheck canary metrics",
          JSON.stringify(timerSpec),
          "waiting",
          "wake at soon",
          null,
          0,
          baseNow + 252_000,
          baseNow + 252_000,
          baseNow - 1_000,
          baseNow - 1_000,
        );

        const ciSpec = {
          mode: "declarative",
          probe: {
            adapter: "github_pr",
            repo: "0xfe-project/eta",
            number: 1694,
          },
          initial: "ci",
          states: {
            ci: {
              label: "CI running",
              intervalMs: 60_000,
              on: [
                {
                  when: { eq: [{ path: "data.summary.pending" }, 0] },
                  to: "green",
                },
              ],
            },
            green: { label: "CI passed", wake: true },
          },
          handoff: "",
          timeoutMs: 7_200_000,
          onTimeout: "wake",
          maxProbeFailures: 3,
        };
        watchStmt.run(
          "w-shot-ci",
          conversation.id,
          ada.id,
          "declarative",
          "PR #1694 3-platform CI",
          JSON.stringify(ciSpec),
          "ci",
          "CI running",
          null,
          0,
          baseNow + 42_000,
          baseNow + 6_480_000,
          baseNow - 2_000,
          baseNow - 2_000,
        );

        const backoffSpec = {
          mode: "declarative",
          probe: {
            adapter: "http",
            url: "https://staging.example.test/health",
          },
          initial: "down",
          states: {
            down: {
              label: "Health probe",
              intervalMs: 30_000,
              on: [
                {
                  when: { eq: [{ path: "data.status" }, 200] },
                  to: "up",
                },
              ],
            },
            up: { label: "Healthy", wake: true },
          },
          handoff: "",
          timeoutMs: 3_600_000,
          onTimeout: "wake",
          maxProbeFailures: 5,
        };
        watchStmt.run(
          "w-shot-backoff",
          conversation.id,
          ada.id,
          "declarative",
          "Staging health endpoint",
          JSON.stringify(backoffSpec),
          "down",
          "Health probe",
          "HTTP 502 Bad Gateway from staging.example.test",
          2,
          baseNow + 120_000,
          baseNow + 3_600_000,
          baseNow - 3_000,
          baseNow - 3_000,
        );

        const eventSpec = {
          mode: "event",
          condition: {
            kind: "reply",
            from: null,
            since: null,
            group: { conversationId: conversation.id, afterSeq: 1 },
          },
          handoff: "",
          timeoutMs: 7_200_000,
          onTimeout: "wake",
        };
        watchStmt.run(
          "w-shot-event",
          conversation.id,
          ada.id,
          "event",
          "Steward sign-off reply",
          JSON.stringify(eventSpec),
          "waiting",
          "Waiting for reply",
          null,
          0,
          baseNow + 7_200_000,
          baseNow + 7_200_000,
          baseNow - 4_000,
          baseNow - 4_000,
        );
      });
      insertAll();
    } finally {
      db.close();
    }
    return { summary };
  }

  const { conversation } = await wire.call<{ conversation: { id: string } }>(
    "conversations",
    "create",
    {
      projectId: project.id,
      agentIds: [ada.id, lin.id],
      stewardId: null,
      name: "Design Review",
    },
  );
  summary.conversationId = conversation.id;

  if (preset === "typography") {
    const dbPath = join(shotHome, ".eta", "eta.sqlite");
    const db = new Database(dbPath);
    try {
      db.exec("PRAGMA busy_timeout = 5000;");
      const ts = Date.now();
      const msgStmt = db.query(
        `INSERT INTO message
           (id, conversation_id, seq, kind, author, agent_id, text, thinking, status, revision,
            mentions, root_message_id, reply_to_id, data, created_at, updated_at)
         VALUES (?, ?, ?, 'message', ?, ?, ?, '', 'done', 1, '[]', ?, ?, '{}', ?, ?)`,
      );
      const takeSeqStmt = db.query<{ last_seq: number }, [number, string]>(
        "UPDATE conversation SET last_seq = last_seq + 1, updated_at = ? WHERE id = ? RETURNING last_seq",
      );
      const prompt =
        "Share the release audit summary for v0.6.0-rc.21 so we can verify Markdown rhythm and spacing.";
      const reply = [
        "# Release v0.6.0-rc.21 Audit Summary",
        "",
        "All three desktop platforms built cleanly after the macOS runner queue cleared. Below is the high-density breakdown of what shipped and what still needs a quick sign-off before the next cut.",
        "",
        "Zero SQLite migrations were added in this cycle, so downgrading or upgrading across `rc.19` -> `rc.21` remains lossless on every host.",
        "",
        "## What changed in Client & Host",
        "",
        "- **Dynamic ACP probing**: local `models.dev` cache eliminates the 30-model startup loop; only selected uncached models probe lazily.",
        "- **Automation live steps**: readable tool summaries and streaming assistant previews replace repeated `$ esmrun` lines.",
        "- **Storefront Market cards**: 3-column desktop / 2-column tablet grid without inner dividers or synthetic brand washes.",
        "",
        "> Note: Minimalist (Legacy UI) stays untouched so its sharp 0px architectural density and 400/600 weight pair remain consistent.",
        "",
        "### Next step before tagging",
        "",
        "Verify the four `#1783` UX PRs in order (`#1795` -> `#1800` -> `#1799` -> `#1801`) and cut `rc.22` once green.",
      ].join("\n");
      db.transaction(() => {
        const userSeq = takeSeqStmt.get(ts, conversation.id);
        if (!userSeq) {
          throw new Error(`missing seeded conversation: ${conversation.id}`);
        }
        msgStmt.run(
          "msg-shot-typo-user",
          conversation.id,
          userSeq.last_seq,
          "user",
          null,
          prompt,
          null,
          null,
          ts,
          ts,
        );
        const replySeq = takeSeqStmt.get(ts + 1, conversation.id);
        if (!replySeq) {
          throw new Error(`missing seeded conversation: ${conversation.id}`);
        }
        msgStmt.run(
          "msg-shot-typo-reply",
          conversation.id,
          replySeq.last_seq,
          "agent",
          ada.id,
          reply,
          "msg-shot-typo-user",
          "msg-shot-typo-user",
          ts + 1,
          ts + 1,
        );
      })();
    } finally {
      db.close();
    }
    return { summary };
  }

  if (preset === "long-reply") {
    const dbPath = join(shotHome, ".eta", "eta.sqlite");
    const db = new Database(dbPath);
    try {
      db.exec("PRAGMA busy_timeout = 5000;");
      const ts = Date.now();
      const msgStmt = db.query(
        `INSERT INTO message
           (id, conversation_id, seq, kind, author, agent_id, text, thinking, status, revision,
            mentions, root_message_id, reply_to_id, data, created_at, updated_at)
         VALUES (?, ?, ?, 'message', ?, ?, ?, '', 'done', 1, '[]', ?, ?, ?, ?, ?)`,
      );
      const takeSeqStmt = db.query<{ last_seq: number }, [number, string]>(
        "UPDATE conversation SET last_seq = last_seq + 1, updated_at = ? WHERE id = ? RETURNING last_seq",
      );
      const shortPrompt = "Confirm short replies stay unchanged.";
      const shortReply =
        "Short replies render in full with zero expand or collapse chrome.";
      const longPrompt =
        "Share the full migration verification report and checklist.";
      const longReply = [
        "# Release Verification Report",
        "",
        "This completed Agent reply exceeds the default visual-line threshold so reviewers can inspect both collapsed and expanded states across Colorful and Minimalist skins.",
        "",
        "## Summary of Changes",
        "",
        "- Added a deterministic visual-line threshold in `apps/client/src/shared/reply-collapse.ts`.",
        "- Added an option in Settings → Appearance to collapse long replies when the agent finishes.",
        "- Placed the **Expand / Collapse** (`展开全文` / `收起回复`) control directly below the prose body.",
        "- Kept streaming replies, process windows, task cards, attachments, and widgets uncollapsed.",
        "- Added EN and ZH strings using characters already covered by the bundled font subsets.",
        "",
        "## Verification Checklist",
        "",
        "1. Short replies stay DOM-identical with zero toggle chrome.",
        "2. Long replies start expanded unless auto-collapse is enabled on desktop (`1280x800`) and phone (`390x844`).",
        "3. Expanding reveals every section, list item, and code block cleanly.",
        "4. Collapsing restores the height cap and keeps the reply top in view when scrolled down.",
        "5. Light and dark themes use pure canvas-alpha gradients with no muddy gray band.",
        "6. Keyboard focus rings and `aria-expanded` attributes update consistently.",
        "",
        "```ts",
        "export function checkReplyCollapse(lines: number, phone: boolean): boolean {",
        "  return lines >= (phone ? 16 : 18);",
        "}",
        "```",
        "",
        "### Follow-up Notes",
        "",
        "No database migrations or wire contract changes were required. The default is saved on this device. Manual changes apply to individual replies in this session.",
        "",
        "All checks are ready for final visual review.",
      ].join("\n");
      const longData = JSON.stringify({
        activity: [
          {
            id: "tool-shot-1",
            name: "read_file",
            input: { path: "apps/client/src/shared/reply-collapse.ts" },
            output: "export function isCollapsibleAgentReply(...)",
            status: "completed",
          },
          {
            id: "tool-shot-2",
            name: "run_command",
            input: {
              command:
                "bun run --cwd apps/client test test/reply-collapse.test.tsx",
            },
            output: "All tests passed.",
            status: "completed",
          },
        ],
        process: [
          {
            type: "thinking",
            text: "Reviewing desktop and phone collapse thresholds.",
          },
          { type: "tool", id: "tool-shot-1" },
          { type: "tool", id: "tool-shot-2" },
          { type: "text", text: longReply },
        ],
      });
      db.transaction(() => {
        const s1 = takeSeqStmt.get(ts, conversation.id);
        if (!s1)
          throw new Error(`missing seeded conversation: ${conversation.id}`);
        msgStmt.run(
          "msg-shot-lr-u1",
          conversation.id,
          s1.last_seq,
          "user",
          null,
          shortPrompt,
          null,
          null,
          "{}",
          ts,
          ts,
        );
        const s2 = takeSeqStmt.get(ts + 1, conversation.id);
        if (!s2)
          throw new Error(`missing seeded conversation: ${conversation.id}`);
        msgStmt.run(
          "msg-shot-lr-a1",
          conversation.id,
          s2.last_seq,
          "agent",
          ada.id,
          shortReply,
          "msg-shot-lr-u1",
          "msg-shot-lr-u1",
          "{}",
          ts + 1,
          ts + 1,
        );
        const s3 = takeSeqStmt.get(ts + 2, conversation.id);
        if (!s3)
          throw new Error(`missing seeded conversation: ${conversation.id}`);
        msgStmt.run(
          "msg-shot-lr-u2",
          conversation.id,
          s3.last_seq,
          "user",
          null,
          longPrompt,
          null,
          null,
          "{}",
          ts + 2,
          ts + 2,
        );
        const s4 = takeSeqStmt.get(ts + 3, conversation.id);
        if (!s4)
          throw new Error(`missing seeded conversation: ${conversation.id}`);
        msgStmt.run(
          "msg-shot-lr-a2",
          conversation.id,
          s4.last_seq,
          "agent",
          ada.id,
          longReply,
          "msg-shot-lr-u2",
          "msg-shot-lr-u2",
          longData,
          ts + 3,
          ts + 3,
        );
      })();
    } finally {
      db.close();
    }
    return { summary };
  }

  const sampleMessages = [
    "Review the Pure Graphite surface contrast and compact spacing across desktop and phone viewports.",
    [
      "Checklist for this capture:",
      "- Desktop (`1280x800`) and Phone (`390x844`) layouts",
      "- Light and dark `prefers-color-scheme` themes",
      "- No onboarding modal blocking the main workspace",
    ].join("\n"),
    "All visual tokens verified against `apps/client/src/shared/theme.ts`.",
  ];
  for (const text of sampleMessages) {
    await wire.call("conversations", "send", {
      conversationId: conversation.id,
      text,
      mentions: [],
      mode: "queue",
    });
  }

  if (preset === "rich" || preset === "inbox") {
    const { tasks } = await wire.call<{ tasks: Array<{ id: string }> }>(
      "tasks",
      "create",
      {
        conversationId: conversation.id,
        status: "backlog",
        workspace: "local",
        tasks: [
          {
            title: "Audit responsive member grid breakpoints",
            description:
              "Confirm equal-width cards on desktop and compact rows on mobile.",
            assignee: ada.id,
          },
          {
            title: "Smoke-test capture-ui.ts CLI presets",
            description:
              "Verify WS seeding, theme switching, and HTML gallery output.",
            assignee: lin.id,
          },
          {
            title: "Verify Pure Graphite contrast tokens",
            description:
              "Check AA contrast ratios in light and dark appearance modes.",
            assignee: ada.id,
          },
        ],
      },
    );
    summary.taskIds = tasks.map((t) => t.id);
    if (summary.taskIds[2]) {
      await wire.call("tasks", "update", {
        taskId: summary.taskIds[2],
        status: "done",
      });
    }
    if (summary.taskIds[1]) {
      const target = summary.taskIds[1];
      await wire.call("tasks", "update", {
        taskId: target,
        title: "Smoke-test capture-ui CLI presets",
      });
      await wire.call("tasks", "update", {
        taskId: target,
        description:
          "Verify WS seeding, theme switching, vertical stepper timeline, and HTML gallery output.",
      });
      if (summary.taskIds[2]) {
        await wire.call("tasks", "addDependency", {
          taskId: target,
          dependsOn: summary.taskIds[2],
        });
      }
      await wire.call("tasks", "comment", {
        taskId: target,
        body: "Confirmed the right-sidebar panel matches the Tasks page stepper.",
        clientId: crypto.randomUUID(),
        wake: false,
      });
      await wire.call("tasks", "update", {
        taskId: target,
        title: "Smoke-test capture-ui.ts CLI presets",
      });
      await wire.call("tasks", "update", {
        taskId: target,
        status: "in_review",
      });
      if (summary.taskIds[0]) {
        await wire.call("tasks", "addDependency", {
          taskId: target,
          dependsOn: summary.taskIds[0],
        });
      }
    }
    if (preset === "rich" && summary.taskIds[0]) {
      const watchTaskId = summary.taskIds[0];
      const dbPath = join(shotHome, ".eta", "eta.sqlite");
      const now = Date.now();
      const db = new Database(dbPath);
      try {
        db.query(
          `INSERT INTO task_run (id, task_id, status, created_at, started_at, finished_at)
           VALUES (?, ?, 'completed', ?, ?, ?)`,
        ).run(
          "run-seed-watch",
          watchTaskId,
          now - 240_000,
          now - 240_000,
          now - 180_000,
        );
        db.query("UPDATE task SET status = 'in_progress' WHERE id = ?").run(
          watchTaskId,
        );
        const watchSpec = {
          mode: "declarative",
          probe: {
            adapter: "github_pr",
            repo: "0xfe-project/eta",
            number: 1694,
          },
          initial: "ci",
          states: {
            ci: {
              label: "CI running",
              intervalMs: 60_000,
              on: [
                {
                  when: { eq: [{ path: "data.summary.pending" }, 0] },
                  to: "green",
                },
              ],
            },
            green: { label: "CI passed", wake: true },
          },
          handoff: "Leave PR open for review once 3-platform CI turns green.",
          timeoutMs: 7_200_000,
          onTimeout: "wake",
          maxProbeFailures: 3,
        };
        const lastResult = {
          adapter: "github_pr",
          via: "api",
          ok: true,
          truncated: false,
          elapsedMs: 142,
          data: {
            repo: "0xfe-project/eta",
            number: 1694,
            title: "Simplify external wait card",
            state: "open",
            draft: false,
            mergeable: true,
            mergeableState: "clean",
            headSha: "abc1234",
            url: "https://github.com/0xfe-project/eta/pull/1694",
            summary: {
              total: 4,
              pass: 3,
              fail: 0,
              pending: 1,
              skipping: 0,
              cancel: 0,
            },
            checks: [],
          },
        };
        const history = [
          { from: "queued", to: "ci", label: "CI started", at: now - 120_000 },
        ];
        const lastEffects = [
          {
            name: "probe.github_pr",
            status: "ok",
            ms: 142,
            detail: "open https://github.com/0xfe-project/eta/pull/1694",
          },
        ];
        db.query(
          `INSERT INTO task_watch
             (id, owner_kind, owner_id, task_id, agent_id, dedupe_key, notify_on_timeout,
              run_id, machine_id, mode, status, summary, handoff, spec_json, current_state,
              phase_label, vars_json, history_json, last_effects_json, last_result_json,
              last_error, consecutive_failures, consecutive_timeouts, next_check_at, expires_at,
              created_at, updated_at, finished_at)
           VALUES (?, 'task', ?, ?, NULL, NULL, 1, 'run-seed-watch', NULL, 'declarative', 'active', ?, ?, ?, 'ci', 'CI running', '{}', ?, ?, ?, NULL, 0, 0, ?, ?, ?, ?, NULL)`,
        ).run(
          "watch-seed-1694",
          watchTaskId,
          watchTaskId,
          "CI of PR #1694 — waiting for macOS, Linux, and Windows checks",
          "Leave PR open for review once 3-platform CI turns green.",
          JSON.stringify(watchSpec),
          JSON.stringify(history),
          JSON.stringify(lastEffects),
          JSON.stringify(lastResult),
          now + 3_600_000,
          now + 7_200_000,
          now - 180_000,
          now - 30_000,
        );
      } finally {
        db.close();
      }
      await wire.call("tasks", "update", {
        taskId: watchTaskId,
        description:
          "Confirm equal-width cards on desktop and compact rows on mobile while parked on PR #1694 CI.",
      });
    }

    const { routine } = await wire.call<{ routine: { id: string } }>(
      "routines",
      "create",
      {
        name: "Daily UI Triage",
        brief: "Summarize visual diffs and pending client checks.",
        schedule: { kind: "daily", time: "09:00" },
        timezone: "UTC",
        enabled: true,
      },
    );
    summary.routineId = routine.id;

    if (preset === "inbox") {
      if (summary.taskIds[0]) {
        await wire.call("tasks", "update", {
          taskId: summary.taskIds[0],
          status: "blocked",
        });
      }
      const now = Date.now();
      const db = new Database(join(shotHome, ".eta", "eta.sqlite"));
      try {
        db.prepare(
          `INSERT OR REPLACE INTO interaction (
            id, session_id, question_id, agent_id, conversation_id, reply_id,
            task_id, prompt, context, options, multi, status, answer,
            revision, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          "shot-sess:q-1",
          "shot-sess",
          "q-1",
          ada.id,
          conversation.id,
          null,
          null,
          "Split PR #1329 into a minimal PR?",
          "The diff mixes protocol wire types with Colorful UI token updates.",
          JSON.stringify([
            "Ask author to split into two focused PRs",
            "Review as-is in a single pass",
            "Defer non-critical cleanup to follow-up",
          ]),
          0,
          "pending",
          null,
          1,
          now,
          now,
        );
        if (summary.taskIds[1]) {
          db.prepare(
            `INSERT OR REPLACE INTO task_activity (
              id, task_id, run_id, kind, actor, actor_agent, body, data, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            "act-shot-summary",
            summary.taskIds[1],
            null,
            "comment",
            "agent",
            lin.id,
            "Verified WS seeding, theme switching, and HTML gallery output across desktop and phone viewports.\n\nDelivered in https://github.com/0xfe-project/eta/pull/1398.",
            "{}",
            now - 1000,
          );
        }
      } finally {
        db.close();
      }
    }
  }

  const close =
    preset === "plugins"
      ? await seedPluginsShowcase(wire, shotHome)
      : undefined;
  return { summary, close };
}

function resolveTargetUrl(
  port: number,
  route: string,
  conversationId?: string,
  conversationIds?: Record<string, string>,
): string {
  const base = `http://127.0.0.1:${port}`;
  const url = new URL(route, base);
  const requested = url.searchParams.get("conversation");
  if (requested && conversationIds?.[requested]) {
    url.searchParams.set("conversation", conversationIds[requested]!);
  } else if (conversationId && url.pathname === "/" && !requested) {
    url.searchParams.set("conversation", conversationId);
  }
  return url.href;
}

function storageInitEntries(
  ui: UiMode,
  theme: ThemeMode,
): Record<string, string> {
  return buildEtaStorageInitEntries({ ui, theme });
}

async function inspectVisibleInputs(
  page: PlaywrightPage,
): Promise<InputStyleSnapshot[]> {
  return page.evaluate(
    `(() => {
      const results = [];
      for (const el of document.querySelectorAll("input, textarea")) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const style = getComputedStyle(el);
        const phStyle = getComputedStyle(el, "::placeholder");
        results.push({
          ariaLabel: el.getAttribute("aria-label") || "",
          placeholder: el.getAttribute("placeholder") || "",
          value: el.value || "",
          hasPhClass: el.classList.contains("nsh-ph"),
          color: style.color,
          placeholderColor: phStyle.color,
          caretColor: style.caretColor,
        });
      }
      return results;
    })()`,
  );
}

async function dismissOnboardingIfOpen(page: PlaywrightPage): Promise<void> {
  const skipLabels = ["Skip for now", "Skip", "Get started", "Close"];
  for (const label of skipLabels) {
    try {
      const btn = page.locator(`button:has-text("${label}")`).first();
      if (await btn.isVisible({ timeout: 250 })) {
        await btn.click({ timeout: 1_000 });
        await page.waitForTimeout(250);
        return;
      }
    } catch {
      // No matching onboarding control visible.
    }
  }
}

async function waitForAppReady(
  page: PlaywrightPage,
  timeoutMs: number,
  waitMs: number,
  expectedText?: string,
): Promise<void> {
  await page.waitForFunction(
    `(() => {
      const app = document.getElementById("app");
      if (!app || app.classList.contains("nsh-hidden")) return false;
      const status = document.getElementById("status");
      if (status && !status.hidden) return false;
      const text = (document.body?.innerText ?? "").trim();
      if (text.length < 20) return false;
      if (/^(Loading|Connecting to host)\\.{0,3}$/i.test(text)) return false;
      if (text.includes("Loading artifacts")) return false;
      return true;
    })()`,
    undefined,
    { timeout: timeoutMs },
  );
  if (expectedText) {
    try {
      await page.waitForFunction(
        `(document.body?.innerText ?? "").includes(${JSON.stringify(expectedText)})`,
        undefined,
        { timeout: Math.min(timeoutMs, 6_000) },
      );
    } catch {
      // Proceed cleanly even if the route layout omits the seeded text.
    }
  }
  await page.evaluate(
    "document.fonts ? document.fonts.ready.then(() => true) : true",
  );
  await page.evaluate(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  if (waitMs > 0) await page.waitForTimeout(waitMs);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderHtmlGallery(options: {
  title: string;
  shots: CapturedShot[];
  seed: SeedPreset;
  elapsedMs: number;
}): string {
  const routes = [...new Set(options.shots.map((shot) => shot.route))];
  const cards = options.shots
    .map(
      (shot) => `
      <figure class="card" data-route="${escapeHtml(shot.route)}" data-theme="${shot.theme}">
        <button class="shot-btn" type="button" data-src="./${escapeHtml(shot.file)}" data-caption="${escapeHtml(shot.name)} (${shot.width}x${shot.height} ${shot.theme}, ${shot.ui})">
          <img src="./${escapeHtml(shot.file)}" alt="${escapeHtml(shot.name)}" loading="lazy" />
        </button>
        <figcaption>
          <div class="cap-top">
            <strong>${escapeHtml(shot.name)}</strong>
            <span class="badge">${shot.theme}</span>
          </div>
          <div class="cap-meta">
            <span>${escapeHtml(shot.route)}</span>
            <span>${shot.width}x${shot.height}@${shot.scale}x</span>
            <span>${shot.ui}</span>
            <span>${Math.round(shot.bytes / 1024)} KB</span>
          </div>
        </figcaption>
      </figure>`,
    )
    .join("\n");

  const routeButtons = [
    `<button type="button" class="pill active" data-filter-route="all">All routes (${options.shots.length})</button>`,
    ...routes.map(
      (route) =>
        `<button type="button" class="pill" data-filter-route="${escapeHtml(route)}">${escapeHtml(route)}</button>`,
    ),
  ].join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(options.title)}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f7f9;
      --surface: #ffffff;
      --border: #dfe3ea;
      --fg: #14171c;
      --muted: #5d6675;
      --accent: #2563eb;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #111317;
        --surface: #191c22;
        --border: #2a2f3a;
        --fg: #f0f3f7;
        --muted: #98a2b3;
        --accent: #60a5fa;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.45;
      padding: 24px;
    }
    header {
      max-width: 1440px;
      margin: 0 auto 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    h1 { margin: 0; font-size: 20px; font-weight: 650; }
    .meta { color: var(--muted); font-size: 13px; }
    .filters {
      max-width: 1440px;
      margin: 0 auto 20px;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .pill {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--fg);
      border-radius: 999px;
      padding: 5px 12px;
      font-size: 12px;
      cursor: pointer;
    }
    .pill.active {
      border-color: var(--accent);
      color: var(--accent);
      font-weight: 600;
    }
    .grid {
      max-width: 1440px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
      gap: 16px;
    }
    .card {
      margin: 0;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .card.hidden { display: none; }
    .shot-btn {
      border: 0;
      padding: 0;
      margin: 0;
      background: transparent;
      cursor: zoom-in;
      display: block;
      width: 100%;
    }
    .shot-btn img {
      display: block;
      width: 100%;
      height: auto;
      max-height: 460px;
      object-fit: contain;
      background: #0d0f12;
    }
    figcaption {
      padding: 10px 14px;
      border-top: 1px solid var(--border);
    }
    .cap-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 4px;
    }
    .badge {
      font-size: 11px;
      padding: 1px 8px;
      border-radius: 999px;
      border: 1px solid var(--border);
      color: var(--muted);
    }
    .cap-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      font-size: 12px;
      color: var(--muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    dialog {
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 0;
      background: var(--surface);
      color: var(--fg);
      max-width: 94vw;
      max-height: 92vh;
    }
    dialog::backdrop { background: rgba(0, 0, 0, 0.72); }
    .dlg-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 14px;
      border-bottom: 1px solid var(--border);
      font-size: 13px;
    }
    .dlg-img {
      display: block;
      max-width: 92vw;
      max-height: 82vh;
      object-fit: contain;
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>${escapeHtml(options.title)}</h1>
      <div class="meta">${options.shots.length} capture(s) · seed=${options.seed} · ${Math.round(options.elapsedMs / 100) / 10}s</div>
    </div>
  </header>
  <div class="filters">
    ${routeButtons}
    <button type="button" class="pill active" data-filter-theme="all">All themes</button>
    <button type="button" class="pill" data-filter-theme="light">light</button>
    <button type="button" class="pill" data-filter-theme="dark">dark</button>
  </div>
  <main class="grid">
    ${cards}
  </main>
  <dialog id="lightbox">
    <div class="dlg-bar">
      <span id="dlg-caption"></span>
      <button type="button" class="pill" id="dlg-close">Close</button>
    </div>
    <img class="dlg-img" id="dlg-img" src="" alt="" />
  </dialog>
  <script>
    (() => {
      let activeRoute = "all";
      let activeTheme = "all";
      const cards = [...document.querySelectorAll(".card")];
      function applyFilters() {
        for (const card of cards) {
          const okRoute = activeRoute === "all" || card.dataset.route === activeRoute;
          const okTheme = activeTheme === "all" || card.dataset.theme === activeTheme;
          card.classList.toggle("hidden", !(okRoute && okTheme));
        }
      }
      for (const btn of document.querySelectorAll("[data-filter-route]")) {
        btn.addEventListener("click", () => {
          activeRoute = btn.dataset.filterRoute || "all";
          for (const b of document.querySelectorAll("[data-filter-route]")) b.classList.toggle("active", b === btn);
          applyFilters();
        });
      }
      for (const btn of document.querySelectorAll("[data-filter-theme]")) {
        btn.addEventListener("click", () => {
          activeTheme = btn.dataset.filterTheme || "all";
          for (const b of document.querySelectorAll("[data-filter-theme]")) b.classList.toggle("active", b === btn);
          applyFilters();
        });
      }
      const dialog = document.getElementById("lightbox");
      const dlgImg = document.getElementById("dlg-img");
      const dlgCaption = document.getElementById("dlg-caption");
      document.getElementById("dlg-close").addEventListener("click", () => dialog.close());
      dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
      for (const btn of document.querySelectorAll(".shot-btn")) {
        btn.addEventListener("click", () => {
          dlgImg.src = btn.dataset.src || "";
          dlgCaption.textContent = btn.dataset.caption || "";
          dialog.showModal();
        });
      }
    })();
  </script>
</body>
</html>
`;
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const config = parseCli(process.argv.slice(2));
  mkdirSync(config.outDir, { recursive: true });

  const shotHome = mkdtempSync(join(tmpdir(), "eta-capture-home-"));
  if (config.sshConfig !== undefined) {
    if (!existsSync(config.sshConfig))
      failCli(`--ssh-config does not exist: ${config.sshConfig}`);
    mkdirSync(join(shotHome, ".ssh"), { recursive: true });
    copyFileSync(config.sshConfig, join(shotHome, ".ssh", "config"));
  }
  const preservedNshHome =
    process.env.NSH_HOME?.trim() || join(homedir(), ".nsh");

  let child: ChildProcess | undefined;
  let wire: WireRpcClient | undefined;
  let browser: PlaywrightBrowser | undefined;
  let closeSeed: (() => void) | undefined;

  const cleanupAll = async (): Promise<void> => {
    await browser?.close().catch(() => {});
    browser = undefined;
    wire?.close();
    wire = undefined;
    closeSeed?.();
    closeSeed = undefined;
    await stopChildProcess(child);
    child = undefined;
    if (!config.keepHome) {
      // Windows briefly holds locks on SQLite/journal files after the host exits.
      for (let attempt = 0; ; attempt += 1) {
        try {
          rmSync(shotHome, { recursive: true, force: true });
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (
            process.platform !== "win32" ||
            !["EBUSY", "EPERM", "ENOTEMPTY"].includes(code ?? "") ||
            attempt >= 20
          ) {
            if (attempt === 0) throw error;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    }
  };

  const onSignal = (signal: string) => {
    void cleanupAll().finally(() => {
      process.stderr.write(`\n[capture-ui] aborted by ${signal}\n`);
      process.exit(130);
    });
  };
  process.once("SIGINT", () => onSignal("SIGINT"));
  process.once("SIGTERM", () => onSignal("SIGTERM"));

  try {
    if (config.buildMode !== "none") {
      await ensureClientWebBundle({
        repoRoot: REPO_ROOT,
        webDir: config.webDir,
        mode: config.buildMode,
        log: logInfo,
      });
    }
    const chromium = await loadChromium();
    const host = await startIsolatedHost({
      shotHome,
      nshHome: preservedNshHome,
      port: config.port,
      webDir: config.webDir,
      timeoutMs: config.timeoutMs,
    });
    child = host.child;

    wire = await connectWireRpc(host.port, config.timeoutMs);
    const seedResult = await seedHostData(wire, shotHome, config.seed);
    const seeded = seedResult.summary;
    closeSeed = seedResult.close;

    browser = await launchChromium(chromium);

    const captured: CapturedShot[] = [];
    for (const [idx, shot] of config.shots.entries()) {
      const contextOptions = {
        viewport: {
          width: shot.viewport.width,
          height: shot.viewport.height,
        },
        deviceScaleFactor: config.scale,
        colorScheme: shot.theme,
        reducedMotion: "reduce" as const,
        locale: config.locale,
        ...(shot.touch ? { hasTouch: true } : {}),
      };
      const context = await browser
        .newContext({ ...contextOptions, permissions: ["local-fonts"] })
        .catch(() => browser!.newContext(contextOptions));
      try {
        const initEntries = { ...storageInitEntries(shot.ui, shot.theme) };
        for (const entry of config.storageEntries) {
          if (entry.shot && entry.shot !== shot.name) continue;
          const fullKey = entry.selector.startsWith("nsh:")
            ? entry.selector
            : `nsh:dev.eta.client:${entry.selector}`;
          initEntries[fullKey] = entry.value;
        }
        await context.addInitScript((entries: Record<string, string>) => {
          for (const [k, v] of Object.entries(entries)) {
            try {
              window.localStorage.setItem(k, v);
            } catch {
              // Ignore restricted storage contexts.
            }
          }
        }, initEntries);

        const page = await context.newPage();
        const targetUrl = resolveTargetUrl(
          host.port,
          shot.route,
          seeded.conversationId,
          seeded.conversationIds,
        );
        await page.goto(targetUrl, {
          waitUntil: "domcontentloaded",
          timeout: config.timeoutMs,
        });
        const resolvedConv = new URL(targetUrl).searchParams.get(
          "conversation",
        );
        const expectedText =
          config.seed !== "none" &&
          (shot.route === "/" || shot.route.startsWith("/?")) &&
          shot.viewport.width >= 600
            ? config.seed === "markdown-blocks"
              ? (resolvedConv && seeded.expectedTexts?.[resolvedConv]) ||
                "Latency by Region"
              : config.seed === "reply-watches"
                ? "Armed four background triggers"
                : config.seed === "typography"
                  ? "Release v0.6.0-rc.21 Audit Summary"
                  : config.seed === "long-reply"
                    ? "Release Verification Report"
                    : "Pure Graphite"
            : undefined;
        await waitForAppReady(
          page,
          config.timeoutMs,
          config.waitMs,
          expectedText,
        );
        if (config.seed === "none") {
          await dismissOnboardingIfOpen(page);
        }
        for (const action of config.clicks) {
          if (action.shot && action.shot !== shot.name) continue;
          await page
            .locator(action.selector)
            .first()
            .click({ timeout: config.timeoutMs });
          await page.waitForTimeout(350);
          if (config.seed === "long-reply") {
            await page.evaluate(
              `document.querySelector('[aria-label="Collapse"], [aria-label="收起回复"]')?.scrollIntoView({ block: "nearest" })`,
            );
            await page.waitForTimeout(200);
          }
        }
        if (config.clicks.some((a) => !a.shot || a.shot === shot.name)) {
          try {
            await page.waitForFunction(
              `!(document.body?.innerText ?? "").includes("Resolving commit")`,
              undefined,
              { timeout: 4_000 },
            );
          } catch {
            // Continue even if a non-preview state stays busy.
          }
          await page.waitForTimeout(250);
        }
        for (const action of config.fills) {
          if (action.shot && action.shot !== shot.name) continue;
          const loc = page.locator(action.selector).first();
          await loc.focus({ timeout: config.timeoutMs });
          await loc.fill(action.value, { timeout: config.timeoutMs });
          await page.waitForTimeout(300);
        }
        for (const action of config.types) {
          if (action.shot && action.shot !== shot.name) continue;
          const loc = page.locator(action.selector).first();
          await loc.focus({ timeout: config.timeoutMs });
          await page.keyboard.type(action.value, { delay: 20 });
          await page.waitForTimeout(600);
        }
        const inputs = await inspectVisibleInputs(page);

        const fileName = `${String(idx + 1).padStart(2, "0")}-${sanitizeSlug(shot.name)}.png`;
        const outPath = join(config.outDir, fileName);
        const buffer = await page.screenshot({
          path: outPath,
          fullPage: config.fullPage,
        });

        const entry: CapturedShot = {
          index: idx + 1,
          file: fileName,
          name: shot.name,
          route: shot.route,
          url: targetUrl,
          width: shot.viewport.width,
          height: shot.viewport.height,
          scale: config.scale,
          theme: shot.theme,
          ui: shot.ui,
          bytes: buffer.byteLength,
          inputs,
        };
        captured.push(entry);
        logInfo(
          `[capture-ui] ${entry.file} (${entry.width}x${entry.height}@${entry.scale}x ${entry.theme} ${entry.ui}, ${Math.round(entry.bytes / 1024)} KB)`,
        );
      } finally {
        await context.close();
      }
    }

    const elapsedMs = Date.now() - startedAt;
    const manifest = {
      title: config.title,
      webDir: config.webDir,
      outDir: config.outDir,
      seed: config.seed,
      seeded,
      elapsedMs,
      shots: captured,
    };
    writeFileSync(
      join(config.outDir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );

    if (config.html) {
      const html = renderHtmlGallery({
        title: config.title,
        shots: captured,
        seed: config.seed,
        elapsedMs,
      });
      writeFileSync(join(config.outDir, "index.html"), html);
      logInfo(
        `[capture-ui] gallery written: ${join(config.outDir, "index.html")}`,
      );
    }

    logInfo(
      `[capture-ui] captured ${captured.length} shot(s) in ${(elapsedMs / 1000).toFixed(1)}s -> ${config.outDir}`,
    );

    if (config.attachPr !== undefined) {
      attachScreenshotsToPr({
        prNumber: config.attachPr,
        repo: config.prRepo,
        sectionTitle: config.prSectionTitle,
        dryRun: config.dryRun,
        outDir: config.outDir,
        shots: captured,
        log: logInfo,
      });
    }
  } finally {
    await cleanupAll();
  }
}

void main().catch((error) => {
  logError(`[capture-ui] error: ${errorMessage(error)}`);
  process.exit(1);
});
