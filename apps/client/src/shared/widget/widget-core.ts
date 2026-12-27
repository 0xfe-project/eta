import type { RunBlock } from "@eta/client-contracts";
import { uiText } from "../../i18n";
import { appFont } from "../theme";

const WIDGET_MAX_CODE = 60_000;
export const WIDGET_MAX_HEIGHT = 1_200;
export const WIDGET_MIN_HEIGHT = 160;
export const WIDGET_STREAM_INTERVAL = 120;
export const WIDGET_STARTUP_TIMEOUT = 8_000;
export const WIDGET_MAX_MESSAGE = 50_000;
export const WIDGET_MAX_DRAFT = 8_192;
export const WIDGET_APP_FONT = appFont;

export interface WidgetSpec {
  id: string;
  title: string;
  code: string;
  streaming: boolean;
}

const appFontData = new Map<string, Promise<string>>();

/**
 * Fetches and base64-encodes a shipped font face once across all widget cards
 * so sandboxed widget iframes render the product's exact typography via `data:`.
 */
export function appFontBytes(file: string): Promise<string> {
  let data = appFontData.get(file);
  if (!data) {
    data = fetch(file)
      .then((response) => {
        if (!response.ok) throw new Error(`font: HTTP ${response.status}`);
        return response.arrayBuffer();
      })
      .then((bytes) => Buffer.from(bytes).toString("base64"));
    data.catch(() => appFontData.delete(file));
    appFontData.set(file, data);
  }
  return data;
}

const WIDGET_TOOL_NAMES = new Set([
  "show_html",
  "show_widget",
  "mcp__eta__show_html",
  "mcp__eta__show_widget",
]);

/** Extracts a renderable `show_html` (or legacy `show_widget`) specification from a run block, if valid. */
export function widgetFrom(block: RunBlock): WidgetSpec | undefined {
  if (block.type !== "tool" || block.status === "failed") return;
  if (
    !WIDGET_TOOL_NAMES.has(block.name) &&
    !(block.name === "mcp_eta_show_html" && block.status === "completed")
  ) {
    // Antigravity reports the gateway name. Render only the completed
    // host result, never the gateway's (possibly truncated) arguments.
    if (block.name !== "call_mcp_tool" || block.status !== "completed") return;
    const input = block.input as {
      ServerName?: unknown;
      ToolName?: unknown;
    } | null;
    if (input?.ServerName !== "eta" || input.ToolName !== "show_html") return;
  }
  const source = (block.status === "completed" ? block.details : block.input) as
    | { widget_code?: unknown; title?: unknown }
    | undefined;
  const code = source?.widget_code;
  if (
    typeof code !== "string" ||
    code.length > WIDGET_MAX_CODE ||
    !code.trim()
  ) {
    return undefined;
  }
  return {
    id: block.id,
    title:
      typeof source?.title === "string" && source.title.trim()
        ? source.title
        : uiText("defaultWidgetTitle"),
    code,
    streaming: block.status === "running",
  };
}

/** Builds the CSS variable payload passed into the sandboxed widget iframe on theme updates. */
export function widgetThemeColors(
  theme: {
    ink: string;
    muted: string;
    canvas: string;
    selected: string;
    strong: string;
    border: string;
    blue: string;
    green: string;
    warning: string;
    red: string;
  },
  sans: string,
  mono: string,
): Record<string, string> {
  return {
    "--color-text-primary": theme.ink,
    "--color-text-secondary": theme.muted,
    "--color-background-primary": theme.canvas,
    "--color-background-secondary": theme.selected,
    "--color-border-primary": theme.strong,
    "--color-border-tertiary": theme.border,
    "--color-text-info": theme.blue,
    "--color-text-success": theme.green,
    "--color-text-warning": theme.warning,
    "--color-text-danger": theme.red,
    "--font-sans": sans,
    "--font-mono": mono,
  };
}
