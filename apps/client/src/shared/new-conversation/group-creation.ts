import { back, managedGroupDisplayPath, openFlow } from "@eta/client-contracts";
import { composerTarget } from "@eta/client-contracts/composer-target";
import { batch, signal } from "nsh";
import { conversationsApi } from "../../api/domains/conversations";
import { useSubmit } from "../../api/use-submit";
import { localizedText as t, useText } from "../../i18n";
import { agentAllowedOnMachine } from "../../services/agent-machine";
import { useHost } from "../../services/host";
import { createAgentFilters } from "../agent-filters";
import { queueOpeningMessage } from "../composer-draft";
import { placeFailure } from "./place-errors";
import { usePlaceFlow } from "./use-place-flow";

type Source = "choose" | "new" | "clone";
export type GroupCreation = ReturnType<typeof useGroupCreation>;

export function useGroupCreation(onOpen: (id: string) => void) {
  const host = useHost();
  const translate = useText();
  const picker = usePlaceFlow();
  const { directory, error, machineId, machines } = picker;
  // The host can resolve a project before it accepts the group. Keep that
  // result through a trip back to the folder step, even before sync catches up.
  let resolved:
    | {
        machineId: string;
        path: string;
        projectId: string;
        managedName?: string;
      }
    | undefined;
  const source = signal<Source | undefined>(undefined);
  const custom = signal(false);
  const managedName = signal("");
  const message = signal("");
  const preview = signal(false);
  const previousDirectory = signal<ReturnType<typeof directory>>(undefined);

  const rename = signal<string | undefined>(undefined);
  const customName = signal("");
  const picked = signal<string[]>([]);
  const steward = signal<string | null | undefined>(undefined);
  const onlyPicked = signal(false);
  const people = () => host.agents().filter((agent) => !agent.systemRole);
  const allowed = (id: string) => {
    const agent = host.agent(id);
    return (
      !!agent &&
      !agent.systemRole &&
      agentAllowedOnMachine(agent, directory()?.machineId)
    );
  };
  const ids = () => picked().filter(allowed);
  const members = () => ids().map((id) => host.agent(id)!);
  const filters = createAgentFilters(() =>
    onlyPicked() ? members() : people(),
  );
  const currentSteward = () => {
    const id = steward();
    return id === null ? null : id && ids().includes(id) ? id : ids()[0];
  };
  const target = () =>
    composerTarget({
      text: message().trim(),
      members: members(),
      sticky: undefined,
      steward: members().find((member) => member.id === currentSteward()),
    });
  const creation = useSubmit(conversationsApi.mutations.createInDirectory, {
    errorPolicy: "inline",
  });
  const saving = () => creation.pending() || picker.busy();
  const step = () => (!directory() ? 1 : preview() ? 3 : 2);
  const title = () =>
    step() === 1
      ? translate("newGroup")
      : step() === 2
        ? t("Select members", "选择成员")
        : t("Group preview", "群聊预览");
  const suggestion = () => {
    const choice = directory();
    if (!choice) return "";
    if (choice.managed || (custom() && managedName().trim()))
      return managedName().trim();
    return (
      choice.name ||
      choice.display.split(/[\\/]/).filter(Boolean).at(-1) ||
      choice.display
    );
  };
  const name = () => customName() || suggestion();
  const managedPath = (value: string) =>
    managedGroupDisplayPath(value, picker.flavor(), {
      placeholder: t("<group>", "<群组名>"),
    });
  const path = () => {
    const choice = directory();
    if (!choice?.managed) return choice?.display ?? "";
    return choice.path || managedPath(rename()?.trim() || name());
  };
  function finishRename(cancel = false) {
    const value = rename()?.trim();
    rename.set(undefined);
    if (!value || cancel || value === name() || saving()) return;
    if (directory()?.managed || custom()) managedName.set(value);
    else customName.set(value);
  }
  function toggle(id: string) {
    if (!allowed(id) || saving()) return;
    const before = ids();
    const next = before.includes(id)
      ? before.filter((member) => member !== id)
      : [...before, id];
    picked.set(next);
    if (!next.length || steward() === id) steward.set(undefined);
    if (!next.length) onlyPicked.set(false);
  }
  function editMembers() {
    if (saving()) return;
    finishRename();
    filters.clear();
    onlyPicked.set(false);
    error.set(undefined);
    preview.set(false);
  }
  function editDirectory() {
    if (saving()) return;
    finishRename();
    error.set(undefined);
    const current = directory();
    if (current) previousDirectory.set(current);
    directory.set(undefined);
  }
  function cancelDirectoryChange() {
    const prior = previousDirectory();
    if (!prior || saving()) return;
    batch(() => {
      picker.leaveBrowser();
      source.set(undefined);
      custom.set(false);
      error.set(undefined);
      directory.set(prior);
      previousDirectory.set(undefined);
    });
  }
  const canCancelDirectoryChange = () =>
    step() === 1 && !!previousDirectory() && !picker.clone() && !saving();
  function selectSource(next?: Source, id = machineId()) {
    if (picker.busy() || picker.clone()) return;
    batch(() => {
      picker.leaveBrowser();
      picker.naming.set(false);
      picker.destination.set(undefined);
      picker.flow.set(
        openFlow({ machines: machines(), machineId: id, entry: "search" }),
      );
      picker.type(next === "clone" ? "gh " : "");
      custom.set(false);
      source.set(next);
      if (next === "new" && !picker.canChooseManaged()) changeLocation();
    });
  }
  function changeLocation() {
    customName.set("");
    custom.set(true);
    picker.walk(true);
  }
  function selectMachine(id: string) {
    if (
      machineId() === id ||
      !machines().some(
        (m) => m.id === id && m.status === "online" && m.kind !== "ssh",
      )
    )
      return;
    selectSource(undefined, id);
    previousDirectory.set(undefined);
    filters.clear();
    onlyPicked.set(false);
    // A different machine can have a different set of eligible members.
    preview.set(false);
  }
  function handleBack(): boolean {
    if (picker.clone()) {
      void picker.cancelClone();
      return true;
    }
    if (saving()) return true;
    if (rename() !== undefined) {
      finishRename(true);
      return true;
    }
    error.set(undefined);
    if (step() === 3) {
      editMembers();
      return true;
    }
    if (step() === 2) {
      editDirectory();
      return true;
    }
    if (picker.leaveBrowser()) return true;
    const prior = back(picker.flow());
    if (prior) {
      picker.flow.set(prior);
      picker.typed.update((count) => count + 1);
      return true;
    }
    if (custom() && picker.canChooseManaged()) {
      selectSource("new");
      return true;
    }
    if (source()) {
      selectSource();
      return true;
    }
    if (previousDirectory()) {
      cancelDirectoryChange();
      return true;
    }
    return false;
  }
  function canClose() {
    if (saving()) return false;
    if (picker.clone()) {
      void picker.cancelClone();
      return false;
    }
    return true;
  }
  function chooseManaged() {
    if (!managedName().trim()) return;
    customName.set("");
    if (
      resolved?.managedName === managedName().trim() &&
      resolved.machineId === machineId()
    ) {
      directory.set({ ...resolved, display: resolved.path, managed: true });
      error.set(undefined);
      return;
    }
    picker.chooseManaged();
  }
  const canCreate = () =>
    step() === 3 &&
    !saving() &&
    ids().length > 0 &&
    !!name() &&
    host.can("conversations.create");
  function create() {
    const choice = directory();
    if (!choice || !canCreate()) return;
    finishRename();
    error.set(undefined);
    // Resolve a custom folder once. A failed project or conversation can then
    // be retried without repeating the filesystem operation.
    const mkdir = choice.mkdir;
    if (mkdir) {
      void picker.perform(
        () => picker.place("mkdir", { machineId: choice.machineId, ...mkdir }),
        (made) => {
          directory.set({ ...choice, ...made, mkdir: undefined });
          create();
        },
      );
      return;
    }
    const origin = host.address()?.origin ?? "";
    const text = message().trim();
    const recipients = target();
    const group = {
      agentIds: ids(),
      stewardId: currentSteward(),
      name: name(),
    };
    const previous =
      resolved?.machineId === choice.machineId && resolved.path === choice.path
        ? resolved.projectId
        : undefined;
    const existing = choice.managed
      ? (choice.projectId ?? undefined)
      : (previous ??
        host
          .projects()
          .find(
            (p) =>
              p.kind === "project" &&
              !p.archived &&
              p.machineId === choice.machineId &&
              (p.id === choice.projectId || p.path === choice.path),
          )?.id);
    void creation.run(
      {
        machineId: choice.machineId,
        ...(choice.managed
          ? { managed: true, name: group.name }
          : { path: choice.path }),
        projectId: existing,
        onProject: (projectId, resolvedPath) => {
          const path = resolvedPath ?? choice.path;
          resolved = {
            machineId: choice.machineId,
            projectId,
            path,
            managedName: choice.managed ? group.name : undefined,
          };
          directory.set({ ...choice, projectId, path });
        },
        conversation: () => group,
      },
      {
        onError: (failure) => error.set(placeFailure(failure)),
        onSuccess: ({ conversationId }) => {
          if (!choice.managed && host.can("places.remember"))
            void picker
              .place("remember", {
                machineId: choice.machineId,
                path: choice.path,
              })
              .catch(() => undefined);
          if (text)
            void queueOpeningMessage(
              host,
              origin,
              conversationId,
              text,
              recipients,
            );
          onOpen(conversationId);
        },
      },
    );
  }
  return {
    picker,
    source,
    selectSource,
    selectMachine,
    custom,
    changeLocation,
    chooseManaged,
    managedName,
    managedPath,
    path,
    editDirectory,
    cancelDirectoryChange,
    canCancelDirectoryChange,

    people,
    members,
    ids,
    toggle,
    filters,
    onlyPicked,
    editMembers,
    message,
    target,
    steward,
    currentSteward,
    preview,
    name,
    rename,
    finishRename,
    step,
    title,
    handleBack,
    canClose,
    saving,
    canCreate,
    create,
  };
}
