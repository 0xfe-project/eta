import type { BoardTaskView } from "@eta/client-contracts";
import { keymap, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { taskExecutorId } from "../../../shared/chat-helpers";
import { sendShortcut } from "../../../shared/shortcuts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";

const returnModalWidth = 480;
const returnInputHeight = 112;
// design-value: textarea font size aligns with NextText body 13px
const inputFontSize = 13;

function ReturnModalBody(props: {
  task: BoardTaskView;
  onClose: () => void;
  onSubmitted?: () => void;
  testID?: string;
  inputTestID?: string;
  submitTestID?: string;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const el = () => nextElevation(c());

  const feedback = signal("");
  const sending = signal(false);
  const errorMsg = signal("");

  const execId = () => taskExecutorId(props.task);
  const executorName = () => {
    const id = execId();
    return id ? (host.agent(id)?.name ?? id) : undefined;
  };
  const executorLabel = () => executorName() ?? uiText("theExecutor");
  const canSubmit = () => !sending() && feedback().trim().length > 0;

  async function submit() {
    const body = feedback().trim();
    if (!body || sending()) return;
    sending.set(true);
    errorMsg.set("");
    try {
      await host.call("tasks", "comment", {
        taskId: props.task.id,
        body,
        clientId: crypto.randomUUID(),
      });
      await host.call("tasks", "update", {
        taskId: props.task.id,
        status: "in_progress",
        start: true,
      });
      props.onSubmitted?.();
      props.onClose();
    } catch (err) {
      errorMsg.set(err instanceof Error ? err.message : String(err));
    } finally {
      sending.set(false);
    }
  }

  keymap.bind(
    "mod+enter",
    () => {
      if (canSubmit()) void submit();
    },
    { when: "always" },
  );

  const title = () =>
    executorName()
      ? uiText("sendBackTo", { value1: executorName()! })
      : uiText("sendBack");

  return (
    <Modal
      testID={props.testID ?? "next-task-return-modal"}
      title={title()}
      width={returnModalWidth}
      onClose={props.onClose}
      footer={
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            width: "100%",
          }}
        >
          <NextText variant="caption" tone="faint" mono>
            {sendShortcut}
          </NextText>
          <View style={{ ...row, gap: space[8] }}>
            <View
              testID="next-task-return-cancel"
              role="button"
              accessibilityLabel={uiText("cancel")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: el().cardHover }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                ...el().cardGhostStyle,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="ink" weight={weight.medium}>
                {uiText("cancel")}
              </NextText>
            </View>
            <View
              testID={props.submitTestID ?? "next-task-return-submit"}
              role="button"
              accessibilityLabel={uiText("sendBack")}
              accessibilityState={{
                disabled: !canSubmit(),
                busy: sending(),
              }}
              onPress={() => void submit()}
              hoverStyle={canSubmit() ? { opacity: opacity.hover } : undefined}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[16],
                borderRadius: radius.md,
                backgroundColor: c().button,
                opacity: canSubmit() ? 1 : opacity.disabled,
                cursor: canSubmit() ? "pointer" : "default",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {uiText("sendBack")}
              </NextText>
            </View>
          </View>
        </View>
      }
    >
      <View style={{ gap: space[12] }}>
        <NextText variant="body" tone="mutedInk">
          {uiText("sendBackIntro", { executor: executorLabel() })}
        </NextText>

        <View
          style={{
            backgroundColor: el().input,
            borderWidth: border.hair,
            borderColor: c().border,
            borderRadius: radius.md,
            padding: space[8],
          }}
        >
          <Input
            testID={props.inputTestID ?? "next-task-return-input"}
            accessibilityLabel={uiText("whatNeedsToChange")}
            multiline
            value={feedback()}
            onChange={({ value }) => feedback.set(value)}
            placeholder={uiText("whatNeedsToChange")}
            style={{
              width: "100%",
              height: returnInputHeight,
              backgroundColor: "transparent",
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: inputFontSize,
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>

        <NextText variant="caption" tone="muted">
          {uiText("sendBackHelper", { executor: executorLabel() })}
        </NextText>

        <If when={errorMsg()}>
          {(err) => (
            <View
              style={{
                padding: space[8],
                borderRadius: radius.md,
                backgroundColor: c().redFill,
              }}
            >
              <NextText variant="caption" tone="red">
                {err()}
              </NextText>
            </View>
          )}
        </If>
      </View>
    </Modal>
  );
}

/**
 * Shared Return / Rework comment modal when sending an `in_review` task back to its executor.
 */
export function NextTaskReturnModal(props: {
  task: BoardTaskView;
  open: boolean;
  onClose: () => void;
  onSubmitted?: () => void;
  testID?: string;
  inputTestID?: string;
  submitTestID?: string;
}) {
  return (
    <If when={props.open}>
      <ReturnModalBody
        task={props.task}
        onClose={props.onClose}
        onSubmitted={props.onSubmitted}
        testID={props.testID}
        inputTestID={props.inputTestID}
        submitTestID={props.submitTestID}
      />
    </If>
  );
}
