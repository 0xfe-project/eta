import { platform, UrlScheme } from "nsh";

export type Page =
  | "chat"
  | "tasks"
  | "routines"
  | "plugins"
  | "market"
  | "usage"
  | "settings"
  | "captain"
  | "pending"
  | "more"
  | "onboard";

export interface Navigation {
  page: Page;
  onNavigate: (page: Page) => void;
}

const pages: Page[] = [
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
];

export function automationHref(
  routineId: string,
  runId?: string | null,
): string {
  const base = `/automations/${encodeURIComponent(routineId)}`;
  return runId ? `${base}?run=${encodeURIComponent(runId)}` : base;
}

export function workspaceLocation(): {
  page: Page;
  conversation: string;
  routineId?: string;
  runId?: string;
  settings?: "Update" | "Agents" | undefined;
} {
  const current = UrlScheme.url();
  if (!current || platform.os !== "web")
    return { page: "chat", conversation: "" };
  const url = new URL(current);
  const segments = url.pathname.split("/").filter(Boolean);
  const path = segments[0];
  const update = url.searchParams.get("settings") === "update";
  const isAutomationPath = path === "automations" || path === "routines";
  const page = update
    ? "settings"
    : isAutomationPath
      ? "routines"
      : (pages.find((candidate) => candidate === path) ?? "chat");
  const rawRoutineId = isAutomationPath ? segments[1] : undefined;
  let routineId: string | undefined;
  if (rawRoutineId) {
    try {
      routineId = decodeURIComponent(rawRoutineId);
    } catch {
      routineId = rawRoutineId;
    }
  }
  const runId = isAutomationPath
    ? url.searchParams.get("run") || undefined
    : undefined;
  return {
    page,
    settings: update ? "Update" : page === "settings" ? "Agents" : undefined,
    conversation: url.searchParams.get("conversation") ?? "",
    ...(routineId ? { routineId } : {}),
    ...(runId ? { runId } : {}),
  };
}

export function link(nextPage: Page, id?: string) {
  const current = UrlScheme.url();
  if (!current || platform.os !== "web") return;
  const url = new URL(current);
  url.pathname = nextPage === "chat" ? "/" : `/${nextPage}`;
  if (url.searchParams.get("settings") === "update")
    url.searchParams.delete("settings");
  url.searchParams.delete("run");
  if (id) url.searchParams.set("conversation", id);
  else url.searchParams.delete("conversation");
  if (url.href !== current) UrlScheme.setUrl(url.href, { history: "push" });
}

export function linkAutomation(routineId?: string, runId?: string | null) {
  const current = UrlScheme.url();
  if (!current || platform.os !== "web") return;
  const url = new URL(current);
  url.pathname = routineId ? automationHref(routineId) : "/automations";
  url.searchParams.delete("conversation");
  if (url.searchParams.get("settings") === "update")
    url.searchParams.delete("settings");
  if (routineId && runId) url.searchParams.set("run", runId);
  else url.searchParams.delete("run");
  if (url.href !== current) UrlScheme.setUrl(url.href, { history: "push" });
}
