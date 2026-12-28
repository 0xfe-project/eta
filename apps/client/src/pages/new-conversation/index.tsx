import type { Layout } from "../../components";
import { atEntry, back, setQuery } from "@eta/client-contracts";
import { signal, View, windowSize } from "nsh";
import { conversationsApi } from "../../api/domains/conversations";
import { useSubmit } from "../../api/use-submit";
import {
  Button,
  colors,
  dialogWidth,
  grow,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../components";
import { control, space, weight } from "../../components/tokens";
import { localizedText, uiText } from "../../i18n";
import { agentAllowedOnMachine } from "../../services/agent-machine";
import { useHost } from "../../services/host";
import { Callout } from "../../ui";
import { ConversationMembers } from "./conversation-members";
import { DirectoryOptions } from "./directory-options";
import { failureText, placeFailure } from "./place-errors";
import { usePlaceFlow } from "./use-place-flow";

/** The dialog's height off phones; on a phone the sheet keeps one height through both steps. */
const dialogHeight = 560;
// The drag wrapper fits its content, so the panel needs a viewport-based height.
const phoneSheetHeightFraction = 0.828;

/** The footer bar with the step's buttons. */
const footerHeight = { phone: 56, desktop: 52 } as const;

export function NewConversation(props: {
  layout: Layout;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.layout === "phone";
  const picker = usePlaceFlow();
  const {
    flow,
    busy,
    cancelling,
    clone,
    cancelClone,
    directory,
    error,
    kind,
    machineName,
    place,
    typed,
  } = picker;
  const picked = signal<string[] | undefined>(undefined);
  const name = signal("");
  const targetMachineId = () => directory()?.machineId;
  const agentAllowed = (id: string) => {
    const found = host.agent(id);
    return (
      found === undefined ||
      (!found.systemRole && agentAllowedOnMachine(found, targetMachineId()))
    );
  };
  const agents = () => {
    const chosen = picked();
    if (chosen !== undefined) return chosen.filter(agentAllowed);
    return host
      .people()
      .filter((agent) => agentAllowedOnMachine(agent, targetMachineId()))
      .slice(0, 1)
      .map((agent) => agent.id);
  };
  const steward = signal<string | null | undefined>(undefined);
  const currentSteward = () => {
    if (steward() === null) return null;
    const members = agents();
    const chosen = steward();
    if (chosen && members.includes(chosen)) return chosen;
    return members[0];
  };
  const toggleAgent = (id: string) => {
    if (!agentAllowed(id)) return;
    const members = agents();
    const next = members.includes(id)
      ? members.filter((member) => member !== id)
      : [...members, id];
    picked.set(next);
    if (!next.length || (steward() === id && !next.includes(id)))
      steward.set(undefined);
  };
  const creation = useSubmit(conversationsApi.mutations.createInDirectory, {
    errorPolicy: "inline",
  });
  const saving = () => creation.pending();

  function handleBack(): boolean {
    if (clone()) {
      void cancelClone();
      return true;
    }
    if (busy() || saving()) return true;
    error.set(undefined);
    if (directory()) {
      directory.set(undefined);
      return true;
    }
    if (picker.leaveBrowser()) return true;
    if (atEntry(flow()) && flow().pages.at(-1)?.query) {
      flow.update((state) => setQuery(state, ""));
      typed.update((count) => count + 1);
      return true;
    }
    const earlier = back(flow());
    if (!earlier) return false;
    flow.set(earlier);
    return true;
  }

  function updateGroupName(value: string) {
    name.set(value);
    const cur = directory();
    if (cur?.managed && cur.projectId) {
      directory.set({ ...cur, projectId: undefined });
    }
  }

  function start() {
    const choice = directory();
    if (!choice || agents().length === 0 || saving()) return;
    error.set(undefined);
    const trimmedName = name().trim();
    const existing = choice.managed
      ? undefined
      : host
          .projects()
          .find(
            (project) =>
              project.kind === "project" &&
              !project.archived &&
              project.machineId === choice.machineId &&
              (project.id === choice.projectId || project.path === choice.path),
          );
    void creation.run(
      {
        machineId: choice.machineId,
        ...(choice.managed
          ? {
              managed: true,
              ...(trimmedName ? { name: trimmedName } : {}),
            }
          : { path: choice.path }),
        projectId: choice.managed
          ? (choice.projectId ?? undefined)
          : existing?.id,
        onProject: (projectId, resolvedPath) =>
          directory.set({
            ...choice,
            projectId,
            ...(resolvedPath ? { path: resolvedPath } : {}),
          }),
        conversation: () => {
          const currentName = name().trim();
          return {
            agentIds: agents(),
            stewardId: currentSteward(),
            ...(currentName ? { name: currentName } : {}),
          };
        },
      },
      {
        onSuccess: ({ conversationId }) => {
          if (!choice.managed && host.can("places.remember"))
            void place("remember", {
              machineId: choice.machineId,
              path: choice.path,
            }).catch(() => {});
          props.onClose();
          props.onOpen(conversationId);
        },
        onError: (failure) => error.set(placeFailure(failure)),
      },
    );
  }

  const methodStage = () =>
    !directory() && (kind() === "machine" || atEntry(flow()));
  const currentRepo = () => {
    const page = flow().pages.at(-1);
    return page?.kind === "clone-location"
      ? page.repo.nameWithOwner
      : undefined;
  };
  const title = () => {
    if (picker.browsing() && !directory())
      return localizedText("Browse folders", "浏览文件夹");
    if (methodStage() || directory()) return uiText("newConversation");
    return localizedText(
      `Clone ${currentRepo() ?? ""} to`,
      `把 ${currentRepo() ?? ""} 克隆到`,
    );
  };
  const methodEntry = () => methodStage() && flow().pages.length === 1;
  return (
    <Modal
      title={title()}
      phone={phone()}
      sheet={phone()}
      overPhoneNavigation={phone()}
      modalFocus
      stepHeader
      blurBackdrop={props.layout === "desktop"}
      onEscape={handleBack}
      onBeforeClose={() => {
        if (saving()) return false;
        if (clone()) void cancelClone();
        return true;
      }}
      onClose={props.onClose}
      width={dialogWidth.lg}
      height={
        phone()
          ? Math.round(windowSize().height * phoneSheetHeightFraction)
          : dialogHeight
      }
      panelStyle={
        props.layout === "tablet" && windowSize().width >= 960
          ? { position: "absolute", right: 24, bottom: 38 }
          : undefined
      }
    >
      <If when={(methodStage() && !picker.browsing()) || directory()}>
        <View
          style={{
            ...row,
            height: space[40],
            flexShrink: 0,
            paddingHorizontal: phone() ? 0 : space[20],
            marginHorizontal: phone() ? space[16] : 0,
            marginTop: phone() ? space[16] : 0,
            gap: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View style={{ ...row, ...grow, gap: space[8] }}>
            <Label tracking="caps" variant="caption" tone="muted">
              {directory() ? "2/2" : "1/2"}
            </Label>
            <Label variant="small" weight={weight.strong}>
              {directory() ? uiText("members") : uiText("directory")}
            </Label>
          </View>
          <Label variant="small" tone="muted">
            {directory()
              ? localizedText("Last step", "最后一步")
              : localizedText("Next: Members", "下一步：成员")}
          </Label>
          <View style={{ ...row, gap: space[4] }}>
            <View
              style={{
                width: space[8],
                height: space[8],
                backgroundColor: directory() ? c().faint : c().ink,
              }}
            />
            <View
              style={{
                width: space[8],
                height: space[8],
                backgroundColor: directory() ? c().ink : undefined,
                borderWidth: directory() ? 0 : 1,
                borderColor: c().strong,
              }}
            />
          </View>
        </View>
      </If>
      <If
        when={directory()}
        else={
          <DirectoryOptions
            picker={picker}
            layout={props.layout}
            title={title()}
          />
        }
      >
        {(target) => (
          <SmoothScroll style={grow}>
            <ConversationMembers
              directory={target()}
              machineName={machineName()}
              phone={phone()}
              flavor={picker.flavor()}
              name={name()}
              saving={saving()}
              onChangeName={updateGroupName}
              onChangeDirectory={() => void handleBack()}
              agentIds={agents()}
              stewardId={currentSteward()}
              onToggleAgent={toggleAgent}
              onSteward={steward.set}
            />
            <If when={error()}>
              {(failure) => (
                <Callout
                  tone="danger"
                  inline
                  title={failureText(failure())}
                  description={
                    failure().detail && failure().code !== "other"
                      ? failure().detail
                      : undefined
                  }
                />
              )}
            </If>
          </SmoothScroll>
        )}
      </If>
      <If when={!methodEntry() || directory() || picker.browsing()}>
        <View
          style={{
            ...row,
            height: phone() ? footerHeight.phone : footerHeight.desktop,
            justifyContent: "flex-end",
            gap: space[8],
            paddingHorizontal: phone() ? space[16] : space[20],
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <If when={directory()}>
            <Label tone="muted" variant="caption" style={grow}>
              {uiText("selectedMemberCount", { length: agents().length })}
            </Label>
          </If>
          <Button
            label={uiText("back")}
            tone="ghost"
            size={phone() ? control.touch : control.sm}
            disabled={busy() || saving() || cancelling()}
            onPress={() => {
              if (!handleBack()) props.onClose();
            }}
          />
          <If when={picker.browsing() && !directory()}>
            <Button
              label={localizedText("Select this folder", "选择当前文件夹")}
              tone="primary"
              size={phone() ? control.touch : control.sm}
              disabled={!picker.listing() || picker.stale() || !!error()}
              style={phone() ? { paddingHorizontal: space[16] } : undefined}
              onPress={picker.chooseCurrentFolder}
            />
          </If>
          <If when={directory()}>
            <Button
              label={localizedText("Start", "开始")}
              tone="primary"
              size={phone() ? control.touch : control.sm}
              disabled={!agents().length || !host.can("conversations.create")}
              busy={saving()}
              onPress={start}
            />
          </If>
        </View>
      </If>
    </Modal>
  );
}
