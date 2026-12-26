import type { Extension, ShellContext } from "../../extensions/types";
import { paletteMessages } from "./messages";
import { paletteView } from "./view";

const open = new WeakSet<ShellContext>();

function openPalette(ctx: ShellContext): void {
  if (open.has(ctx)) return;
  open.add(ctx);
  ctx.openLayer((handle) => {
    const view = paletteView(ctx, {
      close: () => {
        open.delete(ctx);
        handle.close();
      },
    });
    return view;
  });
}

const extension: Extension = {
  id: "palette",
  messages: paletteMessages,
  activate: (ctx) => ctx.bindAction("palette.open", () => openPalette(ctx)),
};

export default extension;
