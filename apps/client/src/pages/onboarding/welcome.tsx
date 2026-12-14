import type { OnboardingStep } from "./record";
import { Image, View } from "nsh";
import photo from "../../../assets/onboard.jpg";
import { fill, Label, row } from "../../components";
import { space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";

/** The photograph atop the welcome step. */
const photoHeight = { phone: 200, other: 272 } as const;

const stepLabels: Record<OnboardingStep, Parameters<typeof uiText>[0]> = {
  appearance: "chooseInterfaceStyle",
  model: "connectAModel",
  agents: "installAgents",
};

export function WelcomeStep(props: {
  phone: boolean;
  steps: readonly OnboardingStep[];
}) {
  return (
    <>
      <View
        style={{
          height: props.phone ? photoHeight.phone : photoHeight.other,
          position: "relative",
        }}
      >
        <Image
          src={photo}
          style={{
            ...fill,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: "50% 40%",
          }}
          fadeDuration={0}
        />
        <View
          style={{
            ...fill,
            backgroundImage:
              "linear-gradient(0deg, #00000059 0%, #00000000 30%)",
          }}
        />
        <Label
          variant="caption"
          style={{
            position: "absolute",
            right: 12,
            bottom: 10,
            color: "#ffffffb3", // design-value: text over the photograph, which is the same in either theme
          }}
        >
          Photo: Barnabas Davoti / Unsplash
        </Label>
      </View>
      <View
        style={{
          paddingHorizontal: space[16],
          paddingVertical: space[24],
          gap: space[16],
        }}
      >
        <View style={{ gap: space[4] }}>
          <Label tracking="tight" variant="title" weight={weight.strong}>
            {uiText("welcomeToEta")}
          </Label>
          <Label tone="mutedInk">
            {uiText(
              props.steps.length >= 3
                ? "threeShortStepsThenYourAgents"
                : "twoShortStepsThenYourAgents",
            )}
          </Label>
        </View>
        <View style={{ gap: space[4] }}>
          <Each of={props.steps}>
            {(item, index) => (
              <View style={{ ...row, gap: space[8] }}>
                <Label
                  variant="small"
                  tone="muted"
                  style={{ width: space[16] }}
                >
                  {String(index() + 1)}
                </Label>
                <Label>{uiText(stepLabels[item()])}</Label>
              </View>
            )}
          </Each>
        </View>
      </View>
    </>
  );
}
