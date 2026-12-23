import type { LayerHandle, ShellContext } from "../../extensions/types";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { decisionGuard } from "../../ui/decision-guard";
import { agentMessages } from "./messages";

export type ProblemsAnswer = "edit-again" | "discard";

export function problemsView(
  ctx: ShellContext,
  handle: LayerHandle,
  options: {
    title: () => string;
    problems: readonly string[];
    onAnswer: (answer: ProblemsAnswer) => void;
  },
): LayerView {
  const t = ctx.messages(agentMessages);
  const problems = new Lines(() => options.problems.join("\n"));
  const view = new LayerView(ctx, {
    title: options.title,
    footer: () => t("problemsFooter"),
    body: () => [problems],
    onKey: (data) => {
      if (matchesKey(data, "enter")) options.onAnswer("edit-again");
      else if (matchesKey(data, "escape") && decisionGuard(ctx.tui).takes())
        options.onAnswer("discard");
    },
  });
  view.own(() => options.onAnswer("discard"));
  return view;
}
