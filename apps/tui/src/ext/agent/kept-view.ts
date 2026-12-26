import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { agentMessages } from "./messages";

export function keptFilesView(
  ctx: ShellContext,
  handle: LayerHandle,
  paths: readonly string[],
  onShown: () => void,
): LayerView {
  const t = ctx.messages(agentMessages);
  let shown = false;
  const lines = new Lines(() => {
    if (!shown) {
      shown = true;
      onShown();
    }
    return paths.join("\n");
  });
  const listed: Part = {
    takes: "any",
    render: (width) => lines.render(width),
    invalidate: () => {},
    page: () => handle.close(),
  };
  return new LayerView(ctx, {
    title: () => t("keptTitle"),
    footer: () => t("keptFooter"),
    body: () => [listed],
    onKey: () => handle.close(),
  });
}
