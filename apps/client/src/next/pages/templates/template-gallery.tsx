import type {
  AgentRuntime,
  AgentRuntimeInfo,
  AgentView,
  LlmModel,
  MachineView,
  PluginView,
  ProvidersView,
  ThinkingLevel,
} from "@eta/client-contracts";
import type { GalleryEntry } from "../../../shared/templates/gallery-helpers";
import type { ImportedBotDraft } from "../../../shared/templates/local-import";
import type { AgentTemplate } from "../../../shared/templates/template";
import {
  agentThinking,
  isExternalRuntime,
  keptLevel,
} from "@eta/client-contracts";
import { effect, Picker, signal, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { useQuery, useQueryClientAccessor } from "tanstack-query-nsh";
import { agentsApi } from "../../../api/domains/agents";
import { queryErrorText } from "../../../api/eta-query";
import { useTransport } from "../../../api/transport";
import { useSubmit } from "../../../api/use-submit";
import { localizedText, uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  externalModelPickerState,
  externalRuntimeInfo,
  LOGIN_COMMANDS,
  preferredMachineId,
  reasonText,
  runtimeLabelFor,
  runtimeListFor,
  runtimeReasonOf,
} from "../../../shared/agent-runtimes";
import { listAvailableEtaModels } from "../../../shared/captain-model";
import {
  acpMachines,
  buildAgentPatch,
} from "../../../shared/settings-builders";
import { templates, templateSource } from "../../../shared/templates/catalog";
import {
  avatarSeedFor,
  categoryName,
  entryFromDraft,
  LOCAL_CATEGORY,
  matchesEntry,
  PLUGIN_AGENTS_CATEGORY,
  pluginBundledAgentDraft,
  sourceKindLabel,
  usesTemplatePlaceholders,
} from "../../../shared/templates/gallery-helpers";
import {
  LOCAL_BOT_MAX_BYTES,
  parseLocalBot,
} from "../../../shared/templates/local-import";
import {
  fillTemplate,
  inferredIntegrations,
  placeholdersOf,
  pluginMatchesIntegration,
  templateCategories,
} from "../../../shared/templates/template";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  monoFontFamily,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextChromeText,
  NextMarkdown,
  NextScroll,
  NextSelect,
  NextSpinner,
  NextStatusBanner,
  NextText,
  TonalCard,
  WinkfoldAvatar,
} from "../../ui";

// design-value: responsive gallery modal and pane dimensions on a 4px grid
const modalMaxWidth = 960;
const modalMinWidth = 360;
const modalMaxBodyHeight = 560;
const modalMinBodyHeight = 280;
const modalHeightOffset = 200;
const templateListWidth = 264;
const pasteModalWidth = 520;
const pasteInputHeight = 200;
const instructionsMinHeight = 140;
const formInputHeight = 32;

export interface NextTemplateGalleryProps {
  initialId?: string;
  initialDraft?: ImportedBotDraft;
  onClose: () => void;
  onCreated: (agent: AgentView) => void;
  onModelServices: () => void;
  onOpenMarket: () => void;
  onOpenPlugins: (pluginName?: string) => void;
}

/**
 * Gallery modal of ready-made, plugin-bundled, and local agent templates for Next UI (`SHELL-03`).
 */
export function NextTemplateGallery(props: NextTemplateGalleryProps) {
  const host = useHost();
  const transport = useTransport();
  const queryClient = useQueryClientAccessor();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const el = () => nextElevation(c());

  follow(() => "agents");
  follow(() => "providers");
  follow(() => "plugins");
  follow(() => "machines");
  follow(() => (host.can("llm.refresh") ? "llm" : undefined));

  const query = signal("");
  const category = signal<string | undefined>(undefined);
  const localDrafts = signal<ImportedBotDraft[]>(
    props.initialDraft &&
      props.initialDraft.template.category !== PLUGIN_AGENTS_CATEGORY
      ? [props.initialDraft]
      : [],
  );
  const initialDraftEntry = (): GalleryEntry | undefined =>
    props.initialDraft ? entryFromDraft(props.initialDraft) : undefined;

  const installedPlugins = () => host.list<PluginView>("plugins");
  const machines = () => acpMachines(host.list<MachineView>("machines"));

  const pluginAgentEntries = (): GalleryEntry[] => {
    const out: GalleryEntry[] = [];
    for (const plugin of installedPlugins()) {
      for (const agent of plugin.bundledAgents ?? []) {
        out.push(entryFromDraft(pluginBundledAgentDraft(plugin.name, agent)));
      }
    }
    return out;
  };

  const allEntries = (): GalleryEntry[] => {
    const list: GalleryEntry[] = [];
    const seen = new Set<string>();
    const pushUnique = (entry: GalleryEntry) => {
      if (seen.has(entry.template.id)) return;
      seen.add(entry.template.id);
      list.push(entry);
    };

    const initDraft = initialDraftEntry();
    if (initDraft) pushUnique(initDraft);
    for (const draft of localDrafts()) pushUnique(entryFromDraft(draft));
    for (const entry of pluginAgentEntries()) pushUnique(entry);
    for (const template of templates) pushUnique({ template, kind: "catalog" });
    return list;
  };

  const categories = (): string[] => {
    const entries = allEntries();
    const out: string[] = [];
    if (entries.some((e) => e.template.category === LOCAL_CATEGORY)) {
      out.push(LOCAL_CATEGORY);
    }
    if (entries.some((e) => e.template.category === PLUGIN_AGENTS_CATEGORY)) {
      out.push(PLUGIN_AGENTS_CATEGORY);
    }
    for (const cat of Object.keys(templateCategories)) {
      if (entries.some((e) => e.template.category === cat)) out.push(cat);
    }
    return out;
  };

  const shown = () =>
    allEntries().filter((entry) => matchesEntry(entry, query(), category()));

  const resolveInitialId = (): string => {
    if (props.initialDraft) return props.initialDraft.template.id;
    const entries = allEntries();
    if (
      props.initialId &&
      entries.some((entry) => entry.template.id === props.initialId)
    ) {
      return props.initialId;
    }
    return entries[0]?.template.id ?? "";
  };

  const chosenId = signal(resolveInitialId());
  const chosen = (): GalleryEntry | undefined => {
    const list = shown();
    const id = chosenId();
    return (
      allEntries().find((entry) => entry.template.id === id) ??
      list[0] ??
      allEntries()[0]
    );
  };

  const name = signal("");
  const values = signal<Record<string, string>>({});
  const runtime = signal<AgentRuntime>("eta");
  const machineId = signal("");
  /**
   * The machine an import will be pinned to: the explicit choice when there is one, otherwise the
   * primary (or first) machine for external runtimes, which the host requires to be pinned.
   */
  const effectiveMachineId = () => {
    const selected = machineId();
    if (selected) return selected;
    if (!isExternalRuntime(runtime())) return "";
    return preferredMachineId(machines()) ?? "";
  };
  const model = signal("");
  const thinkingLevel = signal<ThinkingLevel | null>(null);
  const selectedPlugins = signal<string[]>([]);
  const editedInstructions = signal<string | undefined>(undefined);
  const editingInstructions = signal(false);
  const creation = useSubmit(agentsApi.mutations.create, {
    errorPolicy: "inline",
  });
  const busy = () => creation.pending();
  const submitError = () => queryErrorText(creation.error());
  const pickError = signal("");

  const pasteOpen = signal(false);
  const pasteFilename = signal("");
  const pasteText = signal("");
  const pasteError = signal("");

  const manualProbing = signal(false);

  const configuredModels = () =>
    listAvailableEtaModels(
      host.list<LlmModel>("llm", "models"),
      host.section<ProvidersView>("providers", "config"),
    ).map((m) => ({ id: m.id, label: `${m.name} (${m.provider})` }));

  function uniqueNameFor(base: string): string {
    const taken = new Set(
      host.people().map((p) => p.name.trim().toLowerCase()),
    );
    if (!taken.has(base.trim().toLowerCase())) return base;
    let index = 2;
    while (taken.has(`${base} ${index}`.trim().toLowerCase())) index += 1;
    return `${base} ${index}`;
  }

  function defaultPluginsFor(entry: GalleryEntry): string[] {
    const installed = installedPlugins();
    const readyNames = new Set(
      installed
        .filter((p) => p.enabled && p.state !== "needs_config")
        .map((p) => p.name),
    );
    const draftPlugins = entry.draft?.plugins ?? [];
    if (draftPlugins.length > 0) {
      return draftPlugins.filter((p) => readyNames.has(p));
    }
    const recommended = entry.template.recommendedPlugins ?? [];
    const integrations = inferredIntegrations(entry.template);
    const matches = new Set<string>();
    for (const p of installed) {
      if (!readyNames.has(p.name)) continue;
      if (recommended.includes(p.name)) matches.add(p.name);
      else if (integrations.some((i) => pluginMatchesIntegration(p.name, i))) {
        matches.add(p.name);
      }
    }
    return [...matches];
  }

  let lastInitialId = props.initialId;
  let lastInitialDraft = props.initialDraft;

  function applyEntry(entry: GalleryEntry) {
    chosenId.set(entry.template.id);
    name.set(entry.kind === "catalog" ? "" : entry.template.name);
    values.set({});
    editedInstructions.set(undefined);
    editingInstructions.set(false);
    creation.clearError();
    pickError.set("");
    runtime.set(entry.draft?.runtime ?? "eta");
    machineId.set(
      entry.draft?.machineId !== undefined
        ? (entry.draft.machineId ?? "")
        : (preferredMachineId(machines()) ?? ""),
    );
    model.set(entry.draft?.model ?? "");
    thinkingLevel.set(entry.draft?.thinkingLevel ?? null);
    selectedPlugins.set(defaultPluginsFor(entry));
  }

  // Initialize synchronously for the first render and keep synced with reactive props/filters.
  const firstEntry = chosen();
  if (firstEntry) applyEntry(firstEntry);

  effect(() => {
    const incomingDraft = props.initialDraft;
    const incomingId = props.initialId;
    if (incomingDraft && incomingDraft !== lastInitialDraft) {
      lastInitialDraft = incomingDraft;
      if (incomingDraft.template.category !== PLUGIN_AGENTS_CATEGORY) {
        localDrafts.update((list) => [
          incomingDraft,
          ...list.filter(
            (item) => item.template.id !== incomingDraft.template.id,
          ),
        ]);
      }
      applyEntry(entryFromDraft(incomingDraft));
      return;
    }
    lastInitialDraft = incomingDraft;

    if (incomingId && incomingId !== lastInitialId) {
      lastInitialId = incomingId;
      const target = allEntries().find(
        (entry) => entry.template.id === incomingId,
      );
      if (target) {
        query.set("");
        category.set(undefined);
        applyEntry(target);
        return;
      }
    }
    lastInitialId = incomingId;

    const visible = shown();
    if (
      visible.length > 0 &&
      !visible.some((e) => e.template.id === chosenId())
    ) {
      applyEntry(visible[0]!);
    }
  });

  const runtimesQuery = useQuery(() =>
    agentsApi.queries.runtimes(transport, effectiveMachineId(), {
      machines: machines(),
    }),
  );

  const installedRuntimes = (): AgentRuntimeInfo[] | null | undefined => {
    if (!host.can("agents.runtimes")) return [];
    if (runtimesQuery.isError()) return null;
    return runtimesQuery.data();
  };

  const probing = () =>
    manualProbing() ||
    (host.can("agents.runtimes") && runtimesQuery.isFetching());

  const probeError = () =>
    runtimesQuery.isError() ? problemText(runtimesQuery.error()) : undefined;

  async function reprobe() {
    if (probing() || !host.can("agents.runtimes")) return;
    manualProbing.set(true);
    try {
      await agentsApi.reprobeRuntimes(
        queryClient(),
        transport,
        effectiveMachineId(),
        machines(),
      );
    } catch {
      // Error state is reflected via runtimesQuery.isError() / probeError().
    } finally {
      manualProbing.set(false);
    }
  }

  function effectiveName(template: AgentTemplate): string {
    return name().trim() || uniqueNameFor(template.name);
  }

  function renderedInstructions(entry: GalleryEntry): string {
    const manual = editedInstructions();
    if (manual !== undefined) return manual;
    if (!usesTemplatePlaceholders(entry)) return entry.template.instructions;
    return fillTemplate(
      entry.template.instructions,
      effectiveName(entry.template),
      values(),
    );
  }

  function upsertLocalDraft(draft: ImportedBotDraft) {
    category.set(undefined);
    query.set("");
    localDrafts.update((list) => [
      draft,
      ...list.filter((item) => item.template.id !== draft.template.id),
    ]);
    applyEntry(entryFromDraft(draft));
  }

  async function pickLocalFile() {
    pickError.set("");
    try {
      const files = await Picker.pickFiles({
        multiple: false,
        maxSize: LOCAL_BOT_MAX_BYTES,
      });
      if (!files.length) return;
      const first = files[0]!;
      if (!first.file) {
        pickError.set(
          localizedText(
            `File exceeds ${LOCAL_BOT_MAX_BYTES / 1024} KiB limit.`,
            `文件超过 ${LOCAL_BOT_MAX_BYTES / 1024} KiB 限制。`,
          ),
        );
        return;
      }
      const raw = await first.file.text();
      const parsed = parseLocalBot(raw, first.name);
      if (!parsed.ok) {
        pickError.set(parsed.error);
        return;
      }
      upsertLocalDraft(parsed.draft);
    } catch (cause) {
      pickError.set(problemText(cause));
    }
  }

  function submitPaste() {
    pasteError.set("");
    const parsed = parseLocalBot(
      pasteText(),
      pasteFilename().trim() || undefined,
    );
    if (!parsed.ok) {
      pasteError.set(parsed.error);
      return;
    }
    pasteOpen.set(false);
    pasteFilename.set("");
    pasteText.set("");
    upsertLocalDraft(parsed.draft);
  }

  const nameTaken = () => {
    const trimmed = name().trim().toLowerCase();
    if (!trimmed) return false;
    return host.people().some((p) => p.name.trim().toLowerCase() === trimmed);
  };

  const external = () => externalRuntimeInfo(installedRuntimes(), runtime());
  const modelPickerState = () =>
    externalModelPickerState(installedRuntimes(), probing(), runtime());

  const runtimeOptions = () =>
    runtimeListFor(installedRuntimes(), runtime()).map((rt) => {
      const reason = runtimeReasonOf(rt, installedRuntimes());
      return {
        value: rt,
        label: runtimeLabelFor(rt, installedRuntimes(), uiText("etaBuiltIn")),
        badge: reason
          ? uiText(reasonText[reason])
          : installedRuntimes() === undefined && isExternalRuntime(rt)
            ? uiText("checking")
            : undefined,
        disabled: Boolean(reason) && runtime() !== rt,
      };
    });

  const runtimeHint = () => {
    if (!isExternalRuntime(runtime())) return undefined;
    if (installedRuntimes() === null) {
      return probeError() || uiText("runtimeUnreachable");
    }
    const info = external();
    if (!info) return undefined;
    if (info.status === "unauthenticated") {
      const command = LOGIN_COMMANDS[info.id];
      if (command) {
        return uiText("runtimeSignInHint", {
          runtime: info.label,
          command,
        });
      }
    }
    if (info.status === "missing") {
      return uiText("runtimeMissingHint", { runtime: info.label });
    }
    if (info.status === "error") {
      return uiText("runtimeErrorHint", { runtime: info.label });
    }
    return undefined;
  };

  const effectiveModelValue = (): string => {
    if (model().trim()) return model().trim();
    if (!isExternalRuntime(runtime())) {
      return configuredModels()[0]?.id ?? "";
    }
    return "";
  };

  const thinkingSpec = () =>
    agentThinking(runtime(), effectiveModelValue(), {
      runtimes: installedRuntimes(),
      llm: host.list<LlmModel>("llm", "models"),
      providers: host.section<ProvidersView>("providers", "config")?.providers,
    });

  const noEtaModels = () =>
    !isExternalRuntime(runtime()) && configuredModels().length === 0;

  const canImport = () => {
    const current = chosen();
    if (!current || busy()) return false;
    if (noEtaModels()) return false;
    if (isExternalRuntime(runtime()) && !effectiveMachineId()) return false;
    return true;
  };

  function importAgent() {
    const current = chosen();
    if (!current || !canImport()) return;
    const patch = buildAgentPatch(undefined, {
      name: effectiveName(current.template),
      instructions: renderedInstructions(current),
      model: effectiveModelValue(),
      runtime: runtime(),
      plugins: selectedPlugins(),
      persona: isExternalRuntime(runtime())
        ? ""
        : (current.draft?.persona ?? ""),
      machineId: effectiveMachineId() || null,
      thinkingLevel: keptLevel(thinkingSpec(), thinkingLevel()),
    });
    void creation.run(
      { ...patch, avatarSeed: avatarSeedFor(current.template.id) },
      { onSuccess: (result) => props.onCreated(result.agent) },
    );
  }

  const missingDraftPlugins = (entry: GalleryEntry): string[] => {
    const installedNames = new Set(installedPlugins().map((p) => p.name));
    const expected = [
      ...(entry.draft?.plugins ?? []),
      ...(entry.template.recommendedPlugins ?? []),
    ];
    return [...new Set(expected)].filter((p) => !installedNames.has(p));
  };

  const modalWidth = () =>
    Math.min(
      modalMaxWidth,
      Math.max(modalMinWidth, windowSize().width - space[32]),
    );
  const bodyHeight = () =>
    Math.min(
      modalMaxBodyHeight,
      Math.max(modalMinBodyHeight, windowSize().height - modalHeightOffset),
    );
  const narrowModal = () => modalWidth() < modalMaxWidth - pasteInputHeight;

  const inputStyle = (invalid = false) => ({
    ...textStyle(type("small")),
    fontFamily: fontFamily(fonts().interface, nextSansFont),
    color: c().ink,
    placeholderColor: c().faint,
    caretColor: c().ink,
    backgroundColor: el().isDark ? el().input : c().canvas,
    borderWidth: border.hair,
    borderColor: invalid ? c().red : c().border,
    borderRadius: radius.md,
    height: formInputHeight,
    paddingHorizontal: space[12],
  });

  function renderBullets(
    heading: string,
    items: readonly string[],
    template: AgentTemplate,
  ) {
    if (!items.length) return null;
    return (
      <View style={{ gap: space[4] }}>
        <NextText variant="caption" tone="mutedInk" weight={weight.strong}>
          {heading}
        </NextText>
        <Each of={items} key={(item) => item}>
          {(item) => (
            <NextText variant="caption" tone="muted">
              {`- ${fillTemplate(item(), effectiveName(template), values())}`}
            </NextText>
          )}
        </Each>
      </View>
    );
  }

  return (
    <>
      <Modal
        testID="next-template-gallery-modal"
        title={localizedText("Templates", "模版库")}
        width={modalWidth()}
        scroll={false}
        dismissible={!busy()}
        onClose={props.onClose}
        footer={
          <View
            style={{
              ...row,
              flex: 1,
              justifyContent: "space-between",
              gap: space[12],
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <If when={submitError()}>
                {(err) => (
                  <View testID="next-template-submit-error">
                    <NextText variant="caption" tone="red" lines={2}>
                      {err()}
                    </NextText>
                  </View>
                )}
              </If>
            </View>
            <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
              <View
                testID="next-template-cancel-btn"
                role="button"
                accessibilityLabel={uiText("cancel")}
                onPress={busy() ? undefined : props.onClose}
                hoverStyle={
                  busy() ? undefined : { backgroundColor: el().cardHover }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  opacity: busy() ? opacity.disabled : undefined,
                  cursor: busy() ? "default" : "pointer",
                }}
              >
                <NextChromeText>
                  <NextText variant="small" tone="mutedInk">
                    {uiText("cancel")}
                  </NextText>
                </NextChromeText>
              </View>
              <View
                testID="next-template-import-btn"
                role="button"
                accessibilityLabel={localizedText("Import", "导入")}
                accessibilityState={{ disabled: !canImport(), busy: busy() }}
                onPress={importAgent}
                hoverStyle={
                  canImport() ? { opacity: opacity.hover } : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.md,
                  paddingHorizontal: space[16],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  opacity: canImport() ? 1 : opacity.disabled,
                  cursor: canImport() ? "pointer" : "default",
                }}
              >
                <NextChromeText>
                  <If when={busy()}>
                    <NextSpinner size={icon.sm} tone="buttonInk" />
                  </If>
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {localizedText("Import", "导入")}
                  </NextText>
                </NextChromeText>
              </View>
            </View>
          </View>
        }
      >
        <View
          style={{
            flexDirection: narrowModal() ? "column" : "row",
            height: bodyHeight(),
            gap: space[16],
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          {/* Left column: Search, category pills, local import actions, and template list */}
          <View
            style={{
              width: narrowModal() ? "100%" : templateListWidth,
              height: narrowModal() ? pasteInputHeight : "100%",
              flexShrink: 0,
              gap: space[8],
              minHeight: 0,
            }}
          >
            <Input
              testID="next-template-search"
              accessibilityLabel={localizedText("Search templates", "搜索模版")}
              placeholder={localizedText("Search templates", "搜索模版")}
              value={query()}
              onChange={({ value }) => query.set(value)}
              focusStyle={{ borderColor: c().strong }}
              style={inputStyle()}
            />

            <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
              <View
                testID="next-template-cat-all"
                role="button"
                accessibilityLabel={localizedText("All", "全部")}
                accessibilityState={{ selected: category() === undefined }}
                onPress={() => category.set(undefined)}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.pill,
                  ...(category() === undefined
                    ? el().cardStyle
                    : el().surfaceStyle),
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <NextText
                    variant="caption"
                    tone={category() === undefined ? "ink" : "mutedInk"}
                    weight={weight.medium}
                  >
                    {localizedText("All", "全部")}
                  </NextText>
                </NextChromeText>
              </View>
              <Each of={categories()} key={(cat) => cat}>
                {(cat) => {
                  const selected = () => category() === cat();
                  return (
                    <View
                      testID={`next-template-cat-${cat()}`}
                      role="button"
                      accessibilityLabel={categoryName(cat())}
                      accessibilityState={{ selected: selected() }}
                      onPress={() => category.set(cat())}
                      hoverStyle={{ backgroundColor: el().cardHover }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.pill,
                        ...(selected() ? el().cardStyle : el().surfaceStyle),
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <NextText
                          variant="caption"
                          tone={selected() ? "ink" : "mutedInk"}
                          weight={weight.medium}
                        >
                          {categoryName(cat())}
                        </NextText>
                      </NextChromeText>
                    </View>
                  );
                }}
              </Each>
            </View>

            <View style={{ ...row, gap: space[8] }}>
              <View
                testID="next-template-import-file-btn"
                role="button"
                accessibilityLabel={localizedText("Import file", "导入文件")}
                onPress={() => void pickLocalFile()}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  flex: 1,
                  justifyContent: "center",
                  gap: space[4],
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: el().recessed,
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <KubaiIcon name="file" sm />
                  <NextText variant="caption" weight={weight.medium} lines={1}>
                    {localizedText("Import file", "导入文件")}
                  </NextText>
                </NextChromeText>
              </View>
              <View
                testID="next-template-paste-btn"
                role="button"
                accessibilityLabel={localizedText("Paste", "粘贴")}
                onPress={() => {
                  pasteError.set("");
                  pasteOpen.set(true);
                }}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  flex: 1,
                  justifyContent: "center",
                  gap: space[4],
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: el().recessed,
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <KubaiIcon name="copy" sm />
                  <NextText variant="caption" weight={weight.medium} lines={1}>
                    {localizedText("Paste", "粘贴")}
                  </NextText>
                </NextChromeText>
              </View>
            </View>

            <If when={pickError()}>
              {(err) => (
                <NextText variant="caption" tone="red">
                  {err()}
                </NextText>
              )}
            </If>

            <NextScroll
              style={{ flex: 1, minHeight: 0 }}
              contentStyle={{ gap: space[4], paddingBottom: space[8] }}
            >
              <If
                when={shown().length > 0}
                else={
                  <NextText
                    variant="small"
                    tone="muted"
                    style={{ padding: space[12] }}
                  >
                    {localizedText("No template matches.", "没有匹配的模版。")}
                  </NextText>
                }
              >
                <Each of={shown()} key={(entry) => entry.template.id}>
                  {(entry) => {
                    const selected = () =>
                      chosen()?.template.id === entry().template.id;
                    return (
                      <View
                        testID={`next-template:${entry().template.id}`}
                        role="button"
                        accessibilityLabel={entry().template.name}
                        accessibilityState={{ selected: selected() }}
                        onPress={() => applyEntry(entry())}
                        hoverStyle={
                          selected()
                            ? undefined
                            : { backgroundColor: el().cardHover }
                        }
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          gap: space[8],
                          paddingVertical: space[8],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          ...(selected()
                            ? el().cardStyle
                            : el().cardGhostStyle),
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <WinkfoldAvatar
                            seed={avatarSeedFor(entry().template.id)}
                            size={avatar.sm}
                          />
                          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                            <NextText
                              variant="small"
                              weight={
                                selected() ? weight.strong : weight.medium
                              }
                              lines={1}
                            >
                              {entry().template.name}
                            </NextText>
                            <NextText variant="caption" tone="muted" lines={1}>
                              {categoryName(entry().template.category)}
                            </NextText>
                          </View>
                        </NextChromeText>
                      </View>
                    );
                  }}
                </Each>
              </If>
            </NextScroll>
          </View>

          {/* Right detail & customization pane */}
          <View style={{ ...grow, minWidth: 0, minHeight: 0 }}>
            <If when={chosen()}>
              {(entry) => {
                const template = () => entry().template;
                const placeholders = () =>
                  usesTemplatePlaceholders(entry())
                    ? placeholdersOf(template().instructions)
                    : [];
                const subtitle = () => {
                  const e = entry();
                  if (e.kind === "local" && e.draft) {
                    const parts = [
                      categoryName(e.template.category),
                      sourceKindLabel(e.draft.sourceKind),
                    ];
                    if (e.draft.filename) parts.push(e.draft.filename);
                    return parts.join(" · ");
                  }
                  if (e.kind === "plugin" && e.pluginName) {
                    return `${categoryName(e.template.category)} · ${e.pluginName}`;
                  }
                  return e.template.note
                    ? `${categoryName(e.template.category)} · ${e.template.note}`
                    : categoryName(e.template.category);
                };

                return (
                  <NextScroll
                    style={{ flex: 1, minHeight: 0 }}
                    contentStyle={{
                      gap: space[16],
                      paddingHorizontal: space[4],
                      paddingBottom: space[16],
                    }}
                  >
                    <View
                      style={{ ...row, gap: space[12], alignItems: "center" }}
                    >
                      <WinkfoldAvatar
                        seed={avatarSeedFor(template().id)}
                        size={avatar.xl}
                      />
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <NextText variant="body" weight={weight.bold} lines={1}>
                          {template().name}
                        </NextText>
                        <NextText variant="caption" tone="mutedInk" lines={1}>
                          {subtitle()}
                        </NextText>
                        <If when={entry().kind === "catalog"}>
                          <NextText variant="caption" tone="muted" lines={1}>
                            {localizedText(
                              `From ${templateSource.repo} · ${templateSource.license}`,
                              `来自 ${templateSource.repo} · ${templateSource.license}`,
                            )}
                          </NextText>
                        </If>
                        <If
                          when={entry().kind === "plugin" && entry().pluginName}
                        >
                          <NextText variant="caption" tone="mutedInk" lines={1}>
                            {`${localizedText("Parent plugin", "所属插件")}: ${entry().pluginName}`}
                          </NextText>
                        </If>
                      </View>
                    </View>

                    <If when={template().summary}>
                      <NextText variant="small" tone="mutedInk">
                        {template().summary}
                      </NextText>
                    </If>

                    <If
                      when={
                        template().owns.length > 0 ||
                        template().doesNotOwn.length > 0 ||
                        template().needsApproval.length > 0
                      }
                    >
                      <TonalCard
                        variant="surface"
                        style={{ padding: space[12], gap: space[12] }}
                      >
                        {renderBullets(
                          localizedText("Owns", "负责"),
                          template().owns,
                          template(),
                        )}
                        {renderBullets(
                          localizedText("Does not own", "不负责"),
                          template().doesNotOwn,
                          template(),
                        )}
                        {renderBullets(
                          localizedText("Asks you first", "需先确认"),
                          template().needsApproval,
                          template(),
                        )}
                      </TonalCard>
                    </If>

                    {/* Placeholders */}
                    <If when={placeholders().length > 0}>
                      <View style={{ gap: space[8] }}>
                        <Each of={placeholders()} key={(key) => key}>
                          {(key) => (
                            <View style={{ gap: space[4] }}>
                              <NextText
                                variant="caption"
                                tone="mutedInk"
                                weight={weight.strong}
                              >
                                {key()}
                              </NextText>
                              <Input
                                testID={`next-template-placeholder-${key()}`}
                                accessibilityLabel={key()}
                                placeholder={`{${key()}}`}
                                value={values()[key()] ?? ""}
                                onChange={({ value }) =>
                                  values.update((prev) => ({
                                    ...prev,
                                    [key()]: value,
                                  }))
                                }
                                focusStyle={{ borderColor: c().strong }}
                                style={inputStyle()}
                              />
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>

                    {/* Instructions preview / editor */}
                    <TonalCard
                      testID="next-template-instructions"
                      variant="surface"
                      style={{ padding: space[12], gap: space[8] }}
                    >
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          gap: space[8],
                        }}
                      >
                        <NextText
                          variant="small"
                          tone="mutedInk"
                          weight={weight.strong}
                        >
                          {localizedText(
                            "Instructions it gets",
                            "将获得的指令",
                          )}
                        </NextText>
                        <View style={{ ...row, gap: space[4] }}>
                          <If when={editedInstructions() !== undefined}>
                            <View
                              role="button"
                              accessibilityLabel={localizedText(
                                "Reset",
                                "重置",
                              )}
                              onPress={() => editedInstructions.set(undefined)}
                              hoverStyle={{ backgroundColor: el().cardHover }}
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                paddingVertical: space[2],
                                paddingHorizontal: space[8],
                                borderRadius: radius.sm,
                                cursor: "pointer",
                              }}
                            >
                              <NextChromeText>
                                <NextText variant="caption" tone="mutedInk">
                                  {localizedText("Reset", "重置")}
                                </NextText>
                              </NextChromeText>
                            </View>
                          </If>
                          <View
                            testID="next-template-edit-instructions-btn"
                            role="button"
                            accessibilityLabel={
                              editingInstructions()
                                ? localizedText("Preview", "预览")
                                : localizedText("Edit", "编辑")
                            }
                            onPress={() =>
                              editingInstructions.set(!editingInstructions())
                            }
                            hoverStyle={{ backgroundColor: el().cardHover }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              paddingVertical: space[2],
                              paddingHorizontal: space[8],
                              borderRadius: radius.sm,
                              cursor: "pointer",
                            }}
                          >
                            <NextChromeText>
                              <NextText
                                variant="caption"
                                weight={weight.medium}
                              >
                                {editingInstructions()
                                  ? localizedText("Preview", "预览")
                                  : localizedText("Edit", "编辑")}
                              </NextText>
                            </NextChromeText>
                          </View>
                        </View>
                      </View>

                      <If
                        when={editingInstructions()}
                        else={
                          <NextMarkdown
                            text={{ text: renderedInstructions(entry()) }}
                            variant="small"
                          />
                        }
                      >
                        <Input
                          testID="next-template-instructions-input"
                          accessibilityLabel={localizedText(
                            "Instructions it gets",
                            "将获得的指令",
                          )}
                          multiline
                          submitBehavior="newline"
                          value={renderedInstructions(entry())}
                          onChange={({ value }) =>
                            editedInstructions.set(value)
                          }
                          focusStyle={{ borderColor: c().strong }}
                          style={{
                            ...textStyle(type("small")),
                            fontFamily: monoFontFamily(fonts(), nextMonoFont),
                            color: c().ink,
                            placeholderColor: c().faint,
                            caretColor: c().ink,
                            backgroundColor: el().isDark
                              ? el().input
                              : c().canvas,
                            borderWidth: border.hair,
                            borderColor: c().border,
                            borderRadius: radius.md,
                            minHeight: instructionsMinHeight,
                            paddingHorizontal: space[12],
                            paddingVertical: space[8],
                          }}
                        />
                      </If>
                    </TonalCard>

                    {/* Agent Name */}
                    <View style={{ gap: space[4] }}>
                      <NextText
                        variant="small"
                        tone="mutedInk"
                        weight={weight.strong}
                      >
                        {localizedText("Name", "名称")}
                      </NextText>
                      <Input
                        testID="next-template-name"
                        accessibilityLabel={localizedText("Name", "名称")}
                        placeholder={uniqueNameFor(template().name)}
                        value={name()}
                        onChange={({ value }) => name.set(value)}
                        focusStyle={{
                          borderColor: nameTaken() ? c().red : c().strong,
                        }}
                        style={inputStyle(nameTaken())}
                      />
                      <If when={nameTaken()}>
                        <NextText variant="caption" tone="red">
                          {localizedText(
                            "An agent with this name already exists.",
                            "已有同名智能体。",
                          )}
                        </NextText>
                      </If>
                    </View>

                    {/* Machine & Runtime */}
                    <View
                      style={{
                        ...row,
                        gap: space[12],
                        alignItems: "flex-start",
                        flexWrap: "wrap",
                      }}
                    >
                      <If when={machines().length > 0}>
                        <View
                          style={{
                            flex: 1,
                            minWidth: templateListWidth,
                            gap: space[4],
                          }}
                        >
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {localizedText("Machine", "运行机器")}
                          </NextText>
                          <NextSelect
                            testID="next-template-machine-select"
                            label={localizedText("Machine", "运行机器")}
                            value={effectiveMachineId()}
                            fullWidth
                            options={[
                              ...(isExternalRuntime(runtime())
                                ? []
                                : [
                                    {
                                      value: "",
                                      label: localizedText("Default", "默认"),
                                    },
                                  ]),
                              ...machines().map((m) => ({
                                value: m.id,
                                label: m.name,
                              })),
                            ]}
                            onChange={(v) => {
                              if (isExternalRuntime(runtime()) && !v) return;
                              machineId.set(v);
                            }}
                          />
                        </View>
                      </If>

                      <View
                        style={{
                          flex: 1,
                          minWidth: templateListWidth,
                          gap: space[4],
                        }}
                      >
                        <NextText
                          variant="small"
                          tone="mutedInk"
                          weight={weight.strong}
                        >
                          {localizedText("Runtime", "运行时")}
                        </NextText>
                        <NextSelect
                          testID="next-template-runtime-select"
                          label={localizedText("Runtime", "运行时")}
                          value={runtime()}
                          fullWidth
                          freezeOrderWhileOpen
                          options={runtimeOptions()}
                          onChange={(next) => {
                            runtime.set(next);
                            model.set("");
                            thinkingLevel.set(
                              keptLevel(
                                agentThinking(next, "", {
                                  runtimes: installedRuntimes(),
                                }),
                                thinkingLevel(),
                              ),
                            );
                          }}
                        />
                        <If when={runtimeHint()}>
                          {(hint) => (
                            <NextText variant="caption" tone="muted">
                              {hint()}
                            </NextText>
                          )}
                        </If>
                      </View>
                    </View>

                    {/* Model & Thinking */}
                    <View style={{ gap: space[8] }}>
                      <NextText
                        variant="small"
                        tone="mutedInk"
                        weight={weight.strong}
                      >
                        {localizedText("Model", "模型")}
                      </NextText>

                      <If
                        when={noEtaModels()}
                        else={
                          <If
                            when={isExternalRuntime(runtime())}
                            else={
                              <NextSelect
                                testID="next-template-model-select"
                                label={localizedText("Model", "模型")}
                                value={effectiveModelValue()}
                                fullWidth
                                options={[
                                  ...configuredModels().map((m) => ({
                                    value: m.id,
                                    label: m.label,
                                  })),
                                  ...(effectiveModelValue() &&
                                  !configuredModels().some(
                                    (m) => m.id === effectiveModelValue(),
                                  )
                                    ? [
                                        {
                                          value: effectiveModelValue(),
                                          label: effectiveModelValue(),
                                        },
                                      ]
                                    : []),
                                ]}
                                onChange={(v) => {
                                  model.set(v);
                                  thinkingLevel.set(
                                    keptLevel(thinkingSpec(), thinkingLevel()),
                                  );
                                }}
                              />
                            }
                          >
                            <If
                              when={modelPickerState() === "loading"}
                              else={
                                <If
                                  when={modelPickerState() === "select"}
                                  else={
                                    <Input
                                      testID="next-template-model-input"
                                      accessibilityLabel={localizedText(
                                        "Model",
                                        "模型",
                                      )}
                                      placeholder={uiText("modelDefault")}
                                      value={model()}
                                      onChange={({ value }) => {
                                        model.set(value);
                                        thinkingLevel.set(
                                          keptLevel(
                                            agentThinking(runtime(), value, {
                                              runtimes: installedRuntimes(),
                                            }),
                                            thinkingLevel(),
                                          ),
                                        );
                                      }}
                                      focusStyle={{ borderColor: c().strong }}
                                      style={inputStyle()}
                                    />
                                  }
                                >
                                  <NextSelect
                                    testID="next-template-model-select"
                                    label={localizedText("Model", "模型")}
                                    value={model()}
                                    fullWidth
                                    options={[
                                      {
                                        value: "",
                                        label: uiText("modelDefault"),
                                      },
                                      ...(external()?.models ?? []).map(
                                        (m) => ({
                                          value: m.id,
                                          label: m.name || m.id,
                                        }),
                                      ),
                                    ]}
                                    onChange={(v) => {
                                      model.set(v);
                                      thinkingLevel.set(
                                        keptLevel(
                                          thinkingSpec(),
                                          thinkingLevel(),
                                        ),
                                      );
                                    }}
                                  />
                                </If>
                              }
                            >
                              <View style={{ ...row, gap: space[8] }}>
                                <NextSpinner size={icon.sm} />
                                <NextText variant="small" tone="muted">
                                  {uiText("loadingModels")}
                                </NextText>
                              </View>
                            </If>
                            <If when={modelPickerState() === "error"}>
                              <View
                                role="button"
                                accessibilityLabel={uiText("retry")}
                                onPress={() => void reprobe()}
                                hoverStyle={{ backgroundColor: el().cardHover }}
                                focusVisibleStyle={focusRing(c())}
                                style={{
                                  ...row,
                                  alignSelf: "flex-start",
                                  gap: space[4],
                                  paddingVertical: space[4],
                                  paddingHorizontal: space[8],
                                  borderRadius: radius.sm,
                                  cursor: "pointer",
                                }}
                              >
                                <NextChromeText>
                                  <KubaiIcon name="refresh" sm />
                                  <NextText variant="caption" tone="mutedInk">
                                    {uiText("retry")}
                                  </NextText>
                                </NextChromeText>
                              </View>
                            </If>
                          </If>
                        }
                      >
                        <NextStatusBanner
                          tone="warning"
                          compact
                          message={localizedText(
                            "Add a model service first.",
                            "请先添加模型服务。",
                          )}
                          trailing={
                            <View
                              testID="next-template-model-services-btn"
                              role="button"
                              accessibilityLabel={localizedText(
                                "Model services",
                                "模型服务",
                              )}
                              onPress={props.onModelServices}
                              hoverStyle={{ opacity: opacity.hover }}
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                ...row,
                                height: control.sm,
                                paddingHorizontal: space[12],
                                borderRadius: radius.md,
                                backgroundColor: c().button,
                                cursor: "pointer",
                              }}
                            >
                              <NextChromeText>
                                <NextText
                                  variant="caption"
                                  tone="buttonInk"
                                  weight={weight.strong}
                                >
                                  {localizedText("Model services", "模型服务")}
                                </NextText>
                              </NextChromeText>
                            </View>
                          }
                        />
                      </If>

                      <If when={thinkingSpec().levels.length > 0}>
                        <View style={{ gap: space[4] }}>
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {uiText("thinkingLevel")}
                          </NextText>
                          <NextSelect
                            testID="next-template-thinking-select"
                            label={uiText("thinkingLevel")}
                            value={thinkingLevel() ?? ""}
                            fullWidth
                            options={[
                              { value: "", label: uiText("modelDefault") },
                              ...thinkingSpec().levels.map((lvl) => ({
                                value: lvl,
                                label: lvl,
                              })),
                            ]}
                            onChange={(v) =>
                              thinkingLevel.set(v ? (v as ThinkingLevel) : null)
                            }
                          />
                        </View>
                      </If>
                    </View>

                    {/* Plugins checklist + Market & Configure links */}
                    <View style={{ gap: space[8] }}>
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          gap: space[8],
                        }}
                      >
                        <NextText
                          variant="small"
                          tone="mutedInk"
                          weight={weight.strong}
                        >
                          {uiText("plugins")}
                        </NextText>
                        <View
                          testID="next-template-browse-market-btn"
                          role="button"
                          accessibilityLabel={localizedText(
                            "Browse the market",
                            "浏览市场",
                          )}
                          onPress={props.onOpenMarket}
                          hoverStyle={{ backgroundColor: el().cardHover }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingVertical: space[2],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <NextText variant="caption" tone="blue">
                              {localizedText("Browse the market", "浏览市场")}
                            </NextText>
                          </NextChromeText>
                        </View>
                      </View>

                      <If when={missingDraftPlugins(entry()).length > 0}>
                        <NextText variant="caption" tone="warningInk">
                          {`${localizedText("Not installed: ", "未安装：")}${missingDraftPlugins(entry()).join(", ")}`}
                        </NextText>
                      </If>

                      <View style={{ gap: space[4] }}>
                        <Each of={installedPlugins()} key={(p) => p.name}>
                          {(plugin) => {
                            const needsConfig = () =>
                              plugin().enabled &&
                              plugin().state === "needs_config";
                            const checked = () =>
                              !needsConfig() &&
                              selectedPlugins().includes(plugin().name);
                            const toggle = () => {
                              if (needsConfig()) return;
                              selectedPlugins.update((list) =>
                                list.includes(plugin().name)
                                  ? list.filter((p) => p !== plugin().name)
                                  : [...list, plugin().name],
                              );
                            };
                            return (
                              <View
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  gap: space[8],
                                  paddingVertical: space[4],
                                  paddingHorizontal: space[8],
                                  borderRadius: radius.md,
                                  backgroundColor: checked()
                                    ? el().cardActive
                                    : el().recessed,
                                }}
                              >
                                <View
                                  role="checkbox"
                                  accessibilityLabel={plugin().name}
                                  accessibilityState={{
                                    checked: checked(),
                                    disabled: needsConfig(),
                                  }}
                                  onPress={toggle}
                                  focusVisibleStyle={
                                    needsConfig() ? undefined : focusRing(c())
                                  }
                                  style={{
                                    ...row,
                                    flex: 1,
                                    minWidth: 0,
                                    gap: space[8],
                                    opacity: needsConfig()
                                      ? opacity.disabled
                                      : 1,
                                    cursor: needsConfig()
                                      ? "default"
                                      : "pointer",
                                  }}
                                >
                                  <NextChromeText>
                                    <View
                                      style={{
                                        opacity: checked() ? 1 : opacity.muted,
                                      }}
                                    >
                                      <KubaiIcon
                                        name={checked() ? "check" : "plugins"}
                                        sm
                                      />
                                    </View>
                                    <NextText
                                      variant="small"
                                      weight={
                                        checked()
                                          ? weight.strong
                                          : weight.medium
                                      }
                                      lines={1}
                                    >
                                      {plugin().name}
                                    </NextText>
                                  </NextChromeText>
                                </View>
                                <If when={needsConfig()}>
                                  <View
                                    role="button"
                                    accessibilityLabel={localizedText(
                                      "Configure",
                                      "配置",
                                    )}
                                    onPress={() =>
                                      props.onOpenPlugins(plugin().name)
                                    }
                                    hoverStyle={{
                                      backgroundColor: el().cardHover,
                                    }}
                                    focusVisibleStyle={focusRing(c())}
                                    style={{
                                      paddingVertical: space[2],
                                      paddingHorizontal: space[8],
                                      borderRadius: radius.sm,
                                      cursor: "pointer",
                                    }}
                                  >
                                    <NextChromeText>
                                      <NextText
                                        variant="caption"
                                        tone="blue"
                                        weight={weight.medium}
                                      >
                                        {localizedText("Configure", "配置")}
                                      </NextText>
                                    </NextChromeText>
                                  </View>
                                </If>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </View>
                  </NextScroll>
                );
              }}
            </If>
          </View>
        </View>
      </Modal>

      {/* Paste YAML/JSON/Markdown Bot Definition Sub-Modal */}
      <If when={pasteOpen()}>
        <Modal
          testID="next-template-paste-modal"
          title={localizedText("Paste", "粘贴")}
          width={pasteModalWidth}
          onClose={() => pasteOpen.set(false)}
          footer={
            <>
              <View />
              <View style={{ ...row, gap: space[8] }}>
                <View
                  role="button"
                  accessibilityLabel={uiText("cancel")}
                  onPress={() => pasteOpen.set(false)}
                  hoverStyle={{ backgroundColor: el().cardHover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <NextText variant="small" tone="mutedInk">
                      {uiText("cancel")}
                    </NextText>
                  </NextChromeText>
                </View>
                <View
                  testID="next-template-paste-submit"
                  role="button"
                  accessibilityLabel={localizedText(
                    "Parse & load",
                    "解析并加载",
                  )}
                  onPress={submitPaste}
                  hoverStyle={{ opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <NextText
                      variant="small"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      {localizedText("Parse & load", "解析并加载")}
                    </NextText>
                  </NextChromeText>
                </View>
              </View>
            </>
          }
        >
          <View style={{ gap: space[12] }}>
            <View style={{ gap: space[4] }}>
              <NextText variant="caption" tone="muted" weight={weight.strong}>
                {localizedText("Filename (optional)", "文件名（可选）")}
              </NextText>
              <Input
                accessibilityLabel={localizedText(
                  "Filename (optional)",
                  "文件名（可选）",
                )}
                placeholder="ops-bot.yaml"
                value={pasteFilename()}
                onChange={({ value }) => pasteFilename.set(value)}
                focusStyle={{ borderColor: c().strong }}
                style={inputStyle()}
              />
            </View>
            <View style={{ gap: space[4] }}>
              <NextText variant="caption" tone="muted" weight={weight.strong}>
                {localizedText("Bot definition", "智能体定义")}
              </NextText>
              <Input
                accessibilityLabel={localizedText(
                  "Bot definition",
                  "智能体定义",
                )}
                multiline
                submitBehavior="newline"
                value={pasteText()}
                onChange={({ value }) => {
                  pasteText.set(value);
                  pasteError.set("");
                }}
                focusStyle={{
                  borderColor: pasteError() ? c().red : c().strong,
                }}
                style={{
                  ...textStyle(type("small")),
                  fontFamily: monoFontFamily(fonts(), nextMonoFont),
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                  backgroundColor: el().isDark ? el().input : c().canvas,
                  borderWidth: border.hair,
                  borderColor: pasteError() ? c().red : c().border,
                  borderRadius: radius.md,
                  height: pasteInputHeight,
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                }}
              />
            </View>
            <If when={pasteError()}>
              {(err) => (
                <View testID="next-paste-error">
                  <NextText variant="small" tone="red">
                    {err()}
                  </NextText>
                </View>
              )}
            </If>
          </View>
        </Modal>
      </If>
    </>
  );
}
