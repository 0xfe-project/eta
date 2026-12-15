import { mount, signal, View } from "nsh";
import {
  Modal,
  NextButton,
  NextCollapsible,
  NextIconButton,
  NextText,
  NextToggle,
  SegControl,
} from "../../src/next/ui";
import { nextElevation, Palette, palette } from "../../src/shared/theme";
import { space } from "../../src/shared/tokens";

function Fixture() {
  const darkMode = signal(false);
  const seg = signal<"alpha" | "beta">("alpha");
  const toggleSm = signal(false);
  const toggleMd = signal(false);
  const busyPressed = signal(0);
  const collapsibleOpen = signal(false);
  const modalOpen = signal(false);
  const iconClicks = signal(0);

  const pal = () => palette(darkMode() ? "dark" : "light");
  const el = () => nextElevation(pal());

  return (
    <Palette.Provider value={pal}>
      <View
        testID="vf-root"
        style={{
          padding: space[16],
          gap: space[12],
          width: 760,
          height: 600,
          backgroundColor: el().canvas,
        }}
      >
        <View style={{ flexDirection: "row", gap: space[8] }}>
          <NextButton
            testID="vf-btn-primary"
            tone="primary"
            label="Primary"
            onPress={() => darkMode.set(!darkMode())}
          />
          <NextButton
            testID="vf-btn-secondary"
            tone="secondary"
            label="Secondary"
            onPress={() => modalOpen.set(true)}
          />
          <NextButton
            testID="vf-btn-danger"
            tone="danger"
            label="Danger"
            onPress={() => collapsibleOpen.set(!collapsibleOpen())}
          />
          <NextButton
            testID="vf-btn-danger-solid"
            tone="dangerSolid"
            label="Danger Solid"
            onPress={() => {}}
          />
          <NextButton
            testID="vf-btn-quiet"
            tone="quiet"
            label="Quiet"
            onPress={() => {}}
          />
          <NextButton
            testID="vf-btn-busy"
            busy
            label="Saving"
            onPress={() => busyPressed.set(busyPressed() + 1)}
          />
          <NextIconButton
            testID="vf-icon-btn"
            icon="plus"
            accessibilityLabel="Add item"
            onPress={() => iconClicks.set(iconClicks() + 1)}
          />
        </View>

        <SegControl
          testID="vf-seg"
          accessibilityLabel="Segment"
          value={seg()}
          options={[
            { value: "alpha", label: "Alpha" },
            { value: "beta", label: "Beta Longer" },
          ]}
          onChange={seg.set}
        />

        <View
          style={{ flexDirection: "row", gap: space[16], alignItems: "center" }}
        >
          <NextToggle
            testID="vf-toggle-sm"
            size="sm"
            checked={toggleSm()}
            accessibilityLabel="Small switch"
            onChange={toggleSm.set}
          />
          <NextToggle
            testID="vf-toggle-md"
            size="md"
            checked={toggleMd()}
            accessibilityLabel="Medium switch"
            onChange={toggleMd.set}
          />
          <NextText variant="caption" tone="muted">
            {`busy:${busyPressed()} icon:${iconClicks()} seg:${seg()}`}
          </NextText>
        </View>

        <NextCollapsible testID="vf-collapsible" open={collapsibleOpen()}>
          <View testID="vf-collapsible-child" style={{ padding: space[8] }}>
            <NextText variant="small">Expanded collapsible body</NextText>
          </View>
        </NextCollapsible>

        <If when={modalOpen()}>
          <Modal
            title="Modal title"
            testID="vf-modal"
            onClose={() => modalOpen.set(false)}
          >
            <View style={{ paddingVertical: space[8] }}>
              <NextText variant="body">Localized modal body</NextText>
            </View>
          </Modal>
        </If>
      </View>
    </Palette.Provider>
  );
}

mount(() => <Fixture />);
