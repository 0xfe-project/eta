import { Storage } from "nsh";

/** The setup steps, in the order the onboarding shows them. */
export const onboardingSteps = ["appearance", "model", "agents"] as const;
export type OnboardingStep = (typeof onboardingSteps)[number];

/** What an open onboarding asks: its steps, in order, and whether the welcome comes first. */
export interface OnboardingFlow {
  steps: readonly OnboardingStep[];
  welcome: boolean;
}

/** The whole onboarding, as a first start and an explicit `/onboard` open it. */
export const fullOnboarding: OnboardingFlow = {
  steps: onboardingSteps,
  welcome: true,
};

const key = "eta.onboarding.steps";

/**
 * The steps this device has been through, finished or skipped; undefined when it never opened
 * the onboarding to its end. Kept per device: a local host listens on a new port each start, so
 * its address does not name it across launches.
 */
export async function readOnboarded(): Promise<OnboardingStep[] | undefined> {
  const stored = await Storage.getItem(key).catch(() => null);
  if (stored === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  return onboardingSteps.filter((step) => parsed.includes(step));
}

/** Records every current step as handled: the onboarding was finished or skipped. */
export function saveOnboarded(): void {
  void Storage.setItem(key, JSON.stringify(onboardingSteps)).catch(() => {});
}
