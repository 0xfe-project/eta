import type { PathFlavor, PlaceListing } from "@eta/client-contracts";
import type { InputRef } from "nsh";
import type { StepProps } from "./controls";
import { cleanup, effect, keymap, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { localizedText as t } from "../../i18n";
import { useHost } from "../../services/host";
import { notePlaceRead, onMac } from "../../services/mac-permissions";
import { startedHost } from "../../shared/local-host-state";
import { validFolderName } from "../../shared/new-conversation/place-choices";
import { placeFailure } from "../../shared/new-conversation/place-errors";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  nextElevation,
  row,
  textFaces,
} from "../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../shared/tokens";
import {
  Action,
  controlRounding,
  fieldSurface,
  inset,
  recessedSurface,
  rounding,
} from "./controls";

// design-value: file-manager row and compact inline filter geometry aligned to taste canvas
const browserRowHeight = 36;
const phoneAddressHeight = 36;
const footerHeight = 56;
const filterWidth = 148;
const recentPathShare = "48%";
const DOUBLE_CLICK_MS = 400;

interface Crumb {
  label: string;
  path: string;
}

interface QuickPlace {
  id: string;
  label: string;
  icon: "clock" | "home" | "folder";
  path: string;
}

interface BrowserRow {
  id: string;
  name: string;
  path: string;
  display: string;
  git?: boolean;
  hidden?: boolean;
  projectId?: string | null;
}

function sepOf(flavor: PathFlavor): string {
  return flavor === "win32" ? "\\" : "/";
}

function breadcrumbsOf(display: string, flavor: PathFlavor): Crumb[] {
  if (!display) return [];
  const sep = sepOf(flavor);
  if (flavor === "posix" && display.startsWith("/")) {
    const out: Crumb[] = [{ label: "/", path: "/" }];
    const parts = display.slice(1).split("/").filter(Boolean);
    let acc = "";
    for (const part of parts) {
      acc += `/${part}`;
      out.push({ label: part, path: acc });
    }
    return out;
  }
  const parts = display.split(/[\\/]/).filter(Boolean);
  const out: Crumb[] = [];
  let acc = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (i === 0) {
      acc = flavor === "win32" && /^[A-Z]:$/i.test(part) ? `${part}\\` : part;
      out.push({ label: acc, path: acc });
    } else {
      acc = acc.endsWith(sep) ? `${acc}${part}` : `${acc}${sep}${part}`;
      out.push({ label: part, path: acc });
    }
  }
  return out;
}

function parentDisplayOf(display: string, flavor: PathFlavor): string | null {
  const sep = sepOf(flavor);
  const cleaned =
    display.length > 1 && display.endsWith(sep)
      ? display.slice(0, -1)
      : display;
  const cut = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  if (cut < 0) return null;
  if (cut === 0) return flavor === "posix" ? "/" : null;
  const parent = cleaned.slice(0, cut);
  if (flavor === "win32" && /^[A-Z]:$/i.test(parent)) return `${parent}\\`;
  return parent;
}

function labelOfPath(display: string): string {
  const parts = display.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? display;
}

interface RecentItem {
  path: string;
  display: string;
  name: string;
  projectId: string;
}

function recentPlacesOf(
  host: ReturnType<typeof useHost>,
  machineId: string | undefined,
): RecentItem[] {
  if (!machineId) return [];
  const seen = new Set<string>();
  const out: RecentItem[] = [];
  for (const project of host.projects()) {
    if (
      project.kind !== "project" ||
      project.archived ||
      project.machineId !== machineId
    )
      continue;
    if (seen.has(project.path)) continue;
    seen.add(project.path);
    out.push({
      path: project.path,
      display: project.display,
      projectId: project.id,
      name: project.name,
    });
  }
  return out;
}

export function FolderBrowser(props: StepProps) {
  const { ui, group: g } = props;
  const { Label, Icon, StepScroll } = ui;
  const p = g.picker;
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();
  const type = textFaces();
  const phone = () => props.phone;

  const recentPlaces = () => recentPlacesOf(host, p.machineId());
  const initialCwd = () => {
    const first = recentPlaces()[0];
    if (first) {
      const parent = parentDisplayOf(first.display, p.flavor());
      if (parent) return parent;
    }
    return "~";
  };

  const cwd = signal(initialCwd());
  const showingRecent = signal(false);
  const listing = signal<PlaceListing | undefined>(undefined);
  const loading = signal(false);
  const selectedPath = signal<string | undefined>(undefined);
  const editingPath = signal(false);
  const pathDraft = signal("");
  const filter = signal("");
  const filterFocused = signal(false);
  const showHidden = signal(false);
  const creatingFolder = signal(false);
  const newFolderDraft = signal("");
  const makingFolder = signal(false);
  const reloadTick = signal(0);

  let pathInput: InputRef | undefined;
  let mkdirInput: InputRef | undefined;
  let lastClick: { path: string; at: number } | undefined;

  const thisMacHome = () => {
    const current = p.machine();
    return onMac &&
      current?.kind === "primary" &&
      host.address()?.origin === startedHost()
      ? (current.home ?? undefined)
      : undefined;
  };

  // Reset directory when switching machines.
  let previousMachine = p.machineId();
  effect(() => {
    const id = p.machineId();
    if (id === previousMachine) return;
    previousMachine = id;
    showingRecent.set(false);
    selectedPath.set(undefined);
    editingPath.set(false);
    creatingFolder.set(false);
    filter.set("");
    cwd.set(initialCwd());
  });

  // Load directory listing whenever machine, cwd, or reloadTick changes.
  effect(() => {
    const id = p.machineId();
    const target = cwd();
    reloadTick();
    if (!id || showingRecent()) return;
    let active = true;
    loading.set(true);
    p.error.set(undefined);
    void p.place("list", { machineId: id, path: target }).then(
      (result) => {
        if (!active) return;
        const home = thisMacHome();
        if (home) notePlaceRead(result.path, home, "granted");
        listing.set(result);
        loading.set(false);
      },
      (failure: unknown) => {
        if (!active) return;
        const home = thisMacHome();
        const err = placeFailure(failure);
        if (home && err.code === "denied")
          notePlaceRead(target, home, "denied");
        p.error.set(err);
        loading.set(false);
      },
    );
    cleanup(() => {
      active = false;
    });
  });

  const navigateTo = (target: string) => {
    showingRecent.set(false);
    selectedPath.set(undefined);
    editingPath.set(false);
    creatingFolder.set(false);
    filter.set("");
    p.error.set(undefined);
    if (cwd() === target) {
      reloadTick.update((n) => n + 1);
    } else {
      cwd.set(target);
    }
  };

  const openPathEditor = () => {
    if (showingRecent()) {
      pathDraft.set("~");
    } else {
      pathDraft.set(listing()?.display ?? cwd());
    }
    editingPath.set(true);
    queueMicrotask(() => {
      pathInput?.focus();
    });
  };

  const submitPathEditor = () => {
    const next = pathDraft().trim();
    editingPath.set(false);
    if (next) navigateTo(next);
  };

  const commitMkdir = () => {
    const id = p.machineId();
    const current = listing();
    const name = newFolderDraft().trim();
    if (!id || !current || !name || makingFolder()) return;
    if (!validFolderName(name)) {
      p.error.set({
        code: "other",
        detail: t("Invalid folder name", "文件夹名称不合法"),
      });
      return;
    }
    makingFolder.set(true);
    p.error.set(undefined);
    void p.place("mkdir", { machineId: id, parent: current.path, name }).then(
      (created) => {
        makingFolder.set(false);
        creatingFolder.set(false);
        newFolderDraft.set("");
        selectedPath.set(created.path);
        reloadTick.update((n) => n + 1);
      },
      (failure: unknown) => {
        makingFolder.set(false);
        p.error.set(placeFailure(failure));
      },
    );
  };

  const rows = (): BrowserRow[] => {
    const query = filter().trim().toLowerCase();
    if (showingRecent()) {
      return recentPlaces()
        .filter(
          (item) =>
            !query ||
            item.name.toLowerCase().includes(query) ||
            item.display.toLowerCase().includes(query),
        )
        .map((item) => ({
          id: item.path,
          name: item.name,
          path: item.path,
          display: item.display,
          projectId: item.projectId,
        }));
    }
    const current = listing();
    if (!current || !Array.isArray(current.entries)) return [];
    const allowHidden = showHidden() || query.startsWith(".");
    return current.entries
      .filter(
        (entry) =>
          (allowHidden || !entry.hidden) &&
          (!query || entry.name.toLowerCase().includes(query)),
      )
      .map((entry) => ({
        id: entry.path,
        name: entry.name,
        path: entry.path,
        display: entry.display,
        git: entry.git,
        hidden: entry.hidden,
      }));
  };

  const selectedEntry = () => {
    const target = selectedPath();
    if (!target) return undefined;
    return rows().find((item) => item.path === target);
  };

  const chooseDirectory = (target: {
    path: string;
    display: string;
    name?: string;
    projectId?: string | null;
  }) => {
    const id = p.machineId();
    if (!id) return;
    p.error.set(undefined);
    p.directory.set({
      machineId: id,
      path: target.path,
      display: target.display,
      name: target.name,
      projectId: target.projectId,
    });
  };

  const confirmSelection = () => {
    const chosen = selectedEntry();
    if (chosen) {
      chooseDirectory(chosen);
      return;
    }
    const current = listing();
    if (!showingRecent() && current && !loading()) {
      chooseDirectory({
        path: current.path,
        display: current.display,
      });
    }
  };

  const canConfirm = () =>
    !loading() &&
    !makingFolder() &&
    (!!selectedEntry() || (!showingRecent() && !!listing()));

  const confirmLabel = () => {
    const chosen = selectedEntry();
    if (chosen) return t(`Select ${chosen.name}`, `选择 ${chosen.name}`);
    return t("Select this folder", "选择当前文件夹");
  };

  const quickPlaces = (): QuickPlace[] => {
    const out: QuickPlace[] = [
      {
        id: "recent",
        label: t("Recent", "最近"),
        icon: "clock",
        path: "__RECENT__",
      },
      { id: "home", label: "~", icon: "home", path: "~" },
    ];
    const drives = listing()?.drives ?? [];
    if (drives.length > 0) {
      for (const drive of drives) {
        out.push({
          id: `drive:${drive}`,
          label: drive,
          icon: "folder",
          path: drive,
        });
      }
      return out;
    }
    const seen = new Set<string>(["~", "/"]);
    for (const item of recentPlaces()) {
      const parent = parentDisplayOf(item.display, p.flavor());
      if (!parent || seen.has(parent)) continue;
      seen.add(parent);
      out.push({
        id: `parent:${parent}`,
        label: labelOfPath(parent),
        icon: "folder",
        path: parent,
      });
      if (out.length >= 4) break;
    }
    return out;
  };

  const crumbs = (): Crumb[] => {
    if (showingRecent()) {
      return [{ label: t("Recent", "最近"), path: "__RECENT__" }];
    }
    return breadcrumbsOf(listing()?.display ?? cwd(), p.flavor());
  };

  const canMkdir = () =>
    !showingRecent() &&
    !!listing() &&
    host.can("places.mkdir") &&
    p.capabilities()?.mkdir !== false;

  // Keyboard shortcuts while browsing.
  effect(() => {
    if (phone()) return;
    cleanup(
      keymap.bind(
        {
          "mod+l": () => {
            openPathEditor();
          },
          "mod+shift+.": () => {
            if (!showingRecent()) showHidden.set(!showHidden());
          },
          "mod+enter": () => {
            if (canConfirm()) confirmSelection();
          },
        },
        { when: "always" },
      ),
    );
  });

  effect(() => {
    if (phone() || editingPath() || creatingFolder() || filterFocused()) return;
    cleanup(
      keymap.bind(
        {
          down: () => {
            const list = untracked(rows);
            if (!list.length) return;
            const idx = list.findIndex((item) => item.path === selectedPath());
            const next = list[(idx + 1) % list.length];
            if (next) selectedPath.set(next.path);
          },
          up: () => {
            const list = untracked(rows);
            if (!list.length) return;
            const idx = list.findIndex((item) => item.path === selectedPath());
            const next = list[idx <= 0 ? list.length - 1 : idx - 1];
            if (next) selectedPath.set(next.path);
          },
          right: () => {
            const chosen = selectedEntry();
            if (chosen && !showingRecent()) navigateTo(chosen.path);
          },
          enter: () => {
            const chosen = selectedEntry();
            if (!chosen) return;
            if (showingRecent()) chooseDirectory(chosen);
            else navigateTo(chosen.path);
          },
          left: () => {
            const parent = listing()?.parent;
            if (!showingRecent() && parent) navigateTo(parent.path);
          },
          backspace: () => {
            const parent = listing()?.parent;
            if (!showingRecent() && parent) navigateTo(parent.path);
          },
        },
        { when: "always" },
      ),
    );
  });

  const handleRowPress = (entry: BrowserRow) => {
    if (phone()) {
      if (showingRecent()) chooseDirectory(entry);
      else navigateTo(entry.path);
      return;
    }
    const now = Date.now();
    if (
      lastClick &&
      lastClick.path === entry.path &&
      now - lastClick.at <= DOUBLE_CLICK_MS
    ) {
      lastClick = undefined;
      if (showingRecent()) chooseDirectory(entry);
      else navigateTo(entry.path);
      return;
    }
    lastClick = { path: entry.path, at: now };
    selectedPath.set(selectedPath() === entry.path ? undefined : entry.path);
  };

  return (
    <>
      <View
        style={{
          ...grow,
          paddingHorizontal: inset(phone()),
          gap: space[8],
        }}
      >
        {/* Dual-mode Address Bar: clickable breadcrumbs <-> editable path input */}
        <View
          role="button"
          testID="folder-address-bar"
          accessibilityLabel={t("Folder path", "文件夹路径")}
          onPress={() => {
            if (!editingPath()) openPathEditor();
          }}
          style={{
            ...row,
            flexShrink: 0,
            height: phone() ? phoneAddressHeight : control.lg,
            paddingLeft: space[8],
            paddingRight: space[4],
            gap: space[4],
            margin: ui.style === "next" ? space[1] : 0,
            ...fieldSurface(ui, c(), editingPath()),
            cursor: editingPath() ? "default" : "text",
          }}
        >
          <If
            when={editingPath()}
            else={
              <>
                <View
                  style={{ ...row, ...grow, gap: space[2], overflow: "hidden" }}
                >
                  <Each of={crumbs()} key={(crumb) => crumb.path}>
                    {(crumb, idx) => {
                      const isLast = () => idx() === crumbs().length - 1;
                      return (
                        <View
                          style={{
                            ...row,
                            gap: space[2],
                            flexShrink: isLast() ? 1 : 0,
                          }}
                        >
                          <If when={idx() > 0}>
                            <Icon name="right" size={icon.sm} />
                          </If>
                          <View
                            role="button"
                            testID={`folder-crumb-${idx()}`}
                            accessibilityLabel={crumb().label}
                            onPress={() => {
                              if (crumb().path === "__RECENT__") {
                                showingRecent.set(true);
                              } else {
                                navigateTo(crumb().path);
                              }
                            }}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              paddingHorizontal: space[4],
                              paddingVertical: space[2],
                              borderRadius: controlRounding(ui),
                              cursor: "pointer",
                              flexShrink: isLast() ? 1 : 0,
                            }}
                          >
                            <Label
                              variant="caption"
                              mono
                              weight={isLast() ? weight.strong : weight.regular}
                              tone={isLast() ? "ink" : "muted"}
                              lines={1}
                            >
                              {crumb().label}
                            </Label>
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </View>
                <Action
                  ui={ui}
                  phone={false}
                  label=""
                  leading="pencil"
                  testID="folder-edit-path"
                  hint={t("Edit path", "编辑路径")}
                  onPress={openPathEditor}
                />
              </>
            }
          >
            <Input
              ref={(node) => {
                pathInput = node;
              }}
              testID="folder-path-input"
              accessibilityLabel={t("Folder path", "文件夹路径")}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              submitBehavior="submit"
              value={pathDraft()}
              onChange={({ value }) => pathDraft.set(value)}
              onSubmit={submitPathEditor}
              onBlur={() => editingPath.set(false)}
              placeholder={t("Type a path and press Enter…", "输入路径后回车…")}
              style={{
                ...grow,
                height: "100%",
                fontFamily: fontFamily(fonts().mono),
                fontSize: type("small").size,
                color: c().ink,
                placeholderColor: c().faint,
                caretColor: c().ink,
              }}
            />
          </If>
        </View>

        {/* Toolbar: Quick Places + inline filter + inline mkdir + hidden toggle */}
        <View
          style={{ ...row, flexWrap: "wrap", gap: space[8], flexShrink: 0 }}
        >
          <View
            style={{
              ...row,
              gap: space[4],
              flexGrow: 1,
              flexShrink: 1,
              ...(phone() ? { width: "100%" } : {}),
            }}
          >
            <Each of={quickPlaces()} key={(item) => item.id}>
              {(item) => {
                const active = () =>
                  item().path === "__RECENT__"
                    ? showingRecent()
                    : !showingRecent() &&
                      (listing()?.display === item().path ||
                        cwd() === item().path);
                return (
                  <View
                    role="button"
                    testID={`folder-quick-${item().id}`}
                    accessibilityLabel={item().label}
                    accessibilityState={{ selected: active() }}
                    hoverStyle={
                      active()
                        ? undefined
                        : { backgroundColor: c().selectedSoft }
                    }
                    focusVisibleStyle={focusRing(c())}
                    onPress={() => {
                      if (item().path === "__RECENT__") {
                        showingRecent.set(true);
                        selectedPath.set(undefined);
                        creatingFolder.set(false);
                        filter.set("");
                      } else {
                        navigateTo(item().path);
                      }
                    }}
                    style={{
                      ...row,
                      height: control.sm,
                      paddingHorizontal: space[8],
                      gap: space[4],
                      borderRadius: controlRounding(ui),
                      backgroundColor: active() ? c().selected : undefined,
                      ...(ui.style === "legacy" && active()
                        ? { borderWidth: border.hair, borderColor: c().border }
                        : {}),
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  >
                    <Icon name={item().icon} size={icon.sm} />
                    <Label
                      variant="caption"
                      weight={active() ? weight.strong : weight.medium}
                      tone={active() ? "ink" : "muted"}
                      lines={1}
                    >
                      {item().label}
                    </Label>
                  </View>
                );
              }}
            </Each>
          </View>

          <View
            style={{
              ...row,
              gap: space[4],
              ...(phone() ? { width: "100%" } : { flexShrink: 0 }),
            }}
          >
            <View
              style={{
                ...row,
                height: phone() ? control.lg : control.md,
                ...(phone() ? grow : { width: filterWidth }),
                paddingHorizontal: space[8],
                gap: space[4],
                ...recessedSurface(ui, c()),
                borderRadius: controlRounding(ui),
                ...(filterFocused()
                  ? ui.style === "next"
                    ? focusRing(c())
                    : { borderColor: c().ink }
                  : {}),
              }}
            >
              <Icon name="search" size={icon.sm} />
              <Input
                testID={`${ui.style}-newconv-search`}
                accessibilityLabel={t("Filter folders", "过滤文件夹")}
                autoCapitalize="none"
                autoCorrect={false}
                value={filter()}
                onFocus={() => filterFocused.set(true)}
                onBlur={() => filterFocused.set(false)}
                onChange={({ value }) => filter.set(value)}
                placeholder={t("Filter…", "过滤…")}
                style={{
                  ...grow,
                  height: "100%",
                  fontFamily: fontFamily(fonts().interface),
                  fontSize: type(phone() ? "small" : "caption").size,
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                }}
              />
              <If when={filter()}>
                <View
                  role="button"
                  accessibilityLabel={t("Clear", "清空")}
                  onPress={() => filter.set("")}
                  style={{ cursor: "pointer" }}
                >
                  <Icon name="close" size={icon.sm} />
                </View>
              </If>
            </View>

            <If when={canMkdir()}>
              <Action
                ui={ui}
                phone={false}
                label=""
                leading="new"
                testID="place-mkdir"
                selected={creatingFolder()}
                hint={t("New folder", "新建文件夹")}
                onPress={() => {
                  creatingFolder.set(!creatingFolder());
                  newFolderDraft.set("");
                  if (creatingFolder()) {
                    queueMicrotask(() => mkdirInput?.focus());
                  }
                }}
              />
            </If>
            <If when={!showingRecent()}>
              <Action
                ui={ui}
                phone={false}
                label=""
                leading={showHidden() ? "eye" : "eyeOff"}
                testID="folder-toggle-hidden"
                selected={showHidden()}
                hint={
                  showHidden()
                    ? t("Hide hidden folders", "隐藏隐藏文件夹")
                    : t("Show hidden folders", "显示隐藏文件夹")
                }
                onPress={() => showHidden.set(!showHidden())}
              />
            </If>
          </View>
        </View>

        {/* Folder List */}
        <StepScroll style={grow}>
          <If when={creatingFolder()}>
            <View
              style={{
                ...row,
                height: phone() ? control.touch : browserRowHeight,
                paddingHorizontal: space[8],
                gap: space[8],
                marginBottom: space[4],
                ...recessedSurface(ui, c()),
                borderWidth: border.hair,
                borderColor: c().strong,
                borderRadius: rounding(ui),
              }}
            >
              <Icon name="new" size={icon.md} accent />
              <Input
                ref={(node) => {
                  mkdirInput = node;
                }}
                testID="folder-mkdir-input"
                accessibilityLabel={t("New folder name", "新文件夹名称")}
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                submitBehavior="submit"
                value={newFolderDraft()}
                onChange={({ value }) => newFolderDraft.set(value)}
                onSubmit={commitMkdir}
                placeholder={t("New folder name", "新文件夹名称")}
                style={{
                  ...grow,
                  height: "100%",
                  fontFamily: fontFamily(fonts().interface),
                  fontSize: type("small").size,
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                }}
              />
              <Action
                ui={ui}
                phone={false}
                label=""
                leading="check"
                testID="folder-mkdir-confirm"
                disabled={!newFolderDraft().trim() || makingFolder()}
                hint={t("Create", "创建")}
                onPress={commitMkdir}
              />
              <Action
                ui={ui}
                phone={false}
                label=""
                leading="close"
                testID="folder-mkdir-cancel"
                hint={t("Cancel", "取消")}
                onPress={() => {
                  creatingFolder.set(false);
                  newFolderDraft.set("");
                }}
              />
            </View>
          </If>

          <If when={loading()}>
            <Label
              variant="caption"
              tone="muted"
              style={{ paddingVertical: space[12] }}
            >
              {t("Loading folders…", "正在加载文件夹…")}
            </Label>
          </If>

          <If when={!loading() && !rows().length}>
            <Label
              variant="small"
              tone="muted"
              style={{ paddingVertical: space[16] }}
            >
              {filter().trim()
                ? t("No matching folders", "没有匹配的文件夹")
                : showingRecent()
                  ? t("No recent folders", "暂无最近使用的文件夹")
                  : t("No subfolders", "没有子文件夹")}
            </Label>
          </If>

          <Each of={rows()} key={(entry) => entry.id}>
            {(entry) => {
              const selected = () => selectedPath() === entry().path;
              return (
                <View
                  role="button"
                  testID={`folder-row-${entry().name}`}
                  accessibilityLabel={entry().name}
                  accessibilityState={{ selected: selected() }}
                  focusVisibleStyle={focusRing(c())}
                  hoverStyle={
                    selected()
                      ? undefined
                      : { backgroundColor: c().selectedSoft }
                  }
                  onPress={() => handleRowPress(entry())}
                  style={{
                    ...row,
                    height: phone() ? control.touch : browserRowHeight,
                    paddingHorizontal: space[8],
                    gap: space[8],
                    borderRadius: rounding(ui),
                    marginVertical: space[1],
                    backgroundColor: selected() ? c().selected : undefined,
                    borderWidth: border.hair,
                    borderColor:
                      ui.style === "legacy" && selected()
                        ? c().ink
                        : "transparent",
                    opacity: entry().hidden ? opacity.muted : 1,
                    cursor: "pointer",
                  }}
                >
                  <Icon name="folder" size={icon.md} accent />
                  <Label
                    variant={phone() ? "body" : "small"}
                    weight={weight.medium}
                    lines={1}
                    style={grow}
                  >
                    {entry().name}
                  </Label>
                  <If when={entry().git}>
                    <Icon name="clone" size={icon.sm} />
                  </If>
                  <If when={showingRecent()}>
                    <Label
                      variant="caption"
                      mono
                      tone="muted"
                      lines={1}
                      style={{ maxWidth: recentPathShare }}
                    >
                      {entry().display}
                    </Label>
                  </If>
                  <If when={!showingRecent()}>
                    <View
                      role="button"
                      testID={`folder-enter-${entry().name}`}
                      accessibilityLabel={t(
                        `Open ${entry().name}`,
                        `打开 ${entry().name}`,
                      )}
                      hoverStyle={{
                        backgroundColor:
                          ui.style === "next" ? el().cardHover : c().selected,
                      }}
                      onPress={() => navigateTo(entry().path)}
                      style={{
                        ...row,
                        justifyContent: "center",
                        width: control.sm,
                        height: control.sm,
                        borderRadius: controlRounding(ui),
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    >
                      <Icon name="right" size={icon.sm} />
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </StepScroll>
      </View>

      {/* Footer */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          height: footerHeight,
          flexShrink: 0,
          paddingHorizontal: inset(phone()),
          borderTopWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <If when={g.canCancelDirectoryChange()} else={<View />}>
          <Action
            ui={ui}
            phone={phone()}
            leading="back"
            label={t("Keep current folder", "保留原目录")}
            onPress={g.cancelDirectoryChange}
          />
        </If>
        <Action
          ui={ui}
          phone={phone()}
          testID="folder-confirm"
          primary
          next
          disabled={!canConfirm()}
          label={confirmLabel()}
          onPress={confirmSelection}
        />
      </View>
    </>
  );
}
