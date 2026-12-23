import type { LayerHandle, ShellContext } from "../../extensions/types";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { webMessages } from "./messages";

export function webView(
  ctx: ShellContext,
  handle: LayerHandle,
  paragraphs: readonly string[],
): LayerView {
  const t = ctx.messages(webMessages);
  const body = new Lines(() => paragraphs.join("\n"));
  return new LayerView(ctx, {
    title: () => t("title"),
    footer: () => t("footer"),
    body: () => [body],
    onKey: (data) => {
      if (matchesKey(data, "escape")) handle.close();
    },
  });
}
