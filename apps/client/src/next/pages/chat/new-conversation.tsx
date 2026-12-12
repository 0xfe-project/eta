import type { ConversationResults } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  avatar,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextScroll,
  NextText,
  WinkfoldAvatar,
} from "../../ui";

const modalWidth = 520;
const dialogBodyMaxHeight = 420;

/**
 * The Next UI's "new conversation" dialog: pick a project and one or more agents,
 * then `conversations.create` and open the group it makes.
 */
export function NextNewConversation(props: {
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();

  const agents = () => host.agents().filter((agent) => !agent.systemRole);
  const projects = () =>
    host.projects().filter((p) => p.kind === "project" && !p.archived);

  const projectId = signal<string | undefined>(projects()[0]?.id);
  const chosen = signal<string[]>([]);
  const name = signal("");
  const saving = signal(false);
  const error = signal<string | undefined>(undefined);

  const canCreate = () =>
    !saving() && projectId() !== undefined && chosen().length > 0;

  function toggleAgent(id: string) {
    chosen.update((all) =>
      all.includes(id) ? all.filter((x) => x !== id) : [...all, id],
    );
  }

  async function create() {
    if (!canCreate()) return;
    saving.set(true);
    error.set(undefined);
    try {
      const created = await host.call<ConversationResults["create"]>(
        "conversations",
        "create",
        {
          projectId: projectId()!,
          ...(name().trim() ? { name: name().trim() } : {}),
          agentIds: chosen(),
        },
      );
      props.onOpen(created.conversation.id);
    } catch (failure) {
      error.set(problemText(failure));
    } finally {
      saving.set(false);
    }
  }

  return (
    <Modal
      testID="next-new-conversation-modal"
      title={text("newConversation")}
      width={modalWidth}
      onClose={props.onClose}
      footer={
        <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
          <View
            testID="next-new-conversation-cancel"
            role="button"
            accessibilityLabel={text("nextCancel")}
            onPress={props.onClose}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              ...nextElevation(c()).cardStyle,
              ...row,
              cursor: "pointer",
            }}
          >
            <NextText variant="small" tone="muted" weight={weight.medium}>
              {text("nextCancel")}
            </NextText>
          </View>
          <View
            testID="next-new-conversation-create"
            role="button"
            accessibilityLabel={text("nextCreate")}
            accessibilityState={{ disabled: !canCreate() }}
            onPress={() => void create()}
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              ...row,
              opacity: canCreate() ? 1 : opacity.disabled,
              cursor: canCreate() ? "pointer" : "default",
            }}
          >
            <NextText variant="small" tone="buttonInk" weight={weight.strong}>
              {saving() ? text("nextLoading") : text("nextCreate")}
            </NextText>
          </View>
        </View>
      }
    >
      <NextScroll style={{ maxHeight: dialogBodyMaxHeight }} scrollbar={false}>
        <View style={{ gap: space[12] }}>
          <View style={{ gap: space[4] }}>
            <NextText
              variant="caption"
              tone="faint"
              mono
              weight={weight.strong}
            >
              {text("nextProject").toUpperCase()}
            </NextText>
            <If
              when={projects().length > 0}
              else={
                <NextText variant="small" tone="muted">
                  {text("nextNoProjects")}
                </NextText>
              }
            >
              <View style={{ gap: space[4] }}>
                <Each of={projects()} key={(p) => p.id}>
                  {(project) => {
                    const active = () => projectId() === project().id;
                    return (
                      <View
                        testID={`next-project-${project().id}`}
                        role="button"
                        accessibilityLabel={project().name}
                        accessibilityState={{ selected: active() }}
                        onPress={() => projectId.set(project().id)}
                        hoverStyle={
                          active()
                            ? undefined
                            : { backgroundColor: c().selected }
                        }
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          gap: space[8],
                          paddingVertical: space[8],
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          ...(active()
                            ? nextElevation(c()).cardStyle
                            : nextElevation(c()).surfaceStyle),
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon
                          name="folder"
                          sm
                          tone={active() ? "ink" : "muted"}
                        />
                        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                          <NextText
                            variant="small"
                            tone={active() ? "ink" : "muted"}
                            weight={weight.medium}
                            lines={1}
                          >
                            {project().name}
                          </NextText>
                          <NextText variant="caption" tone="faint" lines={1}>
                            {project().display}
                          </NextText>
                        </View>
                        <View
                          style={{ opacity: active() ? 1 : 0, flexShrink: 0 }}
                        >
                          <KubaiIcon name="check" sm />
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>

          <View style={{ gap: space[4] }}>
            <NextText
              variant="caption"
              tone="faint"
              mono
              weight={weight.strong}
            >
              {text("nextAgents").toUpperCase()}
            </NextText>
            <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
              <Each of={agents()} key={(a) => a.id}>
                {(agent) => {
                  const active = () => chosen().includes(agent().id);
                  return (
                    <View
                      testID={`next-agent-${agent().id}`}
                      role="button"
                      accessibilityLabel={agent().name}
                      accessibilityState={{ selected: active() }}
                      onPress={() => toggleAgent(agent().id)}
                      hoverStyle={
                        active() ? undefined : { backgroundColor: c().selected }
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        paddingVertical: space[2],
                        paddingLeft: space[4],
                        paddingRight: space[8],
                        borderRadius: radius.md,
                        ...(active()
                          ? nextElevation(c()).cardStyle
                          : nextElevation(c()).surfaceStyle),
                        cursor: "pointer",
                      }}
                    >
                      <WinkfoldAvatar
                        seed={agent().id}
                        size={avatar.sm}
                        shape="circle"
                      />
                      <NextText
                        variant="caption"
                        tone={active() ? "ink" : "muted"}
                        weight={weight.medium}
                      >
                        {agent().name}
                      </NextText>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>

          <View style={{ gap: space[4] }}>
            <NextText
              variant="caption"
              tone="faint"
              mono
              weight={weight.strong}
            >
              {text("nextConversationName").toUpperCase()}
            </NextText>
            <Input
              testID="next-new-conversation-name"
              accessibilityLabel={text("nextConversationName")}
              value={name()}
              onChange={({ value }) => name.set(value)}
              placeholder={text("nextConversationName")}
              style={{
                height: control.md,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: nextElevation(c()).input,
                ...(nextElevation(c()).isDark
                  ? {
                      borderWidth: 1,
                      borderColor: nextElevation(c()).cardBorder,
                    }
                  : {}),
                color: c().ink,
                placeholderColor: c().faint,
              }}
            />
          </View>

          <If when={error()}>
            <NextText variant="small" tone="red">
              {error()}
            </NextText>
          </If>
        </View>
      </NextScroll>
    </Modal>
  );
}
