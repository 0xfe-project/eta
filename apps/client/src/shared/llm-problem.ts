import { uiText } from "../i18n";

const PROBLEMS = {
  login_expired: "llmProblemLoginExpired",
  invalid_api_key: "llmProblemInvalidApiKey",
  login_start_failed: "llmProblemLoginStartFailed",
  login_timeout: "llmProblemLoginTimeout",
  device_code_timeout: "llmProblemDeviceCodeTimeout",
  login_failed: "llmProblemLoginFailed",
  login_save_failed: "llmProblemLoginSaveFailed",
  api_key_required: "llmProblemApiKeyRequired",
  duplicate_api_key: "llmProblemDuplicateApiKey",
  key_check_unavailable: "llmProblemKeyCheckUnavailable",
  gateway_unavailable: "llmProblemGatewayUnavailable",
} as const;

/** A gateway problem (a code and its values) in the user's language. */
export function llmProblemText(problem: {
  code: string;
  message: string;
  params?: { provider?: string | undefined } | undefined;
}): string {
  const key = PROBLEMS[problem.code as keyof typeof PROBLEMS];
  if (key === undefined)
    return uiText("llmProblemUnknown", {
      code: problem.code,
      message: problem.message,
    });
  return uiText(key, { provider: problem.params?.provider ?? "" });
}
