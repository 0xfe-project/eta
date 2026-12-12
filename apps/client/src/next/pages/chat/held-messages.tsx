import type {
  AttachmentView,
  ConversationResults,
  MessageView,
} from "@eta/client-contracts";
import type { Outgoing } from "../../../shared/composer-draft";
import type { Delivery } from "../../../shared/outbox";
import { fileSize } from "@eta/client-contracts/composer-draft";
import { effect, keymap, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  attachmentsOf,
  formatWaitingNames,
  heldWokeIds,
} from "../../../shared/outbox";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";

const MAX_NAMES = 3;

type Busy = "pull" | "drop";

function spoken(
  key:
    | "queueLabel"
    | "queuePullBackLabel"
    | "queueDropLabel"
    | "sendFailedLabel"
    | "sendingQueuedLabel",
  text: string,
  files: readonly AttachmentView[],
) {
  const label = uiText(key, { text });
  return files.length
    ? label +
        uiText("queueFiles", {
          files: files.map((file) => file.name).join(uiText("queueSeparator")),
        })
    : label;
}

function AttachmentChips(props: { files: readonly AttachmentView[] }) {
  const c = colors();
  return (
    <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
      <Each of={props.files} key={(file) => file.id}>
        {(file) => (
          <View
            accessibilityLabel={uiText("queueFile", {
              name: file().name,
              size: fileSize(file().size),
            })}
            style={{
              ...row,
              gap: space[4],
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              ...nextElevation(c()).surfaceStyle,
            }}
          >
            <KubaiIcon name="file" sm tone="muted" />
            <NextText variant="caption" tone="muted" lines={1}>
              {`${file().name} · ${fileSize(file().size)}`}
            </NextText>
          </View>
        )}
      </Each>
    </View>
  );
}

/**
 * Next UI queue & outbox bar above the composer:
 * - Held messages waiting on busy agents (`timeline.held`) with Pull back to edit & Delete
 * - Outgoing / failed deliveries (`deliveries`) with waitsFor status, Retry, Edit, and Discard
 */
export function NextHeldMessages(props: {
  messages: MessageView[];
  sending: Delivery[];
  conversationId: string;
  onPullBack: (message: MessageView) => void;
  onRetry: (id: string) => void;
  onEdit: (message: Outgoing) => void;
  onDiscard: (id: string) => void;
  onSettled?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const busy = signal<{ id: string; kind: Busy } | undefined>(undefined);
  const notice = signal("");
  effect(() => {
    if (!notice()) return;
    const timer = setTimeout(() => notice.set(""), 6000);
    return () => clearTimeout(timer);
  });

  const nameOf = (agentId: string) => host.agent(agentId)?.name ?? agentId;
  const formatNames = (ids: readonly string[]) =>
    formatWaitingNames(ids, nameOf, {
      maxNames: MAX_NAMES,
      themLabel: uiText("queueThem"),
      separator: uiText("queueSeparator"),
    });

  const inFlight = new Set<string>();

  async function take(message: MessageView, kind: Busy) {
    if (inFlight.has(message.id)) return;
    inFlight.add(message.id);
    busy.set({ id: message.id, kind });
    notice.set("");
    try {
      const answer = await host.call<ConversationResults["recall"]>(
        "conversations",
        "recall",
        { conversationId: props.conversationId, messageId: message.id },
      );
      if (!answer.recalled) {
        notice.set(
          uiText("queueTaken", { names: formatNames(heldWokeIds(message)) }),
        );
      } else if (kind === "pull") {
        props.onPullBack(message);
      }
    } catch (error) {
      notice.set(
        uiText(kind === "pull" ? "queuePullFailed" : "queueDropFailed", {
          reason: problemText(error),
        }),
      );
    } finally {
      inFlight.delete(message.id);
      busy.set(undefined);
      props.onSettled?.();
    }
  }

  return (
    <If
      when={props.messages.length > 0 || props.sending.length > 0 || notice()}
    >
      <View
        testID="next-held-messages"
        role="list"
        accessibilityLabel={uiText("queueLane")}
        style={{ gap: space[4] }}
      >
        <If when={notice()}>
          <View
            role="alert"
            style={{
              ...row,
              gap: space[8],
              paddingHorizontal: space[12],
              paddingVertical: space[8],
              borderRadius: radius.md,
              backgroundColor: c().warningFill,
            }}
          >
            <KubaiIcon name="warning" sm tone="warningInk" />
            <NextText variant="small" tone="warningInk" style={{ flex: 1 }}>
              {notice()}
            </NextText>
          </View>
        </If>

        <Each of={props.messages} key={(message) => message.id}>
          {(message, index) => {
            const id = message().id;
            const focused = signal(false);
            const mine = () =>
              busy()?.id === id
                ? busy()!.kind
                : (undefined as Busy | undefined);
            const names = () => formatNames(heldWokeIds(message()));
            const files = () => attachmentsOf(message());
            effect(() => {
              if (!focused()) return;
              return keymap.bind(
                {
                  e: () => void take(message(), "pull"),
                  delete: () => void take(message(), "drop"),
                },
                { when: "always" },
              );
            });
            const head = () => {
              const kind = mine();
              const where =
                index() === 0
                  ? uiText("queueWaitsFor", { names: names() })
                  : uiText("queueAfterPrevious");
              const doing =
                kind === "pull"
                  ? ` · ${uiText("queuePulling")}`
                  : kind === "drop"
                    ? ` · ${uiText("queueDropping")}`
                    : "";
              return `${uiText("queueQueued")} · ${where}${doing}`;
            };
            const actionBtn = (
              testID: string,
              label: string,
              a11y: string,
              press: () => void,
            ) => (
              <View
                testID={testID}
                role="button"
                accessibilityLabel={a11y}
                accessibilityState={{ disabled: !!mine() }}
                onPress={() => {
                  if (!mine()) press();
                }}
                hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  opacity: mine() ? opacity.disabled : 1,
                  cursor: mine() ? "default" : "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.medium}
                >
                  {label}
                </NextText>
              </View>
            );
            return (
              <View
                testID={`next-held-item-${id}`}
                focusable
                onFocus={() => focused.set(true)}
                onBlur={() => focused.set(false)}
                accessibilityLabel={spoken(
                  "queueLabel",
                  message().text,
                  files(),
                )}
                accessibilityState={{ busy: !!mine() }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...nextElevation(c()).cardStyle,
                  borderRadius: radius.md,
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                  gap: space[4],
                }}
              >
                <View style={{ ...row, gap: space[8] }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    lines={1}
                    style={{ flex: 1 }}
                  >
                    {head()}
                  </NextText>
                  <If when={props.messages.length > 1 && !mine()}>
                    <NextText variant="caption" tone="faint">
                      {`${index() + 1} / ${props.messages.length}`}
                    </NextText>
                  </If>
                </View>
                <NextText variant="small" tone="ink" lines={2}>
                  {message().text}
                </NextText>
                <If when={files().length > 0}>
                  <AttachmentChips files={files()} />
                </If>
                <View style={{ ...row, gap: space[4] }}>
                  {actionBtn(
                    `next-held-pull-${id}`,
                    uiText("queuePullBack"),
                    spoken("queuePullBackLabel", message().text, files()),
                    () => void take(message(), "pull"),
                  )}
                  <View style={{ flex: 1 }} />
                  {actionBtn(
                    `next-held-drop-${id}`,
                    uiText("queueDrop"),
                    spoken("queueDropLabel", message().text, files()),
                    () => void take(message(), "drop"),
                  )}
                </View>
              </View>
            );
          }}
        </Each>

        <Each of={props.sending} key={(entry) => entry.message.id}>
          {(entry) => {
            const id = entry().message.id;
            const names = () => formatNames(entry().waitsFor);
            const head = () => {
              if (entry().failure) {
                return uiText("sendFailed", { reason: entry().failure! });
              }
              if (entry().landed) {
                return `${uiText("queueQueued")} · ${uiText("queueWaitsFor", { names: names() })}`;
              }
              if (entry().waitsFor.length > 0) {
                return `${uiText("sendingQueued")} · ${uiText("sendingWillQueue", { names: names() })}`;
              }
              return uiText("sendingMessage");
            };
            const actionLink = (
              testID: string,
              label: string,
              press: () => void,
            ) => (
              <View
                testID={testID}
                role="button"
                accessibilityLabel={label}
                onPress={press}
                hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <NextText variant="caption" tone="ink" weight={weight.medium}>
                  {label}
                </NextText>
              </View>
            );
            return (
              <View
                testID={`next-outbox-item-${id}`}
                accessibilityLabel={spoken(
                  entry().failure
                    ? "sendFailedLabel"
                    : entry().landed
                      ? "queueLabel"
                      : "sendingQueuedLabel",
                  entry().message.text,
                  entry().message.attachments,
                )}
                style={{
                  ...nextElevation(c()).cardStyle,
                  borderRadius: radius.md,
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                  gap: space[4],
                  ...(entry().failure
                    ? { backgroundColor: c().redFill }
                    : undefined),
                }}
              >
                <NextText
                  variant="caption"
                  tone={entry().failure ? "red" : "muted"}
                  lines={1}
                >
                  {head()}
                </NextText>
                <View
                  style={{
                    gap: space[4],
                    opacity:
                      entry().failure || entry().landed ? 1 : opacity.muted,
                  }}
                >
                  <NextText variant="small" tone="ink" lines={2}>
                    {entry().message.text}
                  </NextText>
                  <If when={entry().message.attachments.length > 0}>
                    <AttachmentChips files={entry().message.attachments} />
                  </If>
                </View>
                <If when={entry().failure}>
                  <View style={{ ...row, gap: space[4] }}>
                    {actionLink(
                      `next-outbox-retry-${id}`,
                      uiText("retry"),
                      () => props.onRetry(id),
                    )}
                    {actionLink(`next-outbox-edit-${id}`, uiText("edit"), () =>
                      props.onEdit(entry().message),
                    )}
                    {actionLink(
                      `next-outbox-discard-${id}`,
                      uiText("discard"),
                      () => props.onDiscard(id),
                    )}
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}
