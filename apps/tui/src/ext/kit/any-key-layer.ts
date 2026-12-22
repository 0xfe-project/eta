import type { LayerHandle } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import type { Look } from "../../ui/components/look";
import { LayerView } from "../../ui/components/layer-view";

class AnyKeyLayer extends LayerView {
  private readonly close: () => void;

  constructor(
    ctx: Look,
    handle: LayerHandle,
    options: { title: () => string; footer: () => string; body: Part[] },
  ) {
    super(ctx, {
      title: options.title,
      footer: options.footer,
      body: () => options.body,
    });
    this.close = handle.close;
  }

  override handleInput(_data: string): void {
    this.close();
  }
}

export function anyKeyLayer(
  ctx: Look,
  handle: LayerHandle,
  options: { title: () => string; footer: () => string; body: Part[] },
): LayerView {
  return new AnyKeyLayer(ctx, handle, options);
}
