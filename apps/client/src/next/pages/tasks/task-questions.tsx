import type {
  InboxResponse,
  InteractionView,
  TaskRunView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { inboxApi } from "../../../api/domains/inbox";
import { useSubmit } from "../../../api/use-submit";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { toggleQuestionOption } from "../../../shared/inbox-items";
import { questionsOfRuns } from "../../../shared/task-runs";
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
import { KubaiIcon, NextChromeText, NextMarkdown, NextText } from "../../ui";

const replyFontSize = 12;

function TaskQuestionCard(props: {
  item: InteractionView;
  variant?: "surface" | "card";
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const selected = signal<string[]>([]);
  const reply = signal("");
  const sendAnswer = useSubmit(inboxApi.mutations.answer, {
    errorPolicy: "banner",
  });
  const busy = () => sendAnswer.pending();

  const canSubmit = () =>
    !busy() && (selected().length > 0 || reply().trim().length > 0);

  function answer(response: InboxResponse) {
    void sendAnswer.run({ id: props.item.id, response });
  }

  function submit() {
    if (!canSubmit()) return;
    const selections = selected();
    const comment = reply().trim();
    const response: InboxResponse = selections.length
      ? {
          kind: "selection",
          selections,
          comment: comment || undefined,
        }
      : { kind: "freeform", text: comment };
    answer(response);
  }

  return (
    <View
      testID={`next-task-question-${props.item.id}`}
      style={{
        gap: space[8],
        padding: space[12],
        borderRadius: radius.lg,
        ...(props.variant === "card"
          ? nextElevation(c()).cardStyle
          : nextElevation(c()).surfaceStyle),
      }}
    >
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <NextText variant="caption" tone="warningInk" weight={weight.strong}>
          {uiText("question")}
        </NextText>
        <NextText variant="caption" tone="muted">
          {host.agent(props.item.agentId)?.name ?? uiText("agent")}
        </NextText>
      </View>

      <NextText variant="small" weight={weight.medium}>
        {props.item.prompt}
      </NextText>

      <If when={props.item.context?.trim()}>
        {(ctx) => (
          <NextMarkdown text={{ text: ctx() }} variant="small" selectable />
        )}
      </If>

      <If when={props.item.options.length > 0}>
        <View style={{ gap: space[4] }}>
          <Each of={props.item.options}>
            {(opt) => {
              const active = () => selected().includes(opt());
              return (
                <View
                  testID={`next-task-question-opt-${opt()}`}
                  role="button"
                  accessibilityState={{ selected: active() }}
                  onPress={() =>
                    selected.set(
                      toggleQuestionOption(selected(), opt(), props.item.multi),
                    )
                  }
                  hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: active()
                      ? nextElevation(c()).cardActive
                      : props.variant === "card"
                        ? nextElevation(c()).recessed
                        : nextElevation(c()).card,
                    borderWidth: border.hair,
                    borderColor: active()
                      ? c().ink
                      : props.variant === "card"
                        ? nextElevation(c()).surfaceBorder
                        : nextElevation(c()).cardBorder,
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <NextText
                      variant="caption"
                      weight={weight.medium}
                      style={{ flex: 1 }}
                    >
                      {opt()}
                    </NextText>
                    <View style={{ opacity: active() ? 1 : 0, flexShrink: 0 }}>
                      <KubaiIcon name="check" sm />
                    </View>
                  </NextChromeText>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <View style={{ ...row, gap: space[8] }}>
        <Input
          testID={`next-task-question-input-${props.item.id}`}
          accessibilityLabel={text("nextCustomAnswerPlaceholder")}
          value={reply()}
          onChange={({ value }) => reply.set(value)}
          submitBehavior="submit"
          onSubmit={submit}
          placeholder={text("nextCustomAnswerPlaceholder")}
          style={{
            flex: 1,
            minWidth: 0,
            height: control.md,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor:
              props.variant === "card" ? nextElevation(c()).input : c().canvas,
            ...(props.variant === "card"
              ? nextElevation(c()).isDark
                ? {
                    borderWidth: border.hair,
                    borderColor: nextElevation(c()).cardBorder,
                  }
                : { boxShadow: [...nextElevation(c()).shadow.btn] }
              : {}),
            fontFamily: fontFamily(fonts().interface, nextSansFont),
            fontSize: replyFontSize,
            color: c().ink,
            placeholderColor: c().faint,
            caretColor: c().ink,
          }}
        />
        <View
          testID={`next-task-question-skip-${props.item.id}`}
          role="button"
          accessibilityLabel={uiText("skip")}
          accessibilityState={{ disabled: busy() }}
          onPress={() => answer({ kind: "none" })}
          hoverStyle={
            busy()
              ? undefined
              : { backgroundColor: nextElevation(c()).cardHover }
          }
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: control.md,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            justifyContent: "center",
            opacity: busy() ? opacity.disabled : 1,
            cursor: busy() ? "default" : "pointer",
          }}
        >
          <NextChromeText>
            <NextText variant="caption" tone="mutedInk">
              {uiText("skip")}
            </NextText>
          </NextChromeText>
        </View>
        <View
          testID={`next-task-question-submit-${props.item.id}`}
          role="button"
          accessibilityLabel={text("nextSend")}
          accessibilityState={{ disabled: !canSubmit() }}
          onPress={submit}
          hoverStyle={canSubmit() ? { opacity: opacity.hover } : undefined}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: control.md,
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            backgroundColor: canSubmit() ? c().button : c().selected,
            justifyContent: "center",
            opacity: canSubmit() ? 1 : opacity.disabled,
            cursor: canSubmit() ? "pointer" : "default",
          }}
        >
          <NextChromeText>
            <NextText
              variant="caption"
              tone={canSubmit() ? "buttonInk" : "muted"}
              weight={weight.strong}
            >
              {text("nextSend")}
            </NextText>
          </NextChromeText>
        </View>
      </View>
    </View>
  );
}

/**
 * Unified Next UI Inline Task Questions shared by both `NextTaskDetailPane` and `DockedTaskDetail`.
 */
export function NextTaskQuestions(props: {
  runs: readonly TaskRunView[];
  variant?: "surface" | "card";
}) {
  const host = useHost();
  const asked = () => questionsOfRuns(host.pending(), props.runs);

  return (
    <If when={asked().length > 0}>
      <View testID="next-task-questions" style={{ gap: space[8] }}>
        <Each of={asked()} key={(item) => item.id}>
          {(item) => <TaskQuestionCard item={item()} variant={props.variant} />}
        </Each>
      </View>
    </If>
  );
}
