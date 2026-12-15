import { mount, signal, View } from "nsh";
import {
  SetRow,
  SetSection,
  SetSelect,
} from "../../src/next/pages/settings/settings-primitives";
import {
  NextPopover,
  NextScroll,
  NextSelect,
  NextText,
} from "../../src/next/ui";
import { palette, Palette } from "../../src/shared/theme";
import { space } from "../../src/shared/tokens";

function Fixture() {
  const popoverOpen = signal(false);
  const selectValue = signal("alpha");
  const setSelectValue = signal("light");

  const longOptions = [
    { value: "alpha", label: "Alpha", badge: "Default" },
    { value: "beta", label: "Beta", disabled: true },
    { value: "gamma", label: "Gamma" },
    { value: "delta", label: "Delta" },
    { value: "epsilon", label: "Epsilon" },
    { value: "zeta", label: "Zeta" },
  ] as const;

  return (
    <Palette.Provider value={() => palette("light")}>
      <View
        testID="root"
        style={{
          padding: space[16],
          gap: space[16],
          width: 600,
          height: 500,
        }}
      >
        <View testID="outside-area" role="button" onPress={() => {}}>
          <NextText variant="body">Outside area</NextText>
        </View>

        <NextPopover
          open={popoverOpen()}
          onOpenChange={popoverOpen.set}
          trigger={
            <View testID="popover-trigger" role="button">
              <NextText variant="small">Open NextPopover</NextText>
            </View>
          }
        >
          <View testID="popover-content" style={{ padding: space[8] }}>
            <NextText variant="small">NextPopover body</NextText>
          </View>
        </NextPopover>

        <View testID="popover-sibling">
          <NextText variant="small">Popover sibling</NextText>
        </View>

        <NextScroll
          testID="scroll-container"
          style={{ height: 100, overflow: "hidden" }}
        >
          <NextSelect
            testID="next-select-trigger"
            popupTestID="next-select-popup"
            label="Test Select"
            value={selectValue()}
            options={longOptions}
            onChange={selectValue.set}
          />
          <View testID="select-sibling">
            <NextText variant="small">{`selected:${selectValue()}`}</NextText>
          </View>
        </NextScroll>

        <SetSection title="Settings Section">
          <SetRow title="First Row">
            <SetSelect
              testID="set-select-trigger"
              label="Set Select"
              value={setSelectValue()}
              options={[
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
                { value: "system", label: "System" },
              ]}
              onChange={setSelectValue.set}
            />
          </SetRow>
          <SetRow testID="set-sibling-row" title="Second Row" divider>
            <NextText variant="small">{`set:${setSelectValue()}`}</NextText>
          </SetRow>
        </SetSection>
      </View>
    </Palette.Provider>
  );
}

mount(() => <Fixture />);
