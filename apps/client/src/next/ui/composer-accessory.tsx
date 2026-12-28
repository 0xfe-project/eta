import type { JSX } from "nsh";
import { platform, reduceMotion, safeArea, View } from "nsh";
import { InputAccessoryView } from "nsh/mobile";
import { useText } from "../../i18n";
import { canHover } from "../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextText } from "./text";

const pressTransitionMs = 120;
const pressScale = 0.96;
const pressEase = "cubic-bezier(0.23, 1, 0.32, 1)";

let nextAccessorySeq = 0;

/**
 * Generates a unique per-instance `InputAccessoryView` ID on iOS/iPadOS so
 * simultaneously mounted composers never collide on `nativeID`. Returns
 * `undefined` on Android, desktop, and web.
 */
export function createComposerAccessoryId(prefix: string): string | undefined {
  if (platform.os !== "ios") return undefined;
  nextAccessorySeq += 1;
  return `${prefix}-${nextAccessorySeq}`;
}

interface AccessoryButtonProps {
  testID: string;
  label: string;
  disabled?: boolean;
  onPress: () => void;
  children: JSX.Element;
}

function AccessoryButton(props: AccessoryButtonProps) {
  const c = colors();
  const el = () => nextElevation(c());
  const isDisabled = () => Boolean(props.disabled);

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: isDisabled() }}
      onPress={() => {
        if (!isDisabled()) props.onPress();
      }}
      focusVisibleStyle={focusRing(c(), "inset")}
      hoverStyle={
        canHover && !isDisabled()
          ? { backgroundColor: el().cardHover }
          : undefined
      }
      activeStyle={
        isDisabled()
          ? undefined
          : {
              backgroundColor: el().isDark ? el().cardActive : c().selected,
              opacity: opacity.hover,
              ...(reduceMotion() ? {} : { transform: [{ scale: pressScale }] }),
            }
      }
      style={{
        width: control.touch,
        height: control.touch,
        borderRadius: radius.lg,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        opacity: isDisabled() ? opacity.disabled : 1,
        cursor: isDisabled() ? "default" : "pointer",
        ...(reduceMotion()
          ? {}
          : {
              transitionProperty: "background-color, opacity, transform",
              transitionDuration: pressTransitionMs,
              transitionTimingFunction: pressEase,
            }),
      }}
    >
      <View
        style={{
          height: control.md,
          minWidth: control.md,
          paddingHorizontal: space[8],
          borderRadius: radius.md,
          borderWidth: border.hair,
          borderColor: el().isDark ? el().cardBorder : c().border,
          backgroundColor: el().isDark ? el().card : c().surface,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

interface NextComposerAccessoryProps {
  nativeID: string | undefined;
  testIDPrefix: string;
  disabled?: boolean;
  showAttach?: boolean;
  attachDisabled?: boolean;
  showPhotos?: boolean;
  photosDisabled?: boolean;
  onMention: () => void;
  onTask: () => void;
  onSkill: () => void;
  onAttach: () => void;
  onPhotos?: () => void;
  onDismiss: () => void;
}

/**
 * Native iOS/iPadOS `InputAccessoryView` quick-action toolbar attached above the
 * software keyboard for Next UI chat and task composers. Renders nothing on
 * Android, desktop, and web.
 */
export function NextComposerAccessory(props: NextComposerAccessoryProps) {
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());
  const attachBlocked = () => Boolean(props.disabled || props.attachDisabled);

  return (
    <If when={platform.os === "ios" && Boolean(props.nativeID)}>
      <InputAccessoryView nativeID={props.nativeID!}>
        <View
          testID={`${props.testIDPrefix}-bar`}
          role="toolbar"
          accessibilityLabel={text("nextComposerToolbar")}
          style={{
            ...row,
            justifyContent: "space-between",
            width: "100%",
            minHeight: control.touch,
            paddingLeft: Math.max(space[8], safeArea().left),
            paddingRight: Math.max(space[8], safeArea().right),
            backgroundColor: el().isDark ? el().popover : c().canvas,
            borderTopWidth: border.hair,
            borderColor: el().isDark ? el().popoverBorder : c().border,
            boxShadow: [...el().shadow.composer],
          }}
        >
          <View style={{ ...row, gap: space[2] }}>
            <AccessoryButton
              testID={`${props.testIDPrefix}-mention`}
              label={text("nextQuickMention")}
              disabled={props.disabled}
              onPress={props.onMention}
            >
              <NextText
                variant="small"
                mono
                weight={weight.strong}
                tone={props.disabled ? "faint" : "ink"}
              >
                {"@"}
              </NextText>
            </AccessoryButton>
            <AccessoryButton
              testID={`${props.testIDPrefix}-task`}
              label={text("nextQuickTask")}
              disabled={props.disabled}
              onPress={props.onTask}
            >
              <NextText
                variant="small"
                mono
                weight={weight.strong}
                tone={props.disabled ? "faint" : "ink"}
              >
                {"#"}
              </NextText>
            </AccessoryButton>
            <AccessoryButton
              testID={`${props.testIDPrefix}-skill`}
              label={text("nextQuickSkill")}
              disabled={props.disabled}
              onPress={props.onSkill}
            >
              <NextText
                variant="small"
                mono
                weight={weight.strong}
                tone={props.disabled ? "faint" : "ink"}
              >
                {"/"}
              </NextText>
            </AccessoryButton>
            <If when={props.showAttach ?? true}>
              <AccessoryButton
                testID={`${props.testIDPrefix}-attach`}
                label={text("nextAttach")}
                disabled={attachBlocked()}
                onPress={props.onAttach}
              >
                <KubaiIcon
                  name="clip"
                  sm
                  tone={attachBlocked() ? "faint" : "mutedInk"}
                />
              </AccessoryButton>
            </If>
            <If when={props.showPhotos ?? false}>
              <AccessoryButton
                testID={`${props.testIDPrefix}-photos`}
                label={text("nextPickPhotos")}
                disabled={Boolean(props.disabled || props.photosDisabled)}
                onPress={() => props.onPhotos?.()}
              >
                <KubaiIcon
                  name="artifact"
                  sm
                  tone={
                    props.disabled || props.photosDisabled
                      ? "faint"
                      : "mutedInk"
                  }
                />
              </AccessoryButton>
            </If>
          </View>
          <AccessoryButton
            testID={`${props.testIDPrefix}-dismiss`}
            label={text("nextDismissKeyboard")}
            onPress={props.onDismiss}
          >
            <KubaiIcon name="down" sm tone="mutedInk" />
          </AccessoryButton>
        </View>
      </InputAccessoryView>
    </If>
  );
}
