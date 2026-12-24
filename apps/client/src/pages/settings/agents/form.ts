import type {
  AgentFields,
  AgentRuntime,
  AgentRuntimeInfo,
  MachineView,
  ModelThinking,
  ThinkingLevel,
} from "@eta/client-contracts";
import type { NewAgentStep } from "../../../shared/new-agent-draft";
import {
  agentThinking,
  isExternalRuntime,
  keptLevel,
} from "@eta/client-contracts";
import { cleanup, effect, signal, untracked } from "nsh";
import { agentsApi } from "../../../api/domains/agents";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { colors, textFaces } from "../../../components";
import { useModels } from "../../../components/model-select";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  askProbeRuntimeModel,
  askRuntimes,
  externalModelPickerState,
  externalRuntimeInfo,
  mergeProbedRuntimeModels,
  normalizeRuntimeMachineId,
  preferredMachineId,
  runtimeLabelFor,
  runtimeListFor,
  unprobedAcpModelId,
} from "../../../shared/agent-runtimes";
import {
  clearNewAgentDraft,
  readNewAgentDraft,
  writeNewAgentDraft,
} from "../../../shared/new-agent-draft";
import { agentModelChosen } from "../../../shared/settings-builders";
import { createAvatarDraw } from "./avatar";

export interface AgentEditorProps {
  id?: string;
  phone: boolean;
  tablet?: boolean;
  onClose: () => void;
  onModelServices: () => void;
  /** Leave for Settings › Runtimes, where a runtime's sign-in is shown; no link without it. */
  onRuntimes?: () => void;
  /** Start from a template instead (the template gallery); no button without it. */
  onTemplates?: () => void;
  /** Jump to the Plugins marketplace tab; no link without it. */
  onOpenMarket?: () => void;
  /** Jump to the Plugins page (optionally on a specific plugin); no link without it. */
  onOpenPlugins?: (plugin?: string) => void;
}

export function createAgentForm(props: AgentEditorProps) {
  const host = useHost();
  const saved = props.id ? host.agent(props.id) : undefined;
  const creating = !props.id;
  const draft = creating ? readNewAgentDraft(host) : undefined;
  const name = signal(saved?.name ?? draft?.name ?? "");
  const instructions = signal(saved?.instructions ?? draft?.instructions ?? "");
  const model = signal(saved?.model ?? draft?.model ?? "");
  const runtime = signal<AgentRuntime>(
    saved?.runtime ?? draft?.runtime ?? "eta",
  );
  const persona = signal(
    saved && !isExternalRuntime(saved.runtime)
      ? saved.persona
      : (draft?.persona ?? ""),
  );
  const plugins = signal(saved?.plugins ?? (draft ? [...draft.plugins] : []));
  const machineId = signal<string | null>(
    saved?.machineId ?? draft?.machineId ?? null,
  );
  const thinking = signal<ThinkingLevel | null>(
    saved?.thinkingLevel ?? draft?.thinkingLevel ?? null,
  );
  /** The level the last change of model or runtime cleared, because the new one does not take it. */
  const thinkingCleared = signal<ThinkingLevel | undefined>(undefined);
  const lock = createSubmitLock();
  const update = useSubmit(agentsApi.mutations.update, {
    errorPolicy: "banner",
    lock,
  });
  const create = useSubmit(agentsApi.mutations.create, {
    errorPolicy: "banner",
    lock,
  });
  const removal = useSubmit(agentsApi.mutations.remove, {
    errorPolicy: "banner",
    lock,
  });
  const busy = () => lock.pending();
  const customPersona = signal(
    creating ? (draft?.customPersona ?? false) : false,
  );
  const step = signal<NewAgentStep>(creating ? (draft?.step ?? 1) : 1);
  /** The machine's runtimes: undefined while it answers, null when it could not be asked. */
  const installed = signal<AgentRuntimeInfo[] | null | undefined>(undefined);
  /** A retry under way, and why the last one failed. */
  const probing = signal(false);
  const probeError = signal<string | undefined>(undefined);
  const probingThinkingKey = signal<string | null>(null);
  const switchedModelSinceOpen = signal(false);
  const attemptedModelProbes = new Set<string>();
  const models = useModels();
  if (creating) {
    effect(() => {
      writeNewAgentDraft(host, {
        name: name(),
        instructions: instructions(),
        model: model(),
        runtime: runtime(),
        persona: persona(),
        plugins: [...plugins()],
        machineId: machineId(),
        thinkingLevel: thinking(),
        customPersona: customPersona(),
        step: step(),
      });
    });
  }
  /** An agent's face is drawn and saved apart from the form: it needs no Save. */
  const avatar = props.id ? createAvatarDraw(props.id) : undefined;
  const phoneEditor = () => props.phone && !creating;
  const stacked = () => creating || props.phone;
  const controlHeight = () => (phoneEditor() ? 32 : creating ? 28 : 24);
  const c = colors();
  const type = textFaces();
  /** The editor's selects and fields: 24px with a strong border in the dialog. */
  const compact = () => !phoneEditor() && !creating;
  const selectStyle = () => ({
    height: controlHeight(),
    ...(compact()
      ? {
          paddingLeft: space[12],
          paddingRight: space[8],
          borderColor: c().strong,
        }
      : {}),
    ...(phoneEditor() ? { paddingHorizontal: space[12] } : {}),
    // The creator's selects take the input token's border, like its fields.
    ...(creating ? { borderColor: c().border } : {}),
  });
  const fieldStyle = () => ({
    height: controlHeight(),
    fontSize: type("small").size,
    ...(phoneEditor()
      ? { paddingHorizontal: space[12], borderColor: c().strong }
      : {}),
    ...(compact()
      ? {
          lineHeight: type("small").line,
          paddingHorizontal: space[12],
          paddingVertical: space[4],
          borderColor: c().strong,
        }
      : {}),
  });
  const canDelete = () =>
    !!saved && saved.systemRole !== "captain" && host.can("agents.delete");
  const canSave = () => {
    if (busy() || !name().trim()) return false;
    if (isExternalRuntime(runtime()) && machineId() === null) return false;
    return agentModelChosen({ runtime: runtime(), model: model() }, saved);
  };
  follow(() => "machines");
  follow(() => "plugins");
  follow(() => "personas");
  const machines = () =>
    host
      .list<MachineView>("machines")
      .filter(
        (item) =>
          item.id === machineId() ||
          item.status === "online" ||
          item.status === "offline",
      );
  const showRunsOn = () =>
    isExternalRuntime(runtime()) ||
    creating ||
    runtime() === "eta" ||
    Boolean(machineId()) ||
    machines().length > 1;
  /** Every runtime to offer, the ones that can run here first and the rest after them. */
  const runtimeList = () => runtimeListFor(installed(), runtime());
  const external = () => externalRuntimeInfo(installed(), runtime());
  const runtimeLabel = (id: AgentRuntime) =>
    runtimeLabelFor(id, installed(), uiText("etaBuiltIn"));
  const modelPickerState = () =>
    externalModelPickerState(installed(), probing(), runtime());
  const noModels = () => runtime() === "eta" && models().length === 0;
  const missingModel = () =>
    Boolean(model().trim()) &&
    (runtime() === "eta"
      ? !models().some((entry) => entry.id === model())
      : external()?.status === "missing" ||
        Boolean(
          external()?.models.length &&
            !external()?.models.some(
              (entry) => `${runtime()}:${entry.id}` === model(),
            ),
        ));
  if (creating) {
    effect(() => {
      if (isExternalRuntime(runtime()) && machineId() === null) {
        const preferred = preferredMachineId(machines());
        if (preferred) machineId.set(preferred);
      }
    });
  }
  effect(() => {
    const machine = machineId();
    if (!host.can("agents.runtimes")) {
      installed.set([]);
      return;
    }
    let current = true;
    installed.set(undefined);
    probeError.set(undefined);
    cleanup(() => {
      current = false;
    });
    void askRuntimes(host, machine).then(
      (runtimes) => {
        if (current) installed.set(runtimes);
      },
      (error) => {
        if (current) {
          installed.set(null);
          probeError.set(problemText(error));
        }
      },
    );
  });
  /** Ask the machine's runtimes again, past the host's cache (`agents.runtimes { fresh: true }`). */
  async function reprobe() {
    if (probing()) return;
    attemptedModelProbes.clear();
    const machine = machineId();
    probing.set(true);
    probeError.set(undefined);
    try {
      const runtimes = await askRuntimes(host, machine, true);
      if (machineId() === machine) installed.set(runtimes);
    } catch (error) {
      if (machineId() === machine) {
        installed.set(null);
        probeError.set(problemText(error));
      }
    } finally {
      probing.set(false);
    }
  }
  function close() {
    if (busy()) return;
    if (creating) clearNewAgentDraft(host);
    props.onClose();
  }
  /**
   * The levels an agent on this runtime and model can be set to: an eta model's from its
   * declaration, an external runtime's from the machine's list (`agentThinking`).
   */
  function thinkingOf(on: AgentRuntime, chosen: string): ModelThinking {
    if (on === "eta") {
      const found = models().find((entry) => entry.id === chosen.trim());
      if (found !== undefined) return found.thinking;
    }
    return agentThinking(on, chosen, { runtimes: installed() });
  }
  const levels = () => thinkingOf(runtime(), model());
  /** Keep the level where the new model takes it (or may); clear it, and say so, where not. */
  function settleThinking() {
    const level = thinking();
    const kept = keptLevel(levels(), level);
    thinkingCleared.set(kept === level ? undefined : (level ?? undefined));
    thinking.set(kept);
  }
  const pendingProbeModelId = () =>
    host.can("agents.probeModel")
      ? unprobedAcpModelId(runtime(), model(), installed())
      : undefined;
  const currentProbeKey = () => {
    const mid = pendingProbeModelId();
    if (!mid) return null;
    const norm =
      normalizeRuntimeMachineId(machineId(), machines()) ?? "primary";
    return `${norm}:${runtime()}:${mid}`;
  };
  const probingThinking = () => {
    const key = probingThinkingKey();
    return key !== null && key === currentProbeKey();
  };
  effect(() => {
    const key = currentProbeKey();
    if (!key || attemptedModelProbes.has(key)) return;
    attemptedModelProbes.add(key);
    const shouldSettle = untracked(switchedModelSinceOpen);
    const rt = untracked(runtime);
    const mid = untracked(pendingProbeModelId)!;
    const mach = untracked(machineId);
    const norm = normalizeRuntimeMachineId(mach, untracked(machines));
    probingThinkingKey.set(key);
    void askProbeRuntimeModel(host, {
      runtime: rt,
      modelId: mid,
      machineId: norm,
    })
      .then((result) => {
        if (normalizeRuntimeMachineId(machineId(), machines()) !== norm) return;
        const current = installed();
        if (Array.isArray(current)) {
          installed.set(mergeProbedRuntimeModels(current, rt, result));
        }
        if (!shouldSettle || runtime() !== rt) return;
        const raw = model().trim();
        const bare = raw.startsWith(`${rt}:`) ? raw.slice(rt.length + 1) : raw;
        const activeId =
          bare === ""
            ? externalRuntimeInfo(installed(), rt)?.models.find(
                (item) => item.default,
              )?.id
            : bare;
        if (activeId === mid) settleThinking();
      })
      .catch(() => undefined)
      .finally(() => {
        if (probingThinkingKey() === key) probingThinkingKey.set(null);
      });
  });

  function chooseRuntime(next: AgentRuntime) {
    if (runtime() === next) return;
    runtime.set(next);
    if (isExternalRuntime(next)) {
      persona.set("");
      if (machineId() === null) {
        const preferred = preferredMachineId(machines());
        if (preferred) machineId.set(preferred);
      }
    }
    model.set("");
    switchedModelSinceOpen.set(true);
    settleThinking();
  }
  function chooseModel(next: string) {
    if (model() === next) return;
    model.set(next);
    switchedModelSinceOpen.set(true);
    settleThinking();
  }
  function chooseThinking(next: ThinkingLevel | null) {
    thinkingCleared.set(undefined);
    thinking.set(next);
  }
  function runtimeModel() {
    const value = model().trim();
    if (!value) return null;
    return runtime() !== "eta" && !value.includes(":") && value !== saved?.model
      ? `${runtime()}:${value}`
      : value;
  }

  function save() {
    if (!canSave()) return;
    const fields: AgentFields = {
      name: name().trim(),
      instructions: instructions(),
      model: runtimeModel(),
      runtime: runtime(),
      plugins: plugins(),
      persona: isExternalRuntime(runtime()) ? "" : persona(),
      machineId: machineId(),
      thinkingLevel: thinking(),
    };
    const patch = saved
      ? {
          ...(fields.name !== saved.name && { name: fields.name }),
          ...(fields.instructions !== saved.instructions && {
            instructions: fields.instructions,
          }),
          ...(fields.model !== saved.model && { model: fields.model }),
          ...(fields.runtime !== saved.runtime && { runtime: fields.runtime }),
          ...(fields.persona !== saved.persona && { persona: fields.persona }),
          ...(fields.machineId !== saved.machineId && {
            machineId: fields.machineId,
          }),
          ...(fields.thinkingLevel !== saved.thinkingLevel && {
            thinkingLevel: fields.thinkingLevel,
          }),
          ...(JSON.stringify(fields.plugins) !==
            JSON.stringify(saved.plugins) && { plugins: fields.plugins }),
        }
      : fields;
    const closed = { onSuccess: () => close() };
    if (props.id) void update.run({ agentId: props.id, ...patch }, closed);
    else void create.run(fields, closed);
  }
  function remove() {
    if (!canDelete() || !props.id || busy()) return;
    void removal.run({ agentId: props.id }, { onSuccess: () => close() });
  }

  return {
    name,
    instructions,
    model,
    runtime,
    persona,
    plugins,
    machineId,
    thinking,
    thinkingCleared,
    probingThinking,
    levels,
    chooseThinking,
    saved,
    avatar,
    customPersona,
    step,
    creating,
    phone: props.phone,
    tablet: Boolean(props.tablet),
    phoneEditor,
    stacked,
    controlHeight,
    selectStyle,
    fieldStyle,
    machines,
    showRunsOn,
    runtimeList,
    runtimeLabel,
    external,
    installed,
    probing,
    probeError,
    reprobe,
    modelPickerState,
    noModels,
    missingModel,
    chooseRuntime,
    chooseModel,
    canSave,
    canDelete,
    busy,
    close,
    save,
    remove,
  };
}

export type AgentForm = ReturnType<typeof createAgentForm>;
