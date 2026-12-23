import type { QuoteSelectionController } from "../../app/quote-selection";
import { Overlay } from "nsh";
import { createQuoteSelection } from "../../app/quote-selection";
import { Button, colors } from "../../components";
import { control, shadow, space } from "../../components/tokens";
import { uiText } from "../../i18n";

export { createQuoteSelection };

/** Floating Quote action anchored to the currently selected reply text. */
export function QuoteSelectionOverlay(props: {
  controller: QuoteSelectionController;
}) {
  const c = colors();
  return (
    <If when={props.controller.current()}>
      {(current) => (
        <Overlay
          anchor={current().at}
          placement="top"
          align={"origin" in current().at ? "center" : "end"}
          offset={6}
          onTouchStartCapture={props.controller.pressStart}
          onTouchEndCapture={props.controller.touchEnd}
          onTouchCancelCapture={props.controller.touchCancel}
        >
          <Button
            label={uiText("quoteSelection")}
            icon="return"
            size={control.md}
            style={{
              paddingHorizontal: space[12],
              gap: space[4],
              backgroundColor: c().canvas,
              borderWidth: 1,
              borderColor: c().border,
              boxShadow: [shadow.float],
            }}
            onPressDown={props.controller.pressStart}
            onPressUp={props.controller.pressEnd}
            onPress={props.controller.quote}
          />
        </Overlay>
      )}
    </If>
  );
}
