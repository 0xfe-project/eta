export const WEB_PAGES = ["tasks", "automations", "usage", "settings"] as const;

export type WebPage = (typeof WEB_PAGES)[number];

export type WebPlace =
  | { page: WebPage }
  | { conversation: string }
  | { captain: true }
  | { home: true };

export function isWebPage(name: string): name is WebPage {
  return (WEB_PAGES as readonly string[]).includes(name);
}

export function webAddress(origin: string, place: WebPlace): string {
  const url = new URL("/", origin);
  if ("page" in place) url.pathname = `/${place.page}`;
  else if ("captain" in place) url.pathname = "/captain";
  else if ("conversation" in place)
    url.searchParams.set("conversation", place.conversation);
  return url.href;
}
