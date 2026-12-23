import type { UpgradeBusy } from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { decisionGuard } from "../../ui/decision-guard";
import { installServiceMessages } from "./messages";

const KINDS = [
  "reply",
  "task",
  "routine",
] as const satisfies readonly UpgradeBusy["kind"][];

export function confirmHandoverView(
  ctx: ShellContext,
  busy: UpgradeBusy[] | undefined,
  handle: LayerHandle,
  onConfirm: () => void,
): LayerView {
  const t = ctx.messages(installServiceMessages);
  const question = new Lines(() => {
    if (busy === undefined) return t("mayInterrupt");
    const counted = KINDS.flatMap((kind) => {
      const count = busy.filter((b) => b.kind === kind).length;
      return count === 0 ? [] : [`  ${t(kind, { count })}`];
    });
    return [t("willInterrupt"), "", ...counted].join("\n");
  });
  return new LayerView(ctx, {
    title: () => t("title"),
    footer: () => t("confirm"),
    body: () => [question],
    onKey: (data) => {
      if (matchesKey(data, "enter")) {
        if (!decisionGuard(ctx.tui).takes()) return;
        handle.close();
        onConfirm();
      } else if (matchesKey(data, "escape")) handle.close();
    },
  });
}
