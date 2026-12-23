import type { ConfigProblem } from "../config/types";
import type { LayerHandle } from "../extensions/types";
import type { LayerView } from "./components/layer-view";
import type { Look } from "./components/look";
import { anyKeyLayer } from "./components/any-key-layer";
import { Lines } from "./components/lines";
import { configProblemLine } from "./config-problem-line";
import { configProblemMessages } from "./shell/messages";

export function configProblemsView(
  look: Look,
  problems: readonly ConfigProblem[],
  handle: LayerHandle,
): LayerView {
  const t = look.messages(configProblemMessages);
  const list = new Lines(() =>
    problems.map((problem) => configProblemLine(t, problem)).join("\n"),
  );
  return anyKeyLayer(look, handle, {
    title: () => t("title"),
    footer: () => t("footer"),
    body: [list],
  });
}
