import type { ShellContext, SlashCommand } from "../../extensions/types";
import type { WebPlace } from "./address";
import type { PageProbe } from "./probe";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { captainInFront } from "../kit/captain";
import { connectionOrigin, isLoopbackHostname } from "../kit/connection";
import { watchUser } from "../kit/watch-user";
import { isWebPage, WEB_PAGES, webAddress } from "./address";
import { browserCommand, whyNoBrowser } from "./browser";
import { webMessages } from "./messages";
import { webView } from "./view";

export interface WebDeps {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  probe: (origin: string) => Promise<PageProbe>;
  launch: (argv: string[]) => Promise<boolean>;
  copy: (text: string) => void;
}

function placeOf(ctx: ShellContext, name: string): WebPlace | undefined {
  if (name !== "") return isWebPage(name) ? { page: name } : undefined;
  const tab = ctx.activeTab;
  if (tab?.kind !== CONVERSATION_VIEW) return { home: true };
  return captainInFront(ctx) === undefined
    ? { conversation: tab.id }
    : { captain: true };
}

export function webCommand(deps: WebDeps): SlashCommand {
  const show = (
    ctx: ShellContext,
    userMoved: () => boolean,
    paragraphs: readonly string[],
  ) => {
    if (userMoved())
      ctx.notify(
        ctx.messages(webMessages)("notShown", {
          text: paragraphs.join(" "),
        }),
      );
    else ctx.openLayer((handle) => webView(ctx, handle, paragraphs));
  };

  const run = async (ctx: ShellContext, argText: string) => {
    const t = ctx.messages(webMessages);
    const origin = connectionOrigin(ctx.connection);
    if (origin === undefined) {
      ctx.notify(t("notConnected"), "error");
      return;
    }
    const place = placeOf(ctx, argText);
    if (place === undefined) {
      ctx.notify(
        t("unknownPage", { name: argText, pages: WEB_PAGES.join(", ") }),
        "error",
      );
      return;
    }
    const url = webAddress(origin, place);
    const userMoved = watchUser(ctx);
    const probe = await deps.probe(origin);
    if (probe === "missing") {
      show(ctx, userMoved, [t("missingPage")]);
      return;
    }
    const barred =
      probe === "unreachable"
        ? "unreachable"
        : whyNoBrowser(deps.env, deps.platform);
    const opened =
      barred === undefined &&
      (await deps.launch(browserCommand(deps.platform, url)));
    const needsToken =
      probe === "page" &&
      (await ctx.connection.checkAddress(origin)).result === "needs-token";
    if (opened && !needsToken) {
      userMoved();
      ctx.notify(t("opened", { url }));
      return;
    }
    const paragraphs = [t(opened ? "openedHere" : (barred ?? "failed")), url];
    if (!opened) {
      deps.copy(url);
      paragraphs.push(t("copied"));
    }
    const { hostname, port } = new URL(origin);
    if (barred === "ssh" && isLoopbackHostname(hostname) && port !== "")
      paragraphs.push(t("forward", { host: hostname, port }));
    if (needsToken) paragraphs.push(t("token"));
    show(ctx, userMoved, paragraphs);
  };

  return {
    name: "web",
    args: [
      {
        name: "page",
        required: false,
        summary: {
          en: "tasks, automations, usage or settings; the conversation in front when left out",
          zh: "tasks、automations、usage 或 settings；不给时是当前对话",
        },
      },
    ],
    summary: {
      en: "Open the host's web page in a browser",
      zh: "在浏览器里打开 host 的网页版",
    },
    examples: [
      {
        input: "/web",
        summary: {
          en: "Open the conversation in front",
          zh: "打开当前对话",
        },
      },
      {
        input: "/web automations",
        summary: { en: "Open the automations page", zh: "打开自动化页面" },
      },
    ],
    requiredOps: [],
    run,
  };
}
