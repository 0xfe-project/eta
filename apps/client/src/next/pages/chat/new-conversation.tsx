import type { GroupUI } from "../../../app/new-conversation/controls";
import { windowSize } from "nsh";
import {
  menuMaxWidth,
  panelHeight,
  panelWidth,
  sheetFraction,
} from "../../../app/new-conversation/controls";
import { GroupSteps } from "../../../app/new-conversation/steps";
import { useGroupCreation } from "../../../shared/new-conversation/group-creation";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { colors, isDarkCanvas, nextIconHues } from "../../../shared/theme";
import {
  KubaiIcon,
  Modal,
  NextBottomSheet,
  NextScroll,
  NextSelect,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { NextAgentFilterBar } from "../agent-filter-bar";

const ui: GroupUI = {
  style: "next",
  Label: NextText,
  Face: WinkfoldAvatar,
  Filters: NextAgentFilterBar,
  StepScroll: NextScroll,
  Select: (props) => (
    <NextSelect
      {...props}
      compact
      align="end"
      maxWidth={menuMaxWidth}
      popupMinWidth={menuMaxWidth}
      wrapOptions
    />
  ),
  Icon: (props) => {
    const c = colors();
    const hue = () => nextIconHues(isDarkCanvas(c().canvas));
    return (
      <KubaiIcon
        name={
          props.name === "new"
            ? "folderPlus"
            : props.name === "clone"
              ? "gitBranch"
              : props.name
        }
        size={props.size}
        color={
          props.inverted
            ? c().buttonInk
            : !props.accent
              ? c().muted
              : props.name === "new"
                ? hue().teal
                : props.name === "clone"
                  ? hue().violet
                  : c().blue
        }
      />
    );
  },
};

export function NextNewConversation(props: {
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const group = useGroupCreation(props.onOpen);
  const body = (close: () => void, phone: boolean) => (
    <GroupSteps ui={ui} phone={phone} group={group} close={close} />
  );
  return (
    <If
      when={windowSize().width < NEXT_PHONE_WIDTH}
      else={
        <Modal
          title={group.title()}
          testID="next-new-conversation-modal"
          width={panelWidth}
          flush
          hideHeader
          scroll={false}
          panelStyle={{ height: panelHeight }}
          onEscape={group.handleBack}
          onBack={group.handleBack}
          onBeforeClose={group.canClose}
          onClose={props.onClose}
        >
          {body(() => {
            if (group.canClose()) props.onClose();
          }, false)}
        </Modal>
      }
    >
      <NextBottomSheet
        testID="next-new-conversation-modal"
        accessibilityLabel={group.title()}
        dismissible={!group.saving()}
        onEscape={group.handleBack}
        onClose={props.onClose}
        onBeforeClose={group.canClose}
        heightFraction={sheetFraction}
      >
        {(close) => body(close, true)}
      </NextBottomSheet>
    </If>
  );
}
