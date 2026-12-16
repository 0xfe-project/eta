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

export function workspaceLocation(): {
  page: Page;
  conversation: string;
  settings?: "Update" | "Agents" | undefined;
} {
  const current = UrlScheme.url();
  if (!current || platform.os !== "web")
    return { page: "chat", conversation: "" };
  const url = new URL(current);
  const path = url.pathname.split("/").filter(Boolean)[0];
  const update = url.searchParams.get("settings") === "update";
  const page = update
    ? "settings"
    : (pages.find((candidate) => candidate === path) ?? "chat");
  return {
    page,
    settings: update ? "Update" : page === "settings" ? "Agents" : undefined,
    conversation: url.searchParams.get("conversation") ?? "",
  };
}

export function link(nextPage: Page, id?: string) {
  const current = UrlScheme.url();
  if (!current || platform.os !== "web") return;
  const url = new URL(current);
  url.pathname = nextPage === "chat" ? "/" : `/${nextPage}`;
  if (url.searchParams.get("settings") === "update")
    url.searchParams.delete("settings");
  if (id) url.searchParams.set("conversation", id);
  else url.searchParams.delete("conversation");
  if (url.href !== current) UrlScheme.setUrl(url.href, { history: "push" });
}
