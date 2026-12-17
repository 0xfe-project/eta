import type {
  MachineView,
  SkillList,
  SkillSummary,
  SkillTarget,
} from "@eta/client-contracts";
import type { NextSkillCall } from "./skill-detail";
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  control,
  nextShadow,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextEmptyState,
  NextListSkeleton,
  NextScroll,
  NextSelect,
  NextText,
  SegControl,
} from "../../ui";
import { NextSkillDetail } from "./skill-detail";

// The classic theme's pages/plugins/skills/list.tsx, rebuilt with the Next UI:
// device / scope / project controls, search, and the desktop list + detail panes.

// design-value: concept v73 .tonal-list width is 312px
const listWidth = 312;

export function NextSkillsScene(props: {
  retry: number;
  onBusy?: (busy: boolean) => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  follow(() => "machines");

  const device = signal("");
  const scope = signal<"personal" | "project">("personal");
  const projectId = signal("");
  const query = signal("");
  const entries = signal<SkillSummary[]>([]);
  const selectedPath = signal("");
  const loading = signal(false);
  const failure = signal<unknown>(undefined);
  const retry = signal(0);
  const resolved = signal<SkillTarget>();
  const missing = signal(false);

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
    machine()
      ? [
          machine()!.name,
          machine()!.kind === "primary" ? uiText("skillPrimaryDevice") : "",
        ]
          .filter(Boolean)
          .join(" ")
      : uiText("skillHost");
  const scopeLabel = () =>
    scope() === "project"
      ? (project()?.name ?? uiText("project2"))
      : uiText("personal");
  const selected = () => entries().find((item) => item.path === selectedPath());
  const showing = () => selected() && resolved();
  const location = computed(() => {
    const current = machine();
    const currentProject = scope() === "project" ? project() : undefined;
    if (
      !available() ||
      !current?.home ||
      (scope() === "project" && !currentProject)
    )
      return "";
    return JSON.stringify({
      machineId: current.id,
      home: current.home,
      scope: scope(),
      projectId: currentProject?.id,
    } satisfies SkillTarget);
  });
  const filesAt =
    (target: SkillTarget): NextSkillCall =>
    async <T,>(action: string, input: Record<string, unknown>) =>
      (await host.call<{ result: T }>("skills", action, { target, input }))
        .result;

  effect(() => {
    const locationKey = location();
    retry();
    void props.retry;
    host.subscriptionWire();
    selectedPath.set("");
    entries.set([]);
    resolved.set(undefined);
    missing.set(false);
    loading.set(Boolean(locationKey));
    untracked(() => props.onBusy?.(Boolean(locationKey)));
    failure.set(undefined);
    if (!locationKey) return;
    let active = true;
    cleanup(() => {
      active = false;
    });
    const target = JSON.parse(locationKey) as SkillTarget;
    void (async () => {
      try {
        const loaded: SkillSummary[] = [];
        let offset: number | null = 0;
        let resolvedTarget = target;
        do {
          const reply: { target: SkillTarget; result: SkillList } =
            await host.call("skills", "list", {
              target: resolvedTarget,
              input: { offset },
            });
          if (!active) return;
          loaded.push(...reply.result.entries);
          if (!reply.result.exists) missing.set(true);
          resolvedTarget = reply.target;
          offset = reply.result.next;
        } while (offset !== null);
        resolved.set(resolvedTarget);
        entries.set(loaded);
      } catch (error) {
        if (active) failure.set(error ?? new Error("failed"));
      } finally {
        if (active) {
          loading.set(false);
          untracked(() => props.onBusy?.(false));
        }
      }
    })();
  });

  const visible = () => {
    const term = query().trim().toLowerCase();
    return entries().filter((entry) =>
      `${entry.name} ${entry.description}`.toLowerCase().includes(term),
    );
  };
  const refresh = () => {
    selectedPath.set("");
    retry.update((value) => value + 1);
  };

  // What the list slot shows with no skills to list: one state at a time,
  // under the controls, as the classic theme draws it.
  const emptyCopy = (): {
    title: string;
    hint?: string;
    search?: boolean;
  } => {
    if (!available())
      return {
        title: uiText("thisHostDoesNotProvideSkill"),
        hint: uiText("loadFailedUnsupported"),
      };
    if (!machine())
      return {
        title: uiText("skillChooseDevice"),
        hint: uiText("skillChooseDeviceHint"),
      };
    if (scope() === "project" && !project())
      return {
        title: uiText("skillChooseProject"),
        hint: uiText("skillChooseProjectHint"),
      };
    if (!location()) return { title: uiText("skillDirectoryUnavailable") };
    if (missing())
      return {
        title: uiText("skillDirectoryMissing"),
        hint: uiText("skillDirectoryMissingHint"),
      };
    if (query().trim() && entries().length)
      return {
        title: uiText("noMatchingSkills", { query: query().trim() }),
        search: true,
      };
    return {
      title: uiText("noSkillsInThisDirectory"),
      hint: uiText("noSkillsHint"),
    };
  };
  const emptyState = () => (
    <NextEmptyState
      testID="next-skills-list-state"
      size="page"
      status={
        loading() ? "loading" : failure() !== undefined ? "error" : "empty"
      }
      loading={
        <NextListSkeleton label={uiText("loadingSkills")} compact rows={5} />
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
          ? [{ label: uiText("clearSearch"), onPress: () => query.set("") }]
          : undefined,
      }}
      announce={emptyCopy().search}
    />
  );

  const shadowSet = () =>
    nextElevation(c()).isDark ? nextShadow.dark : nextShadow.light;
  const el = nextElevation(c());

  const skillRows = () => (
    <Each of={visible()} key={(entry) => entry.path}>
      {(entry) => {
        const active = () => selectedPath() === entry().path;
        return (
          <View
            testID={`next-skills-item:${entry().path}`}
            role="button"
            focusable
            accessibilityLabel={entry().name}
            accessibilityState={{ selected: active() }}
            onPress={() => selectedPath.set(entry().path)}
            hoverStyle={
              active() ? undefined : { backgroundColor: c().selectedSoft }
            }
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.lg,
              backgroundColor: active() ? c().canvas : "transparent",
              boxShadow: active() ? [...shadowSet().btn] : undefined,
              gap: space[4],
              cursor: "pointer",
            }}
          >
            <NextText variant="small" weight={weight.strong} lines={1}>
              {entry().name}
            </NextText>
            <NextText variant="caption" tone="muted" lines={2}>
              {entry().description}
            </NextText>
          </View>
        );
      }}
    </Each>
  );

  return (
    <View
      testID="next-plugins-skills-scene"
      style={{ ...row, ...grow, alignItems: "stretch" }}
    >
      {/* Left 312px Tonal List */}
      <View
        style={{
          width: listWidth,
          flexShrink: 0,
          backgroundColor: el.recessed,
          borderRightWidth: 1,
          borderColor: el.isDark ? el.railBorder : c().border,
          padding: space[12],
          gap: space[8],
        }}
      >
        <NextSelect
          testID="next-skills-device"
          label={uiText("skillDevice")}
          value={machine()?.id ?? ""}
          placeholder={uiText("skillChooseDevice")}
          options={devices().map((item) => ({
            value: item.id,
            label:
              item.kind === "primary"
                ? `${item.name} · ${uiText("skillPrimaryDevice")}`
                : item.name,
          }))}
          onChange={(id) => {
            selectedPath.set("");
            projectId.set("");
            device.set(id);
          }}
          fullWidth
        />
        <SegControl
          testID="next-skills-scope"
          value={scope()}
          options={[
            { value: "personal" as const, label: uiText("personal") },
            { value: "project" as const, label: uiText("project2") },
          ]}
          onChange={(value) => {
            selectedPath.set("");
            scope.set(value);
          }}
        />
        <If when={scope() === "project"}>
          <NextSelect
            testID="next-skills-project"
            label={uiText("skillProjectMenu")}
            value={project()?.id ?? ""}
            placeholder={uiText("skillChooseProject")}
            options={projects().map((item) => ({
              value: item.id,
              label: `${item.name} · ${item.display}`,
            }))}
            onChange={(id) => {
              selectedPath.set("");
              projectId.set(id);
            }}
            fullWidth
          />
        </If>
        <View
          style={{
            ...row,
            height: control.md,
            paddingHorizontal: space[8],
            borderRadius: radius.lg,
            ...el.cardStyle,
            gap: space[8],
          }}
        >
          <KubaiIcon name="search" sm />
          <Input
            testID="next-skills-search"
            accessibilityLabel={uiText("searchLoadedSkills")}
            placeholder={uiText("searchLoadedSkills")}
            value={query()}
            onChange={({ value }) => query.set(value)}
            style={{
              flex: 1,
              minWidth: 0,
              ...textStyle(type("small")),
              fontFamily: nextSansFont,
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>
        <NextScroll
          style={{ ...grow, marginHorizontal: -space[12] }}
          scrollbar={false}
        >
          <View
            style={{
              gap: space[4],
              paddingHorizontal: space[12],
              paddingTop: space[2],
              paddingBottom: space[12],
            }}
          >
            <If when={visible().length} else={emptyState()}>
              {skillRows()}
            </If>
          </View>
        </NextScroll>
      </View>

      {/* Right Canvas Detail Pane */}
      <View style={{ ...grow, backgroundColor: c().canvas }}>
        <Each of={showing() ? [selected()!] : []} key={(item) => item.path}>
          {(item) => {
            const call = filesAt(untracked(resolved)!);
            return (
              <NextSkillDetail
                skill={item()}
                call={call}
                location={machineLabel()}
                scope={scopeLabel()}
                onClose={() => selectedPath.set("")}
              />
            );
          }}
        </Each>
        <If when={!showing()}>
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
    </View>
  );
}
