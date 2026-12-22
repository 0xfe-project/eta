import type { ConfigProblem } from "../config/types";
import type { Translate } from "../i18n/messages";
import type { configProblemMessages } from "./shell/messages";

export function configProblemLine(
  t: Translate<keyof (typeof configProblemMessages)["en"]>,
  problem: ConfigProblem,
): string {
  const reason = t(problem.reason);
  return t("line", {
    file: problem.file,
    key: problem.key === "" ? t("wholeFile") : problem.key,
    reason:
      problem.detail === undefined
        ? reason
        : t("withDetail", { reason, detail: problem.detail }),
  });
}
