import type { GroupUI } from "../../app/new-conversation/controls";
import type { Layout } from "../../components";
import { View, windowSize } from "nsh";
import {
  menuMaxWidth,
  panelHeight,
  panelWidth,
  sheetFraction,
} from "../../app/new-conversation/controls";
import { GroupSteps } from "../../app/new-conversation/steps";
import {
  colors,
  Icon,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { useGroupCreation } from "../../shared/new-conversation/group-creation";
import { border, control, icon, space } from "../../shared/tokens";
import { AgentFilterBar } from "../../ui/agent-filter-bar";
import { LayoutSelect } from "../../ui/select";

const ui: GroupUI = {
  style: "legacy",
  Label,
  Face: AgentFace,
  Filters: AgentFilterBar,
  StepScroll: SmoothScroll,
  Icon: (props) => (
    <Icon
      name={
        props.name === "new"
          ? "plus"
          : props.name === "clone"
            ? "branch"
            : props.name
      }
      size={props.size}
      tone={props.inverted ? "buttonInk" : "muted"}
    />
  ),
  Select: (props) => {
    const c = colors();
    return (
      <LayoutSelect
        accessibilityLabel={props.label}
        value={props.value}
        disabled={props.disabled}
        align="end"
        cover={false}
        wrapOptions
        items={props.options.map(({ value, label, disabled }) => ({
          value,
          title: label,
          disabled,
        }))}
        onChange={({ value }) => value !== null && props.onChange(value)}
        trigger={
          <View
            style={{
              ...row,
              minHeight: control.md,
              maxWidth: menuMaxWidth,
              paddingHorizontal: space[8],
              borderWidth: border.hair,
              borderColor: c().border,
              backgroundColor: c().canvas,
              gap: space[4],
              cursor: "pointer",
            }}
            hoverStyle={{
              backgroundColor: c().selected,
              borderColor: c().strong,
            }}
          >
            <Label variant="small" lines={1} style={{ flexShrink: 1 }}>
              {props.options.find((o) => o.value === props.value)?.label ??
                props.placeholder}
            </Label>
            <Icon name="down" size={icon.sm} />
          </View>
        }
      />
    );
  },
};

export function NewConversation(props: {
  layout: Layout;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const phone = () => props.layout === "phone";
  const group = useGroupCreation((id) => {
    props.onClose();
    props.onOpen(id);
  });
  return (
    <Modal
      title={group.title()}
      phone={phone()}
      sheet={phone()}
      overPhoneNavigation={phone()}
      modalFocus
      hideHeader
      blurBackdrop={props.layout === "desktop"}
      onEscape={group.handleBack}
      onBack={group.handleBack}
      onBeforeClose={group.canClose}
      onClose={props.onClose}
      width={panelWidth}
      height={
        phone() ? Math.round(windowSize().height * sheetFraction) : panelHeight
      }
    >
      <GroupSteps
        group={group}
        ui={ui}
        phone={phone()}
        close={() => {
          if (group.canClose()) props.onClose();
        }}
      />
    </Modal>
  );
}
