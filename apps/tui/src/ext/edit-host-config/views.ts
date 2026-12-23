import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { HostFile } from "./host-file";
import { matchesKey } from "@earendil-works/pi-tui";
import { anyKeyLayer } from "../../ui/components/any-key-layer";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { HOST_FILES, isHostFile } from "./host-file";
import { editHostConfigMessages } from "./messages";

export function hostFileView(
  ctx: ShellContext,
  handle: LayerHandle,
  onPick: (file: HostFile) => void,
): LayerView {
  const t = ctx.messages(editHostConfigMessages);
  const hint: Record<HostFile, "configHint" | "mcpHint"> = {
    "config.json": "configHint",
    "mcp.json": "mcpHint",
  };
  const list = new List(ctx, {
    items: () =>
      HOST_FILES.map((file) => ({
        key: file,
        label: file,
        hint: t(hint[file]),
      })),
    empty: () => "",
    numbered: true,
    onPick: (key) => {
      if (isHostFile(key)) onPick(key);
    },
  });
  return new LayerView(ctx, {
    title: () => t("pickTitle"),
    footer: () => t("pickFooter"),
    body: () => [list],
    onKey: (data) => {
      if (matchesKey(data, "escape")) handle.close();
      else list.handleInput(data);
    },
  });
}

export function remoteFileView(
  ctx: ShellContext,
  handle: LayerHandle,
  file: HostFile,
): LayerView {
  const t = ctx.messages(editHostConfigMessages);
  return anyKeyLayer(ctx, handle, {
    title: () => t("remoteTitle", { file }),
    footer: () => t("remoteFooter"),
    body: [new Lines(() => `${t("remoteWhere", { file })}\n${t("remoteHow")}`)],
  });
}
