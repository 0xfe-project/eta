import type { MachineView } from "@eta/client-contracts";
import type { ChoiceRow } from "../../../shared/new-conversation/place-choices";
import type { DirectoryChoice } from "../../../shared/new-conversation/use-place-flow";
import type { KubaiIconName } from "../../ui/kubai-icon";
import {
  atEntry,
  chooseMachine,
  cloneStanding,
  managedGroupDisplayPath,
  setQuery,
  back as stepFlowBack,
  switchMachine,
  walkUp,
} from "@eta/client-contracts";
import { effect, signal, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { conversationsApi } from "../../../api/domains/conversations";
import { useSubmit } from "../../../api/use-submit";
import { uiText, useText } from "../../../i18n";
import {
  agentAllowedOnMachine,
  onlyOnMachineNote,
} from "../../../services/agent-machine";
import { useHost } from "../../../services/host";
import { createAgentFilters } from "../../../shared/agent-filters";
import {
  failureText,
  placeFailure,
} from "../../../shared/new-conversation/place-errors";
import { usePlaceFlow } from "../../../shared/new-conversation/use-place-flow";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { mixHex } from "../../../shared/palettes";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  nextElevation,
  nextIconHues,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextBottomSheet,
  NextEmptyState,
  NextScroll,
  NextStatusBanner,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { NextAgentFilterBar } from "../agent-filter-bar";

const modalWidth = 560;
const dialogBodyMaxHeight = 460;
const inputTextSize = 14;
const checkBoxSize = 16;
// design-value: iOS sheet row touch height (52px), header height (48px), and phone checkbox (20px)
const phoneRowHeight = 52;
const phoneHeaderHeight = 48;
const phoneCheckBoxSize = 20;

function choiceIconName(entry: ChoiceRow): KubaiIconName {
  if (entry.git && entry.icon === "folder") return "gitBranch";
  if (entry.id === "dock:new") return "folderPlus";
  switch (entry.icon) {
    case "folder":
    case "download":
    case "plus":
    case "check":
    case "monitor":
    case "back":
      return entry.icon;
    default:
      return "folder";
  }
}

/**
 * Full-parity Next UI "New conversation" wizard:
 * - Step 1: switch machine, search recent/repos, browse filesystem + create new folders
 *   (`places.mkdir`), or clone Git repositories (`places.repos` / `places.clone`).
 * - Step 2: pick compatible members on the target machine, assign/clear group steward, name the
 *   group, create any missing project (`projects.create`), and open the conversation.
 */
export function NextNewConversation(props: {
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();
  const text = useText();
  const picker = usePlaceFlow();

  const query = signal("");
  let seenTyped = picker.typed();
  effect(() => {
    const tick = picker.typed();
    if (tick !== seenTyped) {
      seenTyped = tick;
      query.set(picker.page().query);
    }
  });
  const mkdirOpen = signal(false);
  const mkdirName = signal("");
  const fallbackChoice = signal<DirectoryChoice | undefined>(undefined);
  const pickedAgents = signal<string[] | undefined>(undefined);
  const steward = signal<string | null | undefined>(undefined);
  const name = signal("");
  const creation = useSubmit(conversationsApi.mutations.createInDirectory, {
    errorPolicy: "inline",
  });
  const saving = () => creation.pending();

  const memberCandidates = () =>
    host.agents().filter((agent) => !agent.systemRole);
  const memberFilters = createAgentFilters(memberCandidates);

  const hasMachines = () => picker.machines().length > 0;
  const activeChoice = () => picker.directory() ?? fallbackChoice();
  const inStepTwo = () => activeChoice() !== undefined;
  const targetMachineId = () => activeChoice()?.machineId;

  const agentAllowed = (id: string) => {
    const found = host.agent(id);
    return (
      found === undefined || agentAllowedOnMachine(found, targetMachineId())
    );
  };

  const chosenAgents = () => {
    const chosen = pickedAgents();
    if (chosen !== undefined) return chosen.filter(agentAllowed);
    return memberCandidates()
      .filter((agent) => agentAllowedOnMachine(agent, targetMachineId()))
      .slice(0, 1)
      .map((agent) => agent.id);
  };

  const currentSteward = (): string | null | undefined => {
    if (steward() === null) return null;
    const members = chosenAgents();
    const chosen = steward();
    if (chosen && members.includes(chosen)) return chosen;
    return members[0];
  };

  const canCreate = () =>
    !saving() && activeChoice() !== undefined && chosenAgents().length > 0;

  const fallbackProjects = () => {
    const needle = query().trim().toLowerCase();
    return host
      .projects()
      .filter(
        (p) =>
          p.kind === "project" &&
          !p.archived &&
          (!needle ||
            p.name.toLowerCase().includes(needle) ||
            p.display.toLowerCase().includes(needle)),
      );
  };

  function toggleAgent(id: string) {
    if (!agentAllowed(id)) return;
    const current = chosenAgents();
    const next = current.includes(id)
      ? current.filter((x) => x !== id)
      : [...current, id];
    pickedAgents.set(next);
    if (!next.length || (steward() === id && !next.includes(id))) {
      steward.set(undefined);
    }
  }

  function updateSearchQuery(value: string) {
    query.set(value);
    mkdirOpen.set(false);
    picker.error.set(undefined);
    picker.flow.update((state) => setQuery(state, value));
  }

  function selectMachine(machine: MachineView) {
    if (machine.status !== "online") return;
    picker.error.set(undefined);
    mkdirOpen.set(false);
    const kind = picker.kind();
    picker.flow.update((state) =>
      kind === "machine"
        ? chooseMachine(state, machine.id)
        : switchMachine(state, machine.id),
    );
    query.set("");
  }

  function handleBack(): boolean {
    if (picker.clone()) {
      void picker.cancelClone();
      return true;
    }
    if (picker.busy() || saving()) return true;
    picker.error.set(undefined);
    if (mkdirOpen()) {
      mkdirOpen.set(false);
      mkdirName.set("");
      return true;
    }
    if (inStepTwo()) {
      memberFilters.clear();
      picker.directory.set(undefined);
      fallbackChoice.set(undefined);
      return true;
    }
    if (picker.leaveBrowser()) {
      query.set(picker.page().query);
      return true;
    }
    if (atEntry(picker.flow()) && picker.page().query) {
      updateSearchQuery("");
      return true;
    }
    const earlier = stepFlowBack(picker.flow());
    if (!earlier) return false;
    picker.flow.set(earlier);
    query.set(picker.page().query);
    return true;
  }

  async function submitInlineMkdir() {
    const id = picker.machineId();
    const parent = picker.listing();
    const folder = mkdirName().trim();
    if (!id || !parent || !folder || picker.busy()) return;
    await picker.perform(
      () =>
        picker.place("mkdir", {
          machineId: id,
          parent: parent.path,
          name: folder,
        }),
      (created) => {
        mkdirOpen.set(false);
        mkdirName.set("");
        picker.directory.set({ ...created, machineId: id });
      },
    );
  }

  function updateGroupName(value: string) {
    name.set(value);
    const cur = picker.directory();
    if (cur?.managed && cur.projectId) {
      picker.directory.set({ ...cur, projectId: undefined });
    }
  }

  function create() {
    const choice = activeChoice();
    const agents = chosenAgents();
    if (!choice || agents.length === 0 || saving()) return;
    picker.error.set(undefined);
    const trimmedName = name().trim();
    const existing = choice.managed
      ? undefined
      : host
          .projects()
          .find(
            (project) =>
              project.kind === "project" &&
              !project.archived &&
              (project.id === choice.projectId ||
                (project.machineId === choice.machineId &&
                  project.path === choice.path)),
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
        onProject: (projectId, resolvedPath) => {
          if (choice.managed) {
            picker.directory.set({
              ...choice,
              projectId,
              ...(resolvedPath ? { path: resolvedPath } : {}),
            });
          }
        },
        conversation: () => {
          const stewardId = currentSteward();
          const currentName = name().trim();
          return {
            agentIds: agents,
            ...(stewardId !== undefined ? { stewardId } : {}),
            ...(currentName ? { name: currentName } : {}),
          };
        },
      },
      {
        onSuccess: ({ projectId, conversationId }) => {
          if (!choice.managed && host.can("places.remember")) {
            void host
              .call("places", "remember", {
                machineId: choice.machineId,
                path: choice.path,
                projectId,
              })
              .catch(() => undefined);
          }
          props.onOpen(conversationId);
        },
        onError: (failure) => picker.error.set(placeFailure(failure)),
      },
    );
  }

  const managedPreviewPath = () =>
    managedGroupDisplayPath(name(), picker.flavor(), {
      placeholder: "<group>",
    });

  const stepSubtitle = () => {
    const choice = activeChoice();
    if (choice) {
      if (choice.managed) {
        const preview = managedPreviewPath();
        return hasMachines() ? `${preview} · ${picker.machineName()}` : preview;
      }
      const projName =
        choice.name ??
        host.projects().find((p) => p.id === choice.projectId)?.name ??
        choice.display;
      return hasMachines() ? `${projName} · ${picker.machineName()}` : projName;
    }
    if (picker.kind() === "clone-location") {
      const current = picker.page();
      if (current.kind === "clone-location") return current.repo.nameWithOwner;
    }
    return undefined;
  };

  const renderSectionedRows = () => {
    const all = picker.rows();
    const listRows = all.filter((entry) => !entry.docked);
    const dockedRows = all.filter((entry) => entry.docked);
    return { listRows, dockedRows };
  };

  const canBrowseUp = () => {
    const current = picker.listing();
    if (!current) return false;
    return walkUp(current.display, picker.flavor()) !== null;
  };

  const isPathBrowsing = () =>
    picker.mode()?.kind === "path" && picker.listing() !== undefined;

  const canCreateInlineFolder = () =>
    isPathBrowsing() &&
    Boolean(picker.capabilities()?.mkdir) &&
    host.can("places.mkdir");

  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const canStepBack = () =>
    inStepTwo() || picker.browsing() || picker.kind() === "clone-location";

  const canCloseWizard = () => {
    if (saving()) return false;
    if (picker.clone()) {
      void picker.cancelClone();
      return false;
    }
    return true;
  };

  const handleClose = () => {
    if (canCloseWizard()) props.onClose();
  };

  const renderWizardBody = () => (
    <View style={{ ...(isPhone() ? grow : undefined), gap: space[12] }}>
      <If
        when={inStepTwo()}
        else={
          <>
            <If when={hasMachines()}>
              <View
                testID="next-newconv-machines"
                style={{ ...row, flexWrap: "wrap", gap: space[8] }}
              >
                <Each of={picker.machines()} key={(m) => m.id}>
                  {(machine) => {
                    const active = () => picker.machineId() === machine().id;
                    const online = () => machine().status === "online";
                    return (
                      <View
                        testID={`next-newconv-machine-${machine().id}`}
                        role="button"
                        accessibilityLabel={machine().name}
                        accessibilityState={{
                          selected: active(),
                          disabled: !online(),
                        }}
                        onPress={() => selectMachine(machine())}
                        hoverStyle={
                          active() || !online()
                            ? undefined
                            : { backgroundColor: c().selected }
                        }
                        activeStyle={
                          !online() ? undefined : { opacity: opacity.hover }
                        }
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          gap: space[8],
                          height: isPhone() ? control.lg : control.sm,
                          paddingHorizontal: space[12],
                          borderRadius: radius.pill,
                          ...(active() ? el().cardStyle : el().surfaceStyle),
                          opacity: online() ? 1 : opacity.disabled,
                          cursor: online() ? "pointer" : "default",
                        }}
                      >
                        <KubaiIcon
                          name="monitor"
                          sm
                          tone={active() ? "blue" : "muted"}
                        />
                        <NextText
                          variant={isPhone() ? "small" : "caption"}
                          tone={active() ? "ink" : "muted"}
                          weight={weight.medium}
                        >
                          {machine().name}
                        </NextText>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>

            <If
              when={picker.cloneProgress()}
              else={
                <>
                  <If
                    when={
                      !isPathBrowsing() &&
                      picker.kind() === "search" &&
                      picker.mode()?.kind !== "machine" &&
                      picker.canChooseManaged()
                    }
                  >
                    <View
                      testID="next-newconv-managed"
                      role="button"
                      focusable
                      accessibilityLabel={uiText("newConvManagedTitle")}
                      onPress={() => picker.chooseManaged()}
                      hoverStyle={{ backgroundColor: el().cardHover }}
                      activeStyle={{
                        backgroundColor: el().cardActive,
                        opacity: opacity.hover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[12],
                        paddingVertical: isPhone() ? space[12] : space[8],
                        paddingHorizontal: space[12],
                        borderRadius: isPhone() ? radius.lg : radius.md,
                        borderCurve: "continuous",
                        ...el().cardStyle,
                        cursor: "pointer",
                      }}
                    >
                      <View
                        style={{
                          width: isPhone() ? control.lg : control.md,
                          height: isPhone() ? control.lg : control.md,
                          borderRadius: radius.md,
                          borderCurve: "continuous",
                          backgroundColor: mixHex(
                            nextIconHues(el().isDark).violet,
                            el().card,
                            0.12,
                          ),
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <KubaiIcon
                          name="sparkles"
                          sm
                          color={nextIconHues(el().isDark).violet}
                        />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <NextText
                          variant={isPhone() ? "body" : "small"}
                          tone="ink"
                          weight={weight.medium}
                          lines={1}
                        >
                          {uiText("newConvManagedTitle")}
                        </NextText>
                        <NextText variant="caption" tone="muted" mono lines={1}>
                          {uiText("newConvManagedDesc", {
                            machine: picker.machineName(),
                            path: managedGroupDisplayPath("", picker.flavor(), {
                              placeholder: "<group>",
                            }),
                          })}
                        </NextText>
                      </View>
                      <KubaiIcon name="right" sm tone="faint" />
                    </View>
                  </If>

                  <View
                    style={{
                      ...row,
                      gap: space[8],
                      height: isPhone() ? control.touch : control.lg,
                      paddingHorizontal: space[12],
                      borderRadius: isPhone() ? radius.lg : radius.md,
                      borderCurve: "continuous",
                      backgroundColor: nextElevation(c()).input,
                      borderWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    <KubaiIcon name="search" sm tone="muted" />
                    <Input
                      testID="next-newconv-search"
                      accessibilityLabel={uiText("searchDirectories")}
                      value={query()}
                      onChange={({ value }) => updateSearchQuery(value)}
                      placeholder={uiText("newConvPlaceholder")}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontFamily: fontFamily(fonts().interface, nextSansFont),
                        fontSize: inputTextSize,
                        color: c().ink,
                        placeholderColor: c().faint,
                        caretColor: c().ink,
                      }}
                    />
                  </View>

                  <If when={isPathBrowsing()}>
                    <View
                      style={{
                        ...(isPhone()
                          ? { gap: space[8] }
                          : {
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                            }),
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        borderCurve: "continuous",
                        ...nextElevation(c()).surfaceStyle,
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        mono
                        lines={1}
                        style={{ flex: isPhone() ? undefined : 1, minWidth: 0 }}
                      >
                        {picker.listing()?.display ?? ""}
                      </NextText>
                      <View
                        style={{
                          ...row,
                          flexWrap: isPhone() ? "wrap" : "nowrap",
                          gap: space[8],
                          flexShrink: 0,
                        }}
                      >
                        <If when={canBrowseUp()}>
                          <View
                            testID="next-newconv-up"
                            role="button"
                            accessibilityLabel={uiText("newConvUpOneLevel")}
                            onPress={() => {
                              const cur = picker.listing();
                              const up = cur
                                ? walkUp(cur.display, picker.flavor())
                                : null;
                              if (up) updateSearchQuery(up);
                            }}
                            hoverStyle={{ backgroundColor: el().cardHover }}
                            activeStyle={{
                              backgroundColor: el().cardHover,
                              opacity: opacity.hover,
                            }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              height: isPhone() ? control.lg : control.sm,
                              paddingHorizontal: isPhone()
                                ? space[12]
                                : space[8],
                              borderRadius: radius.md,
                              ...el().cardStyle,
                              ...row,
                              gap: space[4],
                              cursor: "pointer",
                            }}
                          >
                            <KubaiIcon name="back" sm tone="muted" />
                            <NextText variant="caption" tone="mutedInk">
                              {uiText("newConvUpOneLevel")}
                            </NextText>
                          </View>
                        </If>
                        <If when={canCreateInlineFolder()}>
                          <View
                            testID="next-newconv-mkdir-toggle"
                            role="button"
                            accessibilityLabel={uiText("newConvCreateFolder")}
                            onPress={() => {
                              mkdirOpen.update((v) => !v);
                              mkdirName.set("");
                            }}
                            hoverStyle={{ backgroundColor: el().cardHover }}
                            activeStyle={{
                              backgroundColor: el().cardHover,
                              opacity: opacity.hover,
                            }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              height: isPhone() ? control.lg : control.sm,
                              paddingHorizontal: isPhone()
                                ? space[12]
                                : space[8],
                              borderRadius: radius.md,
                              ...el().cardStyle,
                              ...row,
                              gap: space[4],
                              cursor: "pointer",
                            }}
                          >
                            <KubaiIcon name="folderPlus" sm tone="ink" />
                            <NextText variant="caption" tone="ink">
                              {uiText("newConvCreateFolder")}
                            </NextText>
                          </View>
                        </If>
                        <If when={picker.kind() !== "clone-location"}>
                          <View
                            testID="next-newconv-use-dir"
                            role="button"
                            accessibilityLabel={uiText("useThisDirectory")}
                            onPress={() => picker.chooseCurrentFolder()}
                            hoverStyle={{ opacity: opacity.hover }}
                            activeStyle={{ opacity: opacity.muted }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              height: isPhone() ? control.lg : control.sm,
                              paddingHorizontal: space[12],
                              borderRadius: radius.md,
                              backgroundColor: c().button,
                              ...row,
                              cursor: "pointer",
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="buttonInk"
                              weight={weight.strong}
                            >
                              {uiText("useThisDirectory")}
                            </NextText>
                          </View>
                        </If>
                      </View>
                    </View>
                  </If>

                  <If when={mkdirOpen() && isPathBrowsing()}>
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        padding: space[8],
                        borderRadius: radius.md,
                        borderCurve: "continuous",
                        ...nextElevation(c()).cardStyle,
                      }}
                    >
                      <Input
                        testID="next-newconv-mkdir-input"
                        accessibilityLabel={uiText("newConvCreateFolder")}
                        value={mkdirName()}
                        onChange={({ value }) => mkdirName.set(value)}
                        onSubmit={() => void submitInlineMkdir()}
                        autoFocus
                        placeholder={uiText("newConvFolderNamePlaceholder")}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: isPhone() ? control.lg : control.sm,
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          backgroundColor: nextElevation(c()).input,
                          borderWidth: 1,
                          borderColor: c().border,
                          fontFamily: fontFamily(
                            fonts().interface,
                            nextSansFont,
                          ),
                          fontSize: inputTextSize,
                          color: c().ink,
                          placeholderColor: c().faint,
                          caretColor: c().ink,
                        }}
                      />
                      <View
                        testID="next-newconv-mkdir-submit"
                        role="button"
                        accessibilityLabel={text("nextCreate")}
                        accessibilityState={{
                          disabled: !mkdirName().trim() || picker.busy(),
                        }}
                        onPress={() => void submitInlineMkdir()}
                        hoverStyle={
                          mkdirName().trim() && !picker.busy()
                            ? { opacity: opacity.hover }
                            : undefined
                        }
                        activeStyle={
                          mkdirName().trim() && !picker.busy()
                            ? { opacity: opacity.muted }
                            : undefined
                        }
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          height: isPhone() ? control.lg : control.sm,
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          backgroundColor: c().button,
                          ...row,
                          opacity:
                            mkdirName().trim() && !picker.busy()
                              ? 1
                              : opacity.disabled,
                          cursor:
                            mkdirName().trim() && !picker.busy()
                              ? "pointer"
                              : "default",
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone="buttonInk"
                          weight={weight.strong}
                        >
                          {text("nextCreate")}
                        </NextText>
                      </View>
                    </View>
                  </If>

                  <NextScroll
                    style={
                      isPhone() ? grow : { maxHeight: dialogBodyMaxHeight }
                    }
                    scrollbar={false}
                  >
                    <If
                      when={hasMachines()}
                      else={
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
                            when={fallbackProjects().length > 0}
                            else={
                              <NextText variant="small" tone="muted">
                                {text("nextNoProjects")}
                              </NextText>
                            }
                          >
                            <View
                              style={{ gap: isPhone() ? space[8] : space[4] }}
                            >
                              <Each of={fallbackProjects()} key={(p) => p.id}>
                                {(project) => (
                                  <View
                                    testID={`next-project-${project().id}`}
                                    role="button"
                                    accessibilityLabel={project().name}
                                    onPress={() =>
                                      fallbackChoice.set({
                                        machineId: project().machineId,
                                        path: project().path,
                                        display: project().display,
                                        projectId: project().id,
                                        name: project().name,
                                      })
                                    }
                                    hoverStyle={{
                                      backgroundColor: c().selected,
                                    }}
                                    activeStyle={{
                                      backgroundColor: c().selected,
                                      opacity: opacity.hover,
                                    }}
                                    focusVisibleStyle={focusRing(c())}
                                    style={{
                                      ...row,
                                      gap: space[12],
                                      minHeight: isPhone()
                                        ? phoneRowHeight
                                        : undefined,
                                      paddingVertical: isPhone()
                                        ? space[12]
                                        : space[8],
                                      paddingHorizontal: space[12],
                                      borderRadius: isPhone()
                                        ? radius.lg
                                        : radius.md,
                                      borderCurve: "continuous",
                                      ...nextElevation(c()).surfaceStyle,
                                      cursor: "pointer",
                                    }}
                                  >
                                    <KubaiIcon name="folder" sm tone="muted" />
                                    <View
                                      style={{
                                        flex: 1,
                                        minWidth: 0,
                                        gap: space[2],
                                      }}
                                    >
                                      <NextText
                                        variant={isPhone() ? "body" : "small"}
                                        tone="ink"
                                        weight={weight.medium}
                                        lines={1}
                                      >
                                        {project().name}
                                      </NextText>
                                      <NextText
                                        variant="caption"
                                        tone="faint"
                                        lines={1}
                                      >
                                        {project().display}
                                      </NextText>
                                    </View>
                                    <KubaiIcon name="right" sm tone="muted" />
                                  </View>
                                )}
                              </Each>
                            </View>
                          </If>
                        </View>
                      }
                    >
                      <View style={{ gap: isPhone() ? space[8] : space[4] }}>
                        <Each
                          of={renderSectionedRows().listRows}
                          key={(entry) => `${entry.section ?? ""}:${entry.id}`}
                        >
                          {(entry) => (
                            <>
                              <If when={entry().section}>
                                {(heading) => (
                                  <NextText
                                    variant="caption"
                                    tone="faint"
                                    mono
                                    weight={weight.strong}
                                    style={{ marginTop: space[8] }}
                                  >
                                    {heading().toUpperCase()}
                                  </NextText>
                                )}
                              </If>
                              <View
                                style={{
                                  ...row,
                                  gap: space[8],
                                  minHeight: isPhone()
                                    ? phoneRowHeight
                                    : undefined,
                                  paddingVertical: isPhone()
                                    ? space[8]
                                    : space[4],
                                  paddingHorizontal: isPhone()
                                    ? space[12]
                                    : space[8],
                                  borderRadius: isPhone()
                                    ? radius.lg
                                    : radius.md,
                                  borderCurve: "continuous",
                                  ...nextElevation(c()).surfaceStyle,
                                  opacity: entry().disabled
                                    ? opacity.disabled
                                    : 1,
                                }}
                              >
                                <View
                                  testID={
                                    entry().projectId
                                      ? `next-project-${entry().projectId}`
                                      : `next-place-${entry().id}`
                                  }
                                  role="button"
                                  accessibilityLabel={entry().label}
                                  accessibilityState={{
                                    disabled: entry().disabled,
                                  }}
                                  onPress={() => {
                                    picker.select(entry());
                                    query.set(picker.page().query);
                                  }}
                                  hoverStyle={
                                    entry().disabled
                                      ? undefined
                                      : { backgroundColor: c().selected }
                                  }
                                  activeStyle={
                                    entry().disabled
                                      ? undefined
                                      : {
                                          backgroundColor: c().selected,
                                          opacity: opacity.hover,
                                        }
                                  }
                                  focusVisibleStyle={focusRing(c())}
                                  style={{
                                    ...row,
                                    flex: 1,
                                    minWidth: 0,
                                    gap: isPhone() ? space[12] : space[8],
                                    paddingVertical: space[4],
                                    paddingHorizontal: space[4],
                                    borderRadius: radius.sm,
                                    cursor: entry().disabled
                                      ? "default"
                                      : "pointer",
                                  }}
                                >
                                  <KubaiIcon
                                    name={choiceIconName(entry())}
                                    sm
                                    tone="muted"
                                  />
                                  <View
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      gap: space[2],
                                    }}
                                  >
                                    <NextText
                                      variant={isPhone() ? "body" : "small"}
                                      tone="ink"
                                      weight={weight.medium}
                                      lines={1}
                                    >
                                      {entry().label}
                                    </NextText>
                                    <If when={entry().detail}>
                                      {(detail) => (
                                        <NextText
                                          variant="caption"
                                          tone="faint"
                                          lines={1}
                                        >
                                          {detail()}
                                        </NextText>
                                      )}
                                    </If>
                                  </View>
                                </View>
                                <If when={entry().project}>
                                  {(badge) => (
                                    <View
                                      style={{
                                        paddingHorizontal: space[8],
                                        paddingVertical: space[2],
                                        borderRadius: radius.sm,
                                        backgroundColor: c().selected,
                                        flexShrink: 0,
                                      }}
                                    >
                                      <NextText variant="caption" tone="muted">
                                        {badge()}
                                      </NextText>
                                    </View>
                                  )}
                                </If>
                                <If when={entry().choose}>
                                  {(chooseFn) => (
                                    <View
                                      role="button"
                                      accessibilityLabel={entry().action}
                                      onPress={() => chooseFn()()}
                                      hoverStyle={{
                                        backgroundColor: el().cardHover,
                                      }}
                                      activeStyle={{
                                        backgroundColor: el().cardHover,
                                        opacity: opacity.hover,
                                      }}
                                      focusVisibleStyle={focusRing(c())}
                                      style={{
                                        paddingHorizontal: isPhone()
                                          ? space[12]
                                          : space[8],
                                        paddingVertical: isPhone()
                                          ? space[8]
                                          : space[4],
                                        borderRadius: radius.md,
                                        ...el().cardStyle,
                                        flexShrink: 0,
                                        cursor: "pointer",
                                      }}
                                    >
                                      <NextText
                                        variant="caption"
                                        tone="ink"
                                        weight={weight.medium}
                                      >
                                        {text("nextOpen")}
                                      </NextText>
                                    </View>
                                  )}
                                </If>
                              </View>
                            </>
                          )}
                        </Each>
                      </View>
                    </If>
                  </NextScroll>

                  <If
                    when={
                      hasMachines() &&
                      renderSectionedRows().dockedRows.length > 0
                    }
                  >
                    <View
                      testID="next-newconv-docked"
                      style={{
                        ...row,
                        flexWrap: "wrap",
                        gap: space[8],
                        paddingTop: space[8],
                        borderTopWidth: isPhone() ? 0 : 1,
                        borderColor: c().border,
                      }}
                    >
                      <Each
                        of={renderSectionedRows().dockedRows}
                        key={(entry) => entry.id}
                      >
                        {(entry) => (
                          <View
                            testID={`next-newconv-${entry().id.replace(":", "-")}`}
                            role="button"
                            accessibilityLabel={entry().label}
                            accessibilityState={{
                              disabled: entry().disabled,
                            }}
                            onPress={() => {
                              picker.select(entry());
                              query.set(picker.page().query);
                            }}
                            hoverStyle={
                              entry().disabled
                                ? undefined
                                : { backgroundColor: el().cardHover }
                            }
                            activeStyle={
                              entry().disabled
                                ? undefined
                                : {
                                    backgroundColor: el().cardHover,
                                    opacity: opacity.hover,
                                  }
                            }
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              ...row,
                              gap: space[8],
                              height: isPhone() ? control.lg : control.md,
                              paddingHorizontal: space[12],
                              borderRadius: isPhone() ? radius.lg : radius.md,
                              borderCurve: "continuous",
                              ...el().cardStyle,
                              opacity: entry().disabled ? opacity.disabled : 1,
                              cursor: entry().disabled ? "default" : "pointer",
                            }}
                          >
                            <KubaiIcon
                              name={choiceIconName(entry())}
                              sm
                              tone="muted"
                            />
                            <NextText
                              variant={isPhone() ? "small" : "caption"}
                              tone="ink"
                              weight={weight.medium}
                            >
                              {entry().label}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </>
              }
            >
              {(progress) => (
                <View
                  testID="next-newconv-clone-progress"
                  style={{
                    padding: space[16],
                    borderRadius: radius.md,
                    borderCurve: "continuous",
                    ...nextElevation(c()).surfaceStyle,
                    gap: space[12],
                  }}
                >
                  <View style={{ ...row, gap: space[8] }}>
                    <KubaiIcon name="loader" sm tone="blue" />
                    <NextText
                      variant="small"
                      weight={weight.strong}
                      style={{ flex: 1, minWidth: 0 }}
                      lines={1}
                    >
                      {uiText("newConvCloneStatus", {
                        name: progress().target.display,
                      })}
                    </NextText>
                  </View>
                  <If when={progress().progress}>
                    {() => {
                      const standing = cloneStanding(progress().progress);
                      return (
                        <NextText variant="caption" tone="muted" mono tabular>
                          {standing.percent !== null
                            ? `${progress().repo} · ${standing.percent}%`
                            : progress().repo}
                        </NextText>
                      );
                    }}
                  </If>
                  <View style={{ ...row, justifyContent: "flex-end" }}>
                    <View
                      testID="next-newconv-cancel-clone"
                      role="button"
                      accessibilityLabel={uiText("newConvCancelClone")}
                      accessibilityState={{ disabled: picker.cancelling() }}
                      onPress={() => void picker.cancelClone()}
                      hoverStyle={
                        picker.cancelling()
                          ? undefined
                          : { backgroundColor: el().cardHover }
                      }
                      activeStyle={
                        picker.cancelling()
                          ? undefined
                          : {
                              backgroundColor: el().cardHover,
                              opacity: opacity.hover,
                            }
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        height: isPhone() ? control.lg : control.sm,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        ...el().cardStyle,
                        ...row,
                        opacity: picker.cancelling() ? opacity.disabled : 1,
                        cursor: picker.cancelling() ? "default" : "pointer",
                      }}
                    >
                      <NextText variant="caption" tone="red">
                        {uiText("newConvCancelClone")}
                      </NextText>
                    </View>
                  </View>
                </View>
              )}
            </If>
          </>
        }
      >
        <NextScroll
          style={isPhone() ? grow : { maxHeight: dialogBodyMaxHeight }}
          scrollbar={false}
        >
          <View style={{ gap: space[16] }}>
            <View
              testID="next-newconv-workspace-summary"
              style={{
                ...row,
                gap: space[12],
                paddingVertical: space[12],
                paddingHorizontal: space[12],
                borderRadius: isPhone() ? radius.lg : radius.md,
                borderCurve: "continuous",
                ...nextElevation(c()).surfaceStyle,
              }}
            >
              <If
                when={activeChoice()?.managed}
                else={<KubaiIcon name="folder" sm tone="ink" />}
              >
                <View
                  style={{
                    width: isPhone() ? control.lg : control.md,
                    height: isPhone() ? control.lg : control.md,
                    borderRadius: radius.md,
                    borderCurve: "continuous",
                    backgroundColor: mixHex(
                      nextIconHues(el().isDark).violet,
                      el().card,
                      0.12,
                    ),
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <KubaiIcon
                    name="sparkles"
                    sm
                    color={nextIconHues(el().isDark).violet}
                  />
                </View>
              </If>
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <NextText variant="small" weight={weight.strong} lines={1}>
                  {activeChoice()?.managed
                    ? uiText("newConvManagedActiveTitle")
                    : (activeChoice()?.name ?? activeChoice()?.display ?? "")}
                </NextText>
                <NextText
                  testID="next-newconv-workspace-path"
                  variant="caption"
                  tone="faint"
                  mono
                  lines={1}
                >
                  {(() => {
                    const display = activeChoice()?.managed
                      ? managedPreviewPath()
                      : (activeChoice()?.display ?? "");
                    return hasMachines()
                      ? `${display} · ${picker.machineName()}`
                      : display;
                  })()}
                </NextText>
              </View>
              <View
                testID="next-newconv-change-workspace"
                role="button"
                focusable
                accessibilityLabel={uiText("newConvChangeWorkspace")}
                accessibilityState={{ disabled: saving() }}
                onPress={() => {
                  if (!saving()) void handleBack();
                }}
                hoverStyle={
                  saving() ? undefined : { backgroundColor: el().cardHover }
                }
                activeStyle={
                  saving()
                    ? undefined
                    : {
                        backgroundColor: el().cardActive,
                        opacity: opacity.hover,
                      }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  height: isPhone() ? control.md : control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.sm,
                  ...el().cardStyle,
                  ...row,
                  flexShrink: 0,
                  opacity: saving() ? opacity.disabled : 1,
                  cursor: saving() ? "default" : "pointer",
                }}
              >
                <NextText variant="caption" tone="muted" weight={weight.medium}>
                  {uiText("newConvChangeWorkspace")}
                </NextText>
              </View>
            </View>

            <View style={{ gap: space[4] }}>
              <NextText
                variant="caption"
                tone="faint"
                mono
                weight={weight.strong}
              >
                {uiText("groupName").toUpperCase()}
              </NextText>
              <Input
                testID="next-newconv-name"
                accessibilityLabel={uiText("groupName")}
                value={name()}
                onChange={({ value }) => updateGroupName(value)}
                onSubmit={create}
                autoFocus={Boolean(activeChoice()?.managed && !isPhone())}
                placeholder={uiText("groupName")}
                style={{
                  height: isPhone() ? control.touch : control.lg,
                  paddingHorizontal: space[12],
                  borderRadius: isPhone() ? radius.lg : radius.md,
                  borderCurve: "continuous",
                  backgroundColor: nextElevation(c()).input,
                  borderWidth: 1,
                  borderColor: c().border,
                  fontFamily: fontFamily(fonts().interface, nextSansFont),
                  fontSize: inputTextSize,
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                }}
              />
            </View>

            <View style={{ gap: space[8] }}>
              <View style={{ gap: space[2] }}>
                <NextText
                  variant="caption"
                  tone="faint"
                  mono
                  weight={weight.strong}
                >
                  {uiText("members").toUpperCase()}
                </NextText>
                <NextText variant="caption" tone="muted">
                  {uiText("newConvMembersPrompt")}
                </NextText>
              </View>
              <If
                when={memberCandidates().length > 0}
                else={
                  <NextText variant="small" tone="muted">
                    {uiText("createAnAgentFirstInSettings")}
                  </NextText>
                }
              >
                <NextAgentFilterBar filters={memberFilters} />
                <If when={memberFilters.matches().length === 0}>
                  <NextEmptyState
                    size="row"
                    loading={null}
                    empty={{ title: uiText("agentFilterNoMatches") }}
                    announce
                  />
                </If>
                <View style={{ gap: isPhone() ? space[8] : space[4] }}>
                  <Each of={memberFilters.matches()} key={(a) => a.id}>
                    {(agent) => {
                      const machinesList = () =>
                        host.list<MachineView>("machines");
                      const machineNote = () =>
                        onlyOnMachineNote(
                          agent(),
                          targetMachineId(),
                          machinesList(),
                        );
                      const disabled = () => machineNote() !== undefined;
                      const active = () =>
                        !disabled() && chosenAgents().includes(agent().id);
                      const isSteward = () =>
                        active() && currentSteward() === agent().id;
                      const boxSize = () =>
                        isPhone() ? phoneCheckBoxSize : checkBoxSize;
                      return (
                        <View
                          style={{
                            ...row,
                            gap: space[8],
                            minHeight: isPhone() ? phoneRowHeight : undefined,
                            paddingVertical: isPhone() ? space[8] : space[4],
                            paddingHorizontal: isPhone() ? space[12] : space[8],
                            borderRadius: isPhone() ? radius.lg : radius.md,
                            borderCurve: "continuous",
                            ...(active()
                              ? nextElevation(c()).cardStyle
                              : nextElevation(c()).surfaceStyle),
                            opacity: disabled() ? opacity.disabled : 1,
                          }}
                        >
                          <View
                            testID={`next-agent-${agent().id}`}
                            role="button"
                            accessibilityLabel={agent().name}
                            accessibilityState={{
                              selected: active(),
                              disabled: disabled(),
                            }}
                            onPress={() => toggleAgent(agent().id)}
                            hoverStyle={
                              disabled() || active()
                                ? undefined
                                : { backgroundColor: c().selected }
                            }
                            activeStyle={
                              disabled()
                                ? undefined
                                : { opacity: opacity.hover }
                            }
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              ...row,
                              flex: 1,
                              minWidth: 0,
                              gap: isPhone() ? space[12] : space[8],
                              paddingVertical: space[4],
                              paddingHorizontal: space[4],
                              borderRadius: radius.sm,
                              cursor: disabled() ? "default" : "pointer",
                            }}
                          >
                            <View
                              style={{
                                width: boxSize(),
                                height: boxSize(),
                                borderRadius: isPhone() ? radius.md : radius.sm,
                                borderCurve: "continuous",
                                borderWidth: 1,
                                borderColor: active() ? c().blue : c().strong,
                                backgroundColor: active()
                                  ? c().blue
                                  : "transparent",
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                              }}
                            >
                              <If when={active()}>
                                <KubaiIcon name="check" sm tone="buttonInk" />
                              </If>
                            </View>
                            <WinkfoldAvatar
                              id={agent().id}
                              size={isPhone() ? avatar.md : avatar.sm}
                            />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <NextText
                                variant={isPhone() ? "body" : "small"}
                                tone={active() ? "ink" : "muted"}
                                weight={weight.medium}
                                lines={1}
                              >
                                {agent().name}
                              </NextText>
                              <If when={machineNote()}>
                                {(note) => (
                                  <NextText
                                    variant="caption"
                                    tone="faint"
                                    lines={1}
                                  >
                                    {note()}
                                  </NextText>
                                )}
                              </If>
                            </View>
                          </View>
                          <If when={active()}>
                            <View
                              testID={`next-steward-${agent().id}`}
                              role="button"
                              accessibilityLabel={
                                isSteward()
                                  ? uiText("steward2")
                                  : uiText("makeSteward")
                              }
                              accessibilityState={{ selected: isSteward() }}
                              onPress={() =>
                                steward.set(isSteward() ? null : agent().id)
                              }
                              hoverStyle={{ backgroundColor: c().selected }}
                              activeStyle={{ opacity: opacity.hover }}
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                height: isPhone() ? control.md : control.sm,
                                paddingHorizontal: isPhone()
                                  ? space[12]
                                  : space[8],
                                borderRadius: isPhone()
                                  ? radius.pill
                                  : radius.md,
                                backgroundColor: isSteward()
                                  ? c().blueFill
                                  : "transparent",
                                borderWidth: border.hair,
                                borderColor: isSteward()
                                  ? "transparent"
                                  : c().border,
                                ...row,
                                flexShrink: 0,
                                cursor: "pointer",
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone={isSteward() ? "blue" : "muted"}
                                weight={
                                  isSteward() ? weight.strong : weight.regular
                                }
                              >
                                {isSteward()
                                  ? uiText("steward2")
                                  : uiText("makeSteward")}
                              </NextText>
                            </View>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </View>
          </View>
        </NextScroll>
      </If>

      <If when={picker.error()}>
        {(failure) => (
          <NextStatusBanner
            tone="danger"
            role="alert"
            compact
            message={failureText(failure())}
          />
        )}
      </If>
    </View>
  );

  return (
    <If
      when={isPhone()}
      else={
        <Modal
          testID="next-new-conversation-modal"
          title={text("newConversation")}
          subtitle={stepSubtitle()}
          width={modalWidth}
          onEscape={handleBack}
          onBeforeClose={canCloseWizard}
          onClose={props.onClose}
          footer={
            <View
              style={{ ...row, justifyContent: "space-between", gap: space[8] }}
            >
              <View style={{ ...row, gap: space[8] }}>
                <If when={canStepBack()}>
                  <View
                    testID="next-newconv-step-back"
                    role="button"
                    accessibilityLabel={text("back")}
                    onPress={() => void handleBack()}
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    activeStyle={{
                      backgroundColor: el().cardHover,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      ...el().cardStyle,
                      ...row,
                      gap: space[4],
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="back" sm tone="muted" />
                    <NextText
                      variant="small"
                      tone="muted"
                      weight={weight.medium}
                    >
                      {text("back")}
                    </NextText>
                  </View>
                </If>
                <If when={inStepTwo()}>
                  <NextText variant="caption" tone="muted">
                    {uiText("selectedMemberCount", {
                      length: chosenAgents().length,
                    })}
                  </NextText>
                </If>
              </View>
              <View style={{ ...row, gap: space[8] }}>
                <View
                  testID="next-new-conversation-cancel"
                  role="button"
                  accessibilityLabel={text("nextCancel")}
                  onPress={handleClose}
                  hoverStyle={{ backgroundColor: el().cardHover }}
                  activeStyle={{
                    backgroundColor: el().cardHover,
                    opacity: opacity.hover,
                  }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...el().cardStyle,
                    ...row,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="small" tone="muted" weight={weight.medium}>
                    {text("nextCancel")}
                  </NextText>
                </View>
                <If when={inStepTwo()}>
                  <View
                    testID="next-new-conversation-create"
                    role="button"
                    accessibilityLabel={text("nextCreate")}
                    accessibilityState={{ disabled: !canCreate() }}
                    onPress={create}
                    hoverStyle={
                      canCreate() ? { opacity: opacity.hover } : undefined
                    }
                    activeStyle={
                      canCreate() ? { opacity: opacity.muted } : undefined
                    }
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
                    <NextText
                      variant="small"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      {saving() ? text("nextLoading") : text("nextCreate")}
                    </NextText>
                  </View>
                </If>
              </View>
            </View>
          }
        >
          {renderWizardBody()}
        </Modal>
      }
    >
      <NextBottomSheet
        testID="next-new-conversation-modal"
        accessibilityLabel={text("newConversation")}
        dismissible={!saving()}
        onEscape={handleBack}
        onClose={props.onClose}
        onBeforeClose={canCloseWizard}
        detents={[{ fraction: 0.72 }, { fraction: 0.92 }]}
        defaultDetent={{ fraction: 0.92 }}
        footer={
          inStepTwo() ? (
            <View
              style={{
                paddingHorizontal: space[16],
                paddingTop: space[12],
                paddingBottom: space[12],
                gap: space[4],
                borderTopWidth: border.hair,
                borderColor: c().border,
              }}
            >
              <NextText variant="caption" tone="muted">
                {uiText("selectedMemberCount", {
                  length: chosenAgents().length,
                })}
              </NextText>
              <View
                testID="next-new-conversation-create"
                role="button"
                focusable
                accessibilityLabel={text("nextCreate")}
                accessibilityState={{ disabled: !canCreate() }}
                onPress={create}
                hoverStyle={
                  canCreate() ? { opacity: opacity.hover } : undefined
                }
                activeStyle={
                  canCreate() ? { opacity: opacity.muted } : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  height: control.touch,
                  borderRadius: radius.lg,
                  borderCurve: "continuous",
                  backgroundColor: c().button,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  opacity: canCreate() ? 1 : opacity.disabled,
                  cursor: canCreate() ? "pointer" : "default",
                }}
              >
                <NextText
                  variant="body"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {saving() ? text("nextLoading") : text("nextCreate")}
                </NextText>
              </View>
            </View>
          ) : undefined
        }
      >
        {(close) => (
          <View
            style={{
              ...grow,
              paddingHorizontal: space[16],
              paddingBottom: inStepTwo() ? space[8] : space[16],
              gap: space[12],
            }}
          >
            {/* iOS Sheet Navigation Bar */}
            <View
              style={{
                ...row,
                height: phoneHeaderHeight,
                justifyContent: "space-between",
                alignItems: "center",
                gap: space[8],
                flexShrink: 0,
              }}
            >
              <If
                when={canStepBack()}
                else={
                  <View
                    testID="next-new-conversation-cancel"
                    role="button"
                    focusable
                    accessibilityLabel={text("nextCancel")}
                    onPress={close}
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    activeStyle={{
                      backgroundColor: c().selectedSoft,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      height: control.touch,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      cursor: "pointer",
                    }}
                  >
                    <NextText
                      variant="small"
                      tone="muted"
                      weight={weight.medium}
                    >
                      {text("nextCancel")}
                    </NextText>
                  </View>
                }
              >
                <View
                  testID="next-newconv-step-back"
                  role="button"
                  focusable
                  accessibilityLabel={text("back")}
                  onPress={() => void handleBack()}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  activeStyle={{
                    backgroundColor: c().selectedSoft,
                    opacity: opacity.hover,
                  }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.touch,
                    paddingHorizontal: space[12],
                    gap: space[4],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="back" sm />
                  <NextText variant="small" weight={weight.medium}>
                    {text("back")}
                  </NextText>
                </View>
              </If>

              <View style={{ flex: 1, minWidth: 0, alignItems: "center" }}>
                <NextText
                  variant="body"
                  weight={weight.bold}
                  tracking="tight"
                  lines={1}
                >
                  {text("newConversation")}
                </NextText>
                <If when={stepSubtitle()}>
                  {(sub) => (
                    <NextText variant="caption" tone="muted" lines={1}>
                      {sub()}
                    </NextText>
                  )}
                </If>
              </View>

              <View
                role="button"
                focusable
                accessibilityLabel={text("close")}
                onPress={close}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                activeStyle={{
                  backgroundColor: c().selectedSoft,
                  opacity: opacity.hover,
                }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.touch,
                  height: control.touch,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="close" sm tone="muted" />
              </View>
            </View>

            {renderWizardBody()}
          </View>
        )}
      </NextBottomSheet>
    </If>
  );
}
