import type {
  MachineView,
  PluginView,
  SkillList,
  SkillSummary,
  SkillTarget,
} from "@eta/client-contracts";
import type { JSX, ViewRef } from "nsh";
import type { NextSkillCall } from "./skill-detail";
import type { UnifiedSkillItem } from "./skill-helpers";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  signal,
  untracked,
  View,
  windowSize,
} from "nsh";
import { Input } from "nsh/base";
import { skillsApi } from "../../../api/domains/skills";
import { useSubmit } from "../../../api/use-submit";
import { PaneHandle } from "../../../app/split-pane";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  NEXT_DESKTOP_WIDTH,
  NEXT_PHONE_WIDTH,
} from "../../../shared/next-responsive";
import {
  fallbackInnerAvailableWidth,
  nextInnerRailLimits,
  nextInnerRailWidth,
} from "../../../shared/next-sidebar-width";
import { createLeavingSnapshot } from "../../../shared/push-transition";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextEmptyState,
  NextListSkeleton,
  NextPopover,
  NextScroll,
  NextText,
} from "../../ui";
import { PushStack } from "../../ui/push-stack";
import { SkillCreateModal } from "./skill-create-modal";
import { NextPluginSkillDetail, NextSkillDetail } from "./skill-detail";
import { buildSkillMarkdown, skillSlug } from "./skill-helpers";

const targetMenuWidth = 248;
const targetChipMaxWidth = 128; // design-value: target chip sits beside path caption with room for host/project names
const dotSize = 6;

type ScopeFilter = "all" | "project" | "personal" | "plugin";

export function NextSkillsScene(props: {
  headerLeading?: JSX.Element;
  retry?: number;
  initialSkill?: { name: string; pluginName?: string };
  onBusy?: (busy: boolean) => void;
  onCountChange?: (count: number) => void;
  onOpenPlugin: (pluginName: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const type = textFaces();
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const isStacked = () => windowSize().width < NEXT_DESKTOP_WIDTH;
  const containerWidth = signal(0);
  const availableWidth = () =>
    containerWidth() > 0
      ? containerWidth()
      : fallbackInnerAvailableWidth(windowSize().width);
  const railLimits = () => nextInnerRailLimits(availableWidth());
  const railWidth = () => nextInnerRailWidth(availableWidth());

  follow(() => "machines");
  follow(() => "plugins");

  const device = signal("");
  const projectId = signal("");
  const scopeFilter = signal<ScopeFilter>("all");
  const query = signal("");
  const targetOpen = signal(false);
  const createOpen = signal(false);
  const pathCopied = signal(false);

  const personalEntries = signal<SkillSummary[]>([]);
  const personalRoot = signal("");
  const personalTarget = signal<SkillTarget>();
  const personalMissing = signal(false);

  const projectEntries = signal<SkillSummary[]>([]);
  const projectRoot = signal("");
  const projectTarget = signal<SkillTarget>();
  const projectMissing = signal(false);

  const selectedKey = signal("");
  const focusedKey = signal("");
  const loading = signal(false);
  /** Why a place could not be read: the other place and the plugins' skills are still listed. */
  const failures = signal<{ personal?: unknown; project?: unknown }>({});
  /** The failure that matters to what is listed now. */
  const failure = () => {
    const filter = scopeFilter();
    if (filter === "plugin") return undefined;
    if (filter !== "all") return failures()[filter];
    return failures().project ?? failures().personal;
  };
  const retry = signal(0);
  const rowRefs = new Map<string, ViewRef>();
  // The detail that asked keeps its own guard against a second press.
  const create = useSubmit(skillsApi.mutations.create, {
    errorPolicy: "inline",
    lock: "open",
  });

  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    if (copyTimer) clearTimeout(copyTimer);
  });

  const available = () => host.can("skills.list");
  const devices = computed(() =>
    host
      .list<MachineView>("machines")
      .filter((item) => item.kind === "primary" || item.kind === "daemon")
      .sort(
        (a, b) => Number(b.kind === "primary") - Number(a.kind === "primary"),
      ),
  );
  const machine = () =>
    devices().find((item) => item.id === device()) ?? devices()[0];
  const projects = () =>
    host
      .projects()
      .filter(
        (item) =>
          item.kind === "project" &&
          !item.archived &&
          (item.machineId === machine()?.id ||
            (!item.machineId && machine()?.kind === "primary")),
      );
  const project = () =>
    projects().find((item) => item.id === projectId()) ?? projects()[0];

  const machineLabel = () =>
    machine() ? machine()!.name : uiText("skillHost");

  const targetChipLabel = () => {
    const m = machine()?.name ?? uiText("skillHost");
    const p = project()?.name;
    return p ? `${m} · ${p}` : m;
  };

  const personalLocation = computed(() => {
    const current = machine();
    if (!available() || !current?.home) return "";
    return JSON.stringify({
      machineId: current.id,
      home: current.home,
      scope: "personal",
    } satisfies SkillTarget);
  });

  const projectLocation = computed(() => {
    const current = machine();
    const currentProject = project();
    if (!available() || !current?.home || !currentProject) return "";
    return JSON.stringify({
      machineId: current.id,
      home: current.home,
      scope: "project",
      projectId: currentProject.id,
    } satisfies SkillTarget);
  });

  const filesAt =
    (target: SkillTarget): NextSkillCall =>
    async <T,>(action: string, input: Record<string, unknown>) =>
      (await host.call<{ result: T }>("skills", action, { target, input }))
        .result;

  async function loadAllPages(initialTarget: SkillTarget): Promise<{
    target: SkillTarget;
    root: string;
    exists: boolean;
    entries: SkillSummary[];
  }> {
    const loaded: SkillSummary[] = [];
    let offset: number | null = 0;
    let resolvedTarget = initialTarget;
    let root = "";
    let exists = true;
    do {
      const reply: { target: SkillTarget; result: SkillList } = await host.call(
        "skills",
        "list",
        {
          target: resolvedTarget,
          input: { offset },
        },
      );
      loaded.push(...reply.result.entries);
      if (reply.result.root) root = reply.result.root;
      if (!reply.result.exists) exists = false;
      resolvedTarget = reply.target;
      offset = reply.result.next;
    } while (offset !== null);
    return { target: resolvedTarget, root, exists, entries: loaded };
  }

  effect(() => {
    const pKey = personalLocation();
    const projKey = projectLocation();
    retry();
    void props.retry;
    host.subscriptionWire();
    personalEntries.set([]);
    personalRoot.set("");
    personalTarget.set(undefined);
    personalMissing.set(false);
    projectEntries.set([]);
    projectRoot.set("");
    projectTarget.set(undefined);
    projectMissing.set(false);
    failures.set({});

    const anyLocation = Boolean(pKey || projKey);
    loading.set(anyLocation);
    untracked(() => props.onBusy?.(anyLocation));
    if (!anyLocation) return;

    let active = true;
    cleanup(() => {
      active = false;
    });

    void (async () => {
      try {
        const tasks: Promise<void>[] = [];
        if (pKey) {
          const target = JSON.parse(pKey) as SkillTarget;
          tasks.push(
            loadAllPages(target).then((res) => {
              if (!active) return;
              personalTarget.set(res.target);
              personalRoot.set(res.root);
              personalMissing.set(!res.exists);
              personalEntries.set(res.entries);
            }),
          );
        }
        if (projKey) {
          const target = JSON.parse(projKey) as SkillTarget;
          tasks.push(
            loadAllPages(target).then((res) => {
              if (!active) return;
              projectTarget.set(res.target);
              projectRoot.set(res.root);
              projectMissing.set(!res.exists);
              projectEntries.set(res.entries);
            }),
          );
        }
        const results = await Promise.allSettled(tasks);
        if (!active) return;
        const places = [
          ...(pKey ? (["personal"] as const) : []),
          ...(projKey ? (["project"] as const) : []),
        ];
        failures.set(
          Object.fromEntries(
            results.flatMap((result, index) =>
              result.status === "rejected"
                ? [[places[index]!, result.reason ?? new Error("failed")]]
                : [],
            ),
          ),
        );
      } finally {
        if (active) {
          loading.set(false);
          untracked(() => props.onBusy?.(false));
        }
      }
    })();
  });

  // Unify filesystem skills (project & personal) + plugin-bundled skills with shadowing cues
  const allItems = computed<UnifiedSkillItem[]>(() => {
    const out: UnifiedSkillItem[] = [];
    const projNameSet = new Set<string>();
    const persNameSet = new Set<string>();
    const pTarget = personalTarget();
    const projTarget = projectTarget();
    const projLabel = project()?.name ?? uiText("project2");

    if (projTarget) {
      for (const entry of projectEntries()) {
        projNameSet.add(entry.name.toLowerCase());
        out.push({
          kind: "fs",
          key: `project:${entry.path}`,
          name: entry.name,
          description: entry.description,
          scope: "project",
          scopeLabel: projLabel,
          summary: entry,
          root: projectRoot(),
          target: projTarget,
        });
      }
    }

    if (pTarget) {
      for (const entry of personalEntries()) {
        const lower = entry.name.toLowerCase();
        persNameSet.add(lower);
        out.push({
          kind: "fs",
          key: `personal:${entry.path}`,
          name: entry.name,
          description: entry.description,
          scope: "personal",
          scopeLabel: uiText("personal"),
          summary: entry,
          root: personalRoot(),
          target: pTarget,
          shadowedBy: projNameSet.has(lower) ? uiText("project2") : undefined,
        });
      }
    }

    const plugins = host.list<PluginView>("plugins");
    for (const pl of plugins) {
      for (const sk of pl.skills ?? []) {
        const lower = sk.name.toLowerCase();
        const shadowedBy = projNameSet.has(lower)
          ? uiText("project2")
          : persNameSet.has(lower)
            ? uiText("personal")
            : undefined;
        out.push({
          kind: "plugin",
          key: `plugin:${pl.name}:${sk.name}`,
          name: sk.name,
          description: sk.description,
          scope: "plugin",
          pluginName: pl.name,
          pluginEnabled: pl.enabled,
          pluginState: pl.state,
          shadowedBy,
        });
      }
    }

    return out;
  });

  const visible = computed(() => {
    const filter = scopeFilter();
    const term = query().trim().toLowerCase();
    return allItems().filter((item) => {
      if (filter !== "all" && item.scope !== filter) return false;
      if (!term) return true;
      const origin =
        item.kind === "plugin"
          ? `plugin ${item.pluginName}`
          : item.scope === "project"
            ? `project ${item.scopeLabel}`
            : "personal";
      return `${item.name} /${item.name} ${item.description} ${origin}`
        .toLowerCase()
        .includes(term);
    });
  });

  effect(() => {
    const count = allItems().length;
    untracked(() => props.onCountChange?.(count));
  });

  // Handle deep-link from InstalledScene
  let appliedDeepLink = "";
  effect(() => {
    const init = props.initialSkill;
    if (!init) return;
    const token = `${init.pluginName ?? ""}:${init.name}`;
    if (token === appliedDeepLink) return;
    const list = allItems();
    const match = init.pluginName
      ? list.find(
          (item) =>
            item.kind === "plugin" &&
            item.pluginName === init.pluginName &&
            item.name === init.name,
        )
      : list.find((item) => item.name === init.name);
    if (match) {
      appliedDeepLink = token;
      selectedKey.set(match.key);
      if (scopeFilter() !== "all" && scopeFilter() !== match.scope) {
        scopeFilter.set("all");
      }
    }
  });

  const selected = computed(() => {
    const key = selectedKey();
    if (!key) return undefined;
    return allItems().find((item) => item.key === key);
  });
  const leavingSkill = createLeavingSnapshot(() => selected());

  const activeRootCaption = () => {
    const f = scopeFilter();
    if (f === "project")
      return (
        projectRoot() ||
        (project() ? `${project()!.display}/.agents/skills` : "")
      );
    if (f === "personal")
      return (
        personalRoot() ||
        (machine()?.home ? `${machine()!.home}/.agents/skills` : "")
      );
    if (f === "plugin") return uiText("skillScopePlugins");
    return (
      personalRoot() ||
      projectRoot() ||
      (machine()?.home ? `${machine()!.home}/.agents/skills` : "")
    );
  };

  const refresh = () => {
    retry.update((value) => value + 1);
  };

  const copyRootPath = () => {
    const text = activeRootCaption();
    if (!text) return;
    void Clipboard.writeText(text).then(() => {
      pathCopied.set(true);
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => pathCopied.set(false), 1600);
    });
  };

  async function copyToPersonal(
    name: string,
    textOrDescription: string,
    isFullMarkdown: boolean,
  ) {
    const target = personalTarget();
    if (!target) return;
    const slug = skillSlug(name) || "skill-copy";
    const text = isFullMarkdown
      ? textOrDescription
      : buildSkillMarkdown({
          name: slug,
          description: textOrDescription,
          body: `# ${slug}\n\n${textOrDescription}\n`,
        });
    await create.run(
      { target, input: { skill: slug, text } },
      {
        onSuccess: (reply) => {
          selectedKey.set(`personal:${reply.result.path}`);
          refresh();
        },
      },
    );
  }

  const activeFocusKey = () => {
    const list = visible();
    const cur = focusedKey();
    if (cur && list.some((n) => n.key === cur)) return cur;
    const sel = selectedKey();
    if (sel && list.some((n) => n.key === sel)) return sel;
    return list[0]?.key ?? "";
  };

  const focusOption = (key: string) => {
    focusedKey.set(key);
    rowRefs.get(key)?.focus?.();
  };

  const handleOptionKeyDown = (item: UnifiedSkillItem, event: unknown) => {
    const ev = event as {
      key?: string;
      isComposing?: boolean;
      preventDefault?: () => void;
    };
    if (ev.isComposing || !ev.key) return;
    const list = visible();
    const idx = list.findIndex((x) => x.key === item.key);
    if (idx < 0) return;

    if (ev.key === "ArrowDown") {
      ev.preventDefault?.();
      const next = list[idx + 1];
      if (next) {
        focusOption(next.key);
        selectedKey.set(next.key);
      }
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault?.();
      const prev = list[idx - 1];
      if (prev) {
        focusOption(prev.key);
        selectedKey.set(prev.key);
      }
    } else if (ev.key === "Home") {
      ev.preventDefault?.();
      const first = list[0];
      if (first) {
        focusOption(first.key);
        selectedKey.set(first.key);
      }
    } else if (ev.key === "End") {
      ev.preventDefault?.();
      const last = list.at(-1);
      if (last) {
        focusOption(last.key);
        selectedKey.set(last.key);
      }
    } else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault?.();
      selectedKey.set(item.key);
    }
  };

  const scopePills: { value: ScopeFilter; label: () => string }[] = [
    { value: "all", label: () => uiText("skillScopeAll") },
    { value: "project", label: () => uiText("project2") },
    { value: "personal", label: () => uiText("personal") },
    { value: "plugin", label: () => uiText("skillScopePlugins") },
  ];

  const emptyCopy = (): { title: string; hint?: string; search?: boolean } => {
    if (!available() && allItems().length === 0) {
      return {
        title: uiText("thisHostDoesNotProvideSkill"),
        hint: uiText("loadFailedUnsupported"),
      };
    }
    if (query().trim()) {
      return {
        title: uiText("noMatchingSkills", { query: query().trim() }),
        hint: uiText("skillEmptyFiltered"),
        search: true,
      };
    }
    if (scopeFilter() === "project" && !project()) {
      return {
        title: uiText("skillChooseProject"),
        hint: uiText("skillChooseProjectHint"),
      };
    }
    if (
      (scopeFilter() === "personal" && personalMissing()) ||
      (scopeFilter() === "project" && projectMissing())
    ) {
      return {
        title: uiText("skillDirectoryMissing"),
        hint: uiText("skillDirectoryMissingHint"),
      };
    }
    return {
      title: uiText("noSkillsInThisDirectory"),
      hint: uiText("noSkillsHint"),
    };
  };

  const canCreate = () => Boolean(personalTarget() || projectTarget());

  const renderSkillList = () => (
    <View
      testID="next-skills-rail"
      style={{
        position: "relative",
        width: isStacked() ? undefined : railWidth(),
        flex: isStacked() ? 1 : undefined,
        flexShrink: isStacked() ? undefined : 0,
        backgroundColor: isStacked() ? c().canvas : el().recessed,
        borderRightWidth: isStacked() ? 0 : border.hair,
        borderColor: el().isDark ? el().railBorder : c().border,
        paddingHorizontal: isPhone()
          ? space[12]
          : isStacked()
            ? space[24]
            : space[12],
        gap: space[8],
      }}
    >
      <If when={!isStacked()}>
        <PaneHandle
          pane="sidebar"
          testID="pane-handle-skills"
          max={railLimits().max}
        />
      </If>
      {/* Shared 44px Rail Header: Installed N | Skills M  +  New / Refresh */}
      <View
        style={{
          ...row,
          height: control.touch,
          justifyContent: "space-between",
          alignItems: "center",
          gap: space[8],
          flexShrink: 0,
        }}
      >
        <View style={{ ...row, minWidth: 0, flexShrink: 1 }}>
          {props.headerLeading}
        </View>
        <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
          <If when={canCreate()}>
            <View
              testID="next-skills-new-btn"
              role="button"
              focusable
              accessibilityLabel={uiText("skillNew")}
              onPress={() => createOpen.set(true)}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                width: control.sm,
                height: control.sm,
                borderRadius: radius.md,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="plus" sm tone="muted" />
            </View>
          </If>
          <View
            testID="next-skills-refresh-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("skillReload")}
            onPress={refresh}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              opacity: loading() ? opacity.disabled : 1,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="refresh" sm tone="muted" />
          </View>
        </View>
      </View>

      {/* 28px Search Field */}
      <View
        style={{
          ...row,
          height: control.md,
          paddingHorizontal: space[8],
          borderRadius: radius.lg,
          ...el().cardStyle,
          gap: space[8],
          flexShrink: 0,
        }}
      >
        <KubaiIcon name="search" sm tone="muted" />
        <Input
          testID="next-skills-search"
          accessibilityLabel={uiText("skillSearchPlaceholder")}
          placeholder={uiText("skillSearchPlaceholder")}
          value={query()}
          onChange={({ value }) => query.set(value)}
          style={{
            flex: 1,
            minWidth: 0,
            ...textStyle(type("small")),
            fontFamily: nextSansFont,
            color: c().ink,
            placeholderColor: c().faint,
            caretColor: c().ink,
          }}
        />
      </View>

      {/* Fixed-Height 28px Scope & Target Bar (zero layout jitter) */}
      <View
        style={{
          ...row,
          height: control.md,
          alignItems: "center",
          justifyContent: "space-between",
          gap: space[4],
          flexShrink: 0,
        }}
      >
        <View
          role="tablist"
          accessibilityLabel={uiText("skillScopeAll")}
          style={{
            ...row,
            gap: space[2],
            alignItems: "center",
            flexShrink: 0,
          }}
        >
          <Each of={scopePills} key={(p) => p.value}>
            {(pill) => {
              const active = () => scopeFilter() === pill().value;
              return (
                <View
                  testID={`next-skills-scope-${pill().value}`}
                  role="tab"
                  focusable
                  accessibilityLabel={pill().label()}
                  accessibilityState={{ selected: active() }}
                  onPress={() => scopeFilter.set(pill().value)}
                  hoverStyle={
                    active() ? undefined : { backgroundColor: c().selectedSoft }
                  }
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: active() ? c().selected : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={active() ? "ink" : "muted"}
                    weight={weight.medium}
                  >
                    {pill().label()}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>
      </View>

      {/* Single 24px Root Path Caption + Target Popover Row */}
      <View
        style={{
          ...row,
          height: control.sm,
          alignItems: "center",
          justifyContent: "space-between",
          gap: space[8],
          paddingLeft: space[4],
          flexShrink: 0,
        }}
      >
        <If when={activeRootCaption()} else={<View style={{ flex: 1 }} />}>
          <View
            role="button"
            focusable
            accessibilityLabel={uiText("skillCopyPath")}
            onPress={copyRootPath}
            hoverStyle={{ opacity: opacity.muted }}
            style={{
              flex: 1,
              minWidth: 0,
              justifyContent: "center",
              cursor: "pointer",
              overflow: "hidden",
            }}
          >
            <NextText
              variant="caption"
              tone="faint"
              mono
              lines={1}
              style={{ fontFamily: nextMonoFont }}
            >
              {pathCopied() ? uiText("skillCopied") : activeRootCaption()}
            </NextText>
          </View>
        </If>

        <NextPopover
          open={targetOpen()}
          onOpenChange={targetOpen.set}
          placement="bottom"
          align="end"
          popupStyle={{ width: targetMenuWidth, padding: space[8] }}
          trigger={
            <View
              testID="next-skills-target-btn"
              role="button"
              focusable
              accessibilityLabel={uiText("skillTargetLabel")}
              accessibilityState={{ expanded: targetOpen() }}
              onPress={() => targetOpen.set(!targetOpen())}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.sm,
                maxWidth: targetChipMaxWidth,
                minWidth: 0,
                paddingHorizontal: space[4],
                borderRadius: radius.md,
                alignItems: "center",
                gap: space[2],
                cursor: "pointer",
                flexShrink: 1,
                overflow: "hidden",
              }}
            >
              <NextText
                variant="caption"
                tone="muted"
                lines={1}
                style={{ flexShrink: 1, minWidth: 0 }}
              >
                {targetChipLabel()}
              </NextText>
              <KubaiIcon name="down" sm tone="muted" />
            </View>
          }
        >
          <View style={{ gap: space[8] }}>
            <If when={devices().length > 0}>
              <View style={{ gap: space[4] }}>
                <NextText variant="caption" tone="faint" weight={weight.strong}>
                  {uiText("skillDevice")}
                </NextText>
                <Each of={devices()} key={(d) => d.id}>
                  {(dev) => {
                    const active = () => machine()?.id === dev().id;
                    return (
                      <View
                        role="menuitemradio"
                        focusable
                        accessibilityState={{ checked: active() }}
                        onPress={() => {
                          device.set(dev().id);
                          projectId.set("");
                          targetOpen.set(false);
                        }}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        style={{
                          ...row,
                          height: control.md,
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          alignItems: "center",
                          justifyContent: "space-between",
                          backgroundColor: active()
                            ? c().selected
                            : "transparent",
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="small" lines={1}>
                          {dev().kind === "primary"
                            ? `${dev().name} · ${uiText("skillPrimaryDevice")}`
                            : dev().name}
                        </NextText>
                        <If when={active()}>
                          <KubaiIcon name="check" sm tone="ink" />
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
            <If when={projects().length > 0}>
              <View
                style={{
                  gap: space[4],
                  paddingTop: space[8],
                  borderTopWidth: border.hair,
                  borderColor: c().border,
                }}
              >
                <NextText variant="caption" tone="faint" weight={weight.strong}>
                  {uiText("project2")}
                </NextText>
                <Each of={projects()} key={(p) => p.id}>
                  {(proj) => {
                    const active = () => project()?.id === proj().id;
                    return (
                      <View
                        role="menuitemradio"
                        focusable
                        accessibilityState={{ checked: active() }}
                        onPress={() => {
                          projectId.set(proj().id);
                          targetOpen.set(false);
                        }}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        style={{
                          ...row,
                          height: control.md,
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          alignItems: "center",
                          justifyContent: "space-between",
                          backgroundColor: active()
                            ? c().selected
                            : "transparent",
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="small" lines={1}>
                          {proj().name}
                        </NextText>
                        <If when={active()}>
                          <KubaiIcon name="check" sm tone="ink" />
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
        </NextPopover>
      </View>

      {/* WAI-ARIA Listbox Skill Rows */}
      <NextScroll
        style={{ ...grow, marginHorizontal: -space[12] }}
        scrollbar={false}
      >
        <View
          role="listbox"
          accessibilityLabel={uiText("skillsTab")}
          style={{
            gap: space[4],
            paddingHorizontal: space[12],
            paddingTop: space[2],
            paddingBottom: space[12],
          }}
        >
          <If when={visible().length > 0 && !loading() && failure()}>
            {(problem) => (
              <NextEmptyState
                testID="next-skills-partial-failure"
                size="row"
                status="error"
                loading={null}
                error={{
                  title: uiText("unableToLoadSkills"),
                  description: problemText(problem()),
                  retry: refresh,
                }}
                empty={{ title: "" }}
              />
            )}
          </If>
          <If
            when={visible().length > 0}
            else={
              <NextEmptyState
                testID="next-skills-list-state"
                size="page"
                status={
                  loading()
                    ? "loading"
                    : failure() !== undefined
                      ? "error"
                      : "empty"
                }
                loading={
                  <NextListSkeleton
                    label={uiText("loadingSkills")}
                    compact
                    rows={5}
                  />
                }
                error={{
                  title: uiText("unableToLoadSkills"),
                  description: problemText(failure()),
                  retry: refresh,
                }}
                empty={{
                  icon: "file",
                  title: emptyCopy().title,
                  description: emptyCopy().hint,
                  actions: emptyCopy().search
                    ? [
                        {
                          label: uiText("clearSearch"),
                          onPress: () => query.set(""),
                        },
                      ]
                    : undefined,
                }}
                announce={emptyCopy().search}
              />
            }
          >
            <Each of={visible()} key={(item) => item.key}>
              {(item) => {
                const active = () => selectedKey() === item().key;
                const focusable = () => activeFocusKey() === item().key;
                const hasDiag = () => {
                  const entry = item();
                  return (
                    entry.kind === "fs" && entry.summary.diagnostics.length > 0
                  );
                };
                const originText = () => {
                  const entry = item();
                  return entry.kind === "plugin"
                    ? `Plugin · ${entry.pluginName}`
                    : entry.scope === "project"
                      ? uiText("project2")
                      : uiText("personal");
                };
                const rowTestId = () => {
                  const entry = item();
                  return entry.kind === "fs"
                    ? `next-skills-item:${entry.summary.path}`
                    : `next-skills-plugin-item:${entry.pluginName}:${entry.name}`;
                };
                return (
                  <View
                    ref={(elRef) => {
                      const k = item().key;
                      if (elRef) rowRefs.set(k, elRef);
                      else rowRefs.delete(k);
                    }}
                    testID={rowTestId()}
                    role="option"
                    focusable={focusable()}
                    accessibilityLabel={item().name}
                    accessibilityState={{ selected: active() }}
                    onPress={() => {
                      focusedKey.set(item().key);
                      selectedKey.set(item().key);
                    }}
                    onKeyDown={(ev) => handleOptionKeyDown(item(), ev)}
                    hoverStyle={
                      active()
                        ? undefined
                        : { backgroundColor: c().selectedSoft }
                    }
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      ...(active() ? el().cardStyle : el().cardGhostStyle),
                      gap: space[4],
                      cursor: "pointer",
                    }}
                  >
                    <View
                      style={{
                        ...row,
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: space[8],
                      }}
                    >
                      <View
                        style={{
                          ...row,
                          alignItems: "center",
                          gap: space[4],
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        <NextText
                          variant="small"
                          weight={weight.strong}
                          lines={1}
                        >
                          {item().name}
                        </NextText>
                        <If when={hasDiag()}>
                          <View
                            style={{
                              width: dotSize,
                              height: dotSize,
                              borderRadius: radius.sm,
                              backgroundColor: c().warning,
                              flexShrink: 0,
                            }}
                          />
                        </If>
                      </View>
                      <NextText variant="caption" tone="faint" lines={1}>
                        {item().shadowedBy
                          ? uiText("skillReplacedBy", {
                              scope: item().shadowedBy!,
                            })
                          : originText()}
                      </NextText>
                    </View>
                    <NextText
                      variant="caption"
                      tone={item().description ? "muted" : "faint"}
                      lines={2}
                    >
                      {item().description || uiText("skillMissingDescription")}
                    </NextText>
                  </View>
                );
              }}
            </Each>
          </If>
        </View>
      </NextScroll>
    </View>
  );

  const renderSkillDetail = (phoneMode: boolean) => {
    const activeItem = () => (phoneMode ? leavingSkill() : selected());
    return (
      <View style={{ ...grow, minWidth: 0, backgroundColor: c().canvas }}>
        <Each of={activeItem() ? [activeItem()!] : []} key={(item) => item.key}>
          {(item) => {
            const val = item();
            if (val.kind === "plugin") {
              return (
                <NextPluginSkillDetail
                  name={val.name}
                  description={val.description}
                  pluginName={val.pluginName}
                  pluginEnabled={val.pluginEnabled}
                  shadowedBy={val.shadowedBy}
                  canCopyToPersonal={Boolean(personalTarget())}
                  onCopyToPersonal={(name, desc) =>
                    copyToPersonal(name, desc, false)
                  }
                  onOpenPlugin={props.onOpenPlugin}
                  onClose={() => selectedKey.set("")}
                />
              );
            }
            return (
              <NextSkillDetail
                skill={val.summary}
                call={filesAt(val.target)}
                target={val.target}
                location={machineLabel()}
                scope={val.scopeLabel}
                rootPath={val.root}
                shadowedBy={val.shadowedBy}
                canCopyToPersonal={
                  Boolean(personalTarget()) &&
                  (!val.summary.writable || val.scope === "project")
                }
                onCopyToPersonal={(name, text) =>
                  copyToPersonal(name, text, true)
                }
                onSaved={refresh}
                onDeleted={() => {
                  selectedKey.set("");
                  refresh();
                }}
                onClose={() => selectedKey.set("")}
              />
            );
          }}
        </Each>
        <If when={!activeItem()}>
          <NextEmptyState
            testID="next-skills-detail-empty"
            size="page"
            status="empty"
            loading={null}
            error={null}
            empty={{ icon: "file", title: uiText("skillSelect") }}
          />
        </If>
      </View>
    );
  };

  return (
    <View
      testID="next-plugins-skills-scene"
      onLayout={({ bounds }) => containerWidth.set(bounds.size.width)}
      style={{ ...row, ...grow, alignItems: "stretch" }}
    >
      <If when={isStacked()}>
        <PushStack
          testID="next-plugins-skills-phone-stack"
          open={Boolean(selected())}
          animated
          onBack={() => selectedKey.set("")}
          backPriority="detail"
          base={renderSkillList}
          pushed={() => renderSkillDetail(true)}
        />
      </If>

      <If when={!isStacked()}>
        {renderSkillList()}
        {renderSkillDetail(false)}
      </If>

      {/* + New skill Modal */}
      <If when={createOpen()}>
        <SkillCreateModal
          initialScope={scopeFilter() === "project" ? "project" : "personal"}
          personalTarget={personalTarget()}
          personalRoot={personalRoot()}
          projectTarget={projectTarget()}
          projectRoot={projectRoot()}
          onCreated={(_target, path, createdScope) => {
            selectedKey.set(`${createdScope}:${path}`);
            refresh();
          }}
          onClose={() => createOpen.set(false)}
        />
      </If>
    </View>
  );
}
