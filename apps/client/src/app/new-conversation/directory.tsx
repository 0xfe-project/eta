import type { InputRef, ViewRef } from "nsh";
import type { ChoiceRow } from "../../shared/new-conversation/place-choices";
import type { StepProps } from "./controls";
import {
  cloneStanding,
  moveActive,
  pageKey,
  setActive,
  setQuery,
  walkInto,
} from "@eta/client-contracts";
import { cleanup, effect, keymap, signal, untracked, View } from "nsh";
import { localizedText as t, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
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
  Entry,
  inset,
  recessedSurface,
  rounding,
  tileSurface,
} from "./controls";
import { FolderBrowser } from "./folder-browser";

const machineShare = "50%";
const detailShare = "55%";
const recentLimit = 6;
const tileHeight = 56;
const placeHeight = 40;
const footerHeight = 56;
const options = ["choose", "new", "clone"] as const;

export function DirectoryStep(props: StepProps) {
  const { ui, group: g } = props;
  const { picker: p } = g;
  const { Select, Label, Icon } = ui;
  const c = colors();
  const el = () => nextElevation(c());
  const host = useHost();
  const enabled = () =>
    !!p.machineId() &&
    p.machine()?.status === "online" &&
    p.machine()?.kind !== "ssh";
  const methods = () => [
    t("Choose folder", "选择目录"),
    t("New folder", "新建目录"),
    t("Clone repo", "克隆仓库"),
  ];
  const unavailable = (method: (typeof options)[number]) => {
    if (p.busy() || p.clone() || !enabled()) return true;
    const caps = p.capabilities();
    if (method === "new")
      return (
        !p.canChooseManaged() &&
        (!host.can("places.mkdir") || caps?.mkdir === false)
      );
    if (method === "clone")
      return !host.can("places.clone") || caps?.git === false;
    return false;
  };
  return (
    <>
      <View
        style={{
          paddingHorizontal: inset(props.phone),
          gap: space[8],
          paddingTop: space[12],
          paddingBottom: space[8],
          flexShrink: 0,
        }}
      >
        <View style={{ ...row, minHeight: control.md, gap: space[8] }}>
          <Label
            style={grow}
            weight={weight.medium}
            variant="small"
            tone="muted"
          >
            {t("Working folder", "工作目录")}
          </Label>
          <If when={p.machines().length > 0}>
            <Icon name="monitor" size={icon.md} />
            <If
              when={p.machines().length > 1}
              else={
                <Label
                  variant="small"
                  lines={1}
                  style={{ maxWidth: machineShare }}
                >
                  {p.machineName()}
                </Label>
              }
            >
              <Select
                label={t("Target machine", "目标机器")}
                disabled={p.busy() || !!p.clone()}
                placeholder={t("Select machine", "选择机器")}
                value={p.machineId() ?? ""}
                options={p.machines().map((m) => ({
                  value: m.id,
                  label:
                    m.name +
                    (m.kind === "ssh"
                      ? " (SSH)"
                      : m.status !== "online"
                        ? t(" (offline)", "（离线）")
                        : ""),
                  disabled: m.status !== "online" || m.kind === "ssh",
                }))}
                onChange={g.selectMachine}
              />
            </If>
          </If>
        </View>
        <View
          style={{
            ...row,
            gap: space[8],
            margin: ui.style === "next" ? space[1] : 0,
          }}
        >
          <Each of={options}>
            {(method, i) => {
              const active = () =>
                p.kind() === "clone-location"
                  ? method() === "clone"
                  : g.source() === method();
              const disabled = () => unavailable(method());
              return (
                <View
                  role="button"
                  testID={`group-${method()}`}
                  accessibilityLabel={methods()[i()]}
                  accessibilityState={{
                    selected: active(),
                    disabled: disabled(),
                  }}
                  focusVisibleStyle={focusRing(c())}
                  hoverStyle={
                    active() || disabled()
                      ? undefined
                      : ui.style === "next"
                        ? {
                            backgroundColor: el().cardHover,
                            ...(el().isDark
                              ? { borderColor: el().cardBorderHover }
                              : {}),
                          }
                        : {
                            backgroundColor: c().selected,
                            borderColor: c().strong,
                          }
                  }
                  onPress={() => {
                    if (!disabled())
                      g.selectSource(active() ? undefined : method());
                  }}
                  style={{
                    ...grow,
                    flexDirection: props.phone ? "column" : "row",
                    height: props.phone ? tileHeight : space[40],
                    alignItems: "center",
                    justifyContent: "center",
                    gap: props.phone ? space[4] : space[8],
                    ...tileSurface(ui, c(), active()),
                    opacity: disabled() ? opacity.disabled : 1,
                    cursor: disabled() ? "default" : "pointer",
                  }}
                >
                  <Icon
                    name={
                      method() === "choose"
                        ? "folder"
                        : method() === "new"
                          ? "new"
                          : "clone"
                    }
                    size={icon.md}
                    accent
                    inverted={active()}
                  />
                  <Label
                    weight={weight.medium}
                    variant={props.phone ? "caption" : "small"}
                    tone={active() ? "buttonInk" : "ink"}
                  >
                    {methods()[i()]}
                  </Label>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
      <If
        when={!p.machines().length}
        else={
          <If
            when={enabled()}
            else={
              <Label
                variant="small"
                tone="muted"
                style={{ padding: inset(props.phone) }}
              >
                {t(
                  "Choose an online machine with folder access.",
                  "请选择可访问文件夹的在线机器。",
                )}
              </Label>
            }
          >
            <If
              when={g.source() === "new" && !g.custom()}
              else={
                <If
                  when={
                    g.source() === "choose" &&
                    !g.custom() &&
                    !p.clone() &&
                    p.kind() === "search" &&
                    host.can("places.list")
                  }
                  else={<PlaceList {...props} />}
                >
                  <FolderBrowser {...props} />
                </If>
              }
            >
              <NewFolder {...props} />
            </If>
          </If>
        }
      >
        <FallbackProjects {...props} />
      </If>
    </>
  );
}

/** Older hosts expose existing projects without the Places machine inventory. */
function FallbackProjects(props: StepProps) {
  const host = useHost();
  const { Label, StepScroll, Icon } = props.ui;
  const query = signal("");
  return (
    <View style={{ ...grow, paddingHorizontal: inset(props.phone) }}>
      <Entry
        ui={props.ui}
        phone={props.phone}
        search
        label={uiText("searchDirectories")}
        testID={`${props.ui.style}-newconv-search`}
        value={query()}
        change={query.set}
      />
      <StepScroll style={grow}>
        <Each
          of={host
            .projects()
            .filter(
              (p) =>
                p.kind === "project" &&
                !p.archived &&
                `${p.name} ${p.display}`
                  .toLowerCase()
                  .includes(query().trim().toLowerCase()),
            )}
          key={(p) => p.id}
        >
          {(p) => (
            <View
              testID={`${props.ui.style}-project-${p().id}`}
              role="button"
              accessibilityLabel={p().name}
              style={{
                ...row,
                height: placeHeight,
                gap: space[8],
                cursor: "pointer",
              }}
              onPress={() =>
                props.group.picker.directory.set({ ...p(), projectId: p().id })
              }
            >
              <Icon name="folder" size={icon.md} />
              <Label variant="body" style={grow}>
                {p().name}
              </Label>
              <Label
                variant="caption"
                mono
                tone="muted"
                lines={1}
                style={{ maxWidth: detailShare }}
              >
                {p().display}
              </Label>
            </View>
          )}
        </Each>
      </StepScroll>
    </View>
  );
}

function NewFolder(props: StepProps) {
  const { group: g, ui } = props;
  const { Label, StepScroll } = ui;
  const c = colors();
  const host = useHost();
  return (
    <>
      <StepScroll style={{ ...grow, paddingHorizontal: inset(props.phone) }}>
        <View style={{ gap: space[16], paddingTop: space[8] }}>
          <View style={{ gap: space[4] }}>
            <Label variant="small" weight={weight.medium} tone="muted">
              {uiText("groupName")}
            </Label>
            <Entry
              ui={ui}
              phone={props.phone}
              testID={`${ui.style}-newconv-name`}
              label={uiText("groupName")}
              value={g.managedName()}
              change={g.managedName.set}
              focus={!props.phone}
              onSubmit={g.chooseManaged}
            />
          </View>
          <View style={{ gap: space[4] }}>
            <View style={{ ...row, justifyContent: "space-between" }}>
              <Label variant="small" weight={weight.medium} tone="muted">
                {t("Folder location", "新目录位置")}
              </Label>
              <If when={host.can("places.mkdir") && host.can("places.list")}>
                <Action
                  ui={ui}
                  phone={props.phone}
                  leading="pencil"
                  label={t("Edit", "修改")}
                  onPress={g.changeLocation}
                />
              </If>
            </View>
            <View
              style={{
                paddingHorizontal: space[12],
                paddingVertical: space[8],
                ...recessedSurface(ui, c()),
              }}
            >
              <Label variant="small" mono lines={2}>
                {g.managedPath(g.managedName())}
              </Label>
            </View>
            <Label variant="caption" tone="muted">
              {t(
                "Created with the group. Files stay when the group is removed.",
                "建群时创建文件夹。删除群组后，文件仍会保留。",
              )}
            </Label>
          </View>
        </View>
      </StepScroll>
      <View
        style={{
          ...row,
          justifyContent: g.canCancelDirectoryChange()
            ? "space-between"
            : "flex-end",
          height: footerHeight,
          flexShrink: 0,
          paddingHorizontal: inset(props.phone),
          borderTopWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <If when={g.canCancelDirectoryChange()}>
          <Action
            ui={ui}
            phone={props.phone}
            leading="back"
            label={t("Keep current folder", "保留原目录")}
            onPress={g.cancelDirectoryChange}
          />
        </If>
        <Action
          ui={ui}
          phone={props.phone}
          testID="group-use-new"
          primary
          next
          label={
            g.preview()
              ? t("Back to preview", "返回预览")
              : t("Select members", "选择成员")
          }
          disabled={!g.managedName().trim() || !g.picker.canChooseManaged()}
          onPress={g.chooseManaged}
        />
      </View>
    </>
  );
}

function PlaceList(props: StepProps) {
  const { ui, group: g } = props;
  const { Label, Icon, StepScroll } = ui;
  const p = g.picker;
  const {
    flow,
    busy,
    browsing,
    clone,
    selected,
    options,
    select,
    rows,
    kind,
    mode,
    page,
    error,
    flavor,
    listing,
    loading,
    partial,
    cloneProgress,
    cancelling,
    cancelClone,
    typed,
    stale,
    capped,
  } = p;
  const c = colors();
  const phone = () => props.phone;
  const input = () => !!g.source() && !browsing() && !clone();
  const github = () => g.source() === "clone" && kind() === "search";
  const direct = () => github() && !!p.remote() && !clone();
  const value = () =>
    github() ? page().query.replace(/^gh /, "") : page().query;
  const docked = () => rows().filter((r) => r.docked);
  const listed = () => {
    const choices = rows().filter((r) => !r.docked);
    return g.source() ? choices : choices.slice(0, recentLimit);
  };
  const emptyStart = () =>
    mode()?.kind === "start" && !listed().length && !error() && !loading();
  const current = () => rows()[selected()];
  const cloneSlow = signal(false);
  effect(() => {
    const active = cloneProgress();
    // Reset the 10s slow timer whenever a clone starts, ends, or advances stage/percent.
    const stageKey = active
      ? `${active.id}:${active.progress?.phase ?? ""}:${active.progress?.percent ?? ""}`
      : "";
    cloneSlow.set(false);
    if (!stageKey) return;
    const timer = setTimeout(() => cloneSlow.set(true), 10_000);
    cleanup(() => clearTimeout(timer));
  });
  const placeholder = () => {
    if (github())
      return t(
        "Paste a Git URL or search GitHub",
        "粘贴 Git URL 或搜索 GitHub",
      );
    switch (kind()) {
      case "machine":
        return t("Search machines", "搜索机器");
      case "clone-location":
        return t(
          "Type the path of the folder to clone into",
          "输入要克隆到的文件夹路径",
        );
      default:
        return t("Search folders or enter a path", "搜索文件夹或输入路径");
    }
  };
  const waiting = () => t("Waiting for the machine…", "正在等待机器响应…");
  /** What an empty list says: what it lists, and the search that found none. */
  const nothing = () => {
    const asked = mode();
    if (browsing()) return t("No subfolders", "没有子文件夹");
    if (kind() === "machine") return t("No machines", "没有机器");
    switch (asked?.kind) {
      case "name":
        return t(
          `No folders match “${asked.words}”`,
          `没有匹配「${asked.words}」的文件夹`,
        );
      case "github":
        return asked.words
          ? t(
              `No repository matches “${asked.words}”. Paste its URL or type owner/repo.`,
              `没有找到「${asked.words}」。可以粘贴仓库网址，或输入 owner/repo。`,
            )
          : t(
              "Paste a GitHub URL or type owner/repo.",
              "粘贴 GitHub 网址，或输入 owner/repo。",
            );
      case "machine":
        return t("No machines match", "没有匹配的机器");
      case "start":
        return t("No recent folders", "暂无最近使用的文件夹");
      default:
        return t("No folders here", "这里没有文件夹");
    }
  };
  /** Why the list may not be all there is, when it may not. */
  const notice = () => {
    if (!partial() || cloneProgress()) return undefined;
    if (browsing()) return t("Folder list truncated", "文件夹列表未完整显示");
    switch (mode()?.kind) {
      case "path":
        return listed().length > 0
          ? t(
              "Only the first folders are listed. Type to narrow them.",
              "只列出了前面的文件夹，输入名字可以缩小范围。",
            )
          : undefined;
      case "name":
        return capped()
          ? t(
              "Showing the best matches. Type more to narrow them.",
              "只显示最接近的结果，多输入几个字可以缩小范围。",
            )
          : t(
              "This machine has more folders than were looked through. Type a path when one is missing.",
              "这台机器的文件夹很多，没有全部找遍。找不到时可以输入路径。",
            );
      default:
        return undefined;
    }
  };
  const quiet = () => !!clone() || busy() || (browsing() && stale());
  /** The three steps of a clone, as its progress names them. */
  const cloneSteps = () => [
    t("Connect", "连接"),
    t("Download", "下载文件"),
    t("Unpack", "整理文件"),
  ];
  /** The repository being cloned, by the name its page has. */
  const cloning = () => {
    const current = page();
    return current.kind === "clone-location"
      ? current.repo.nameWithOwner
      : undefined;
  };
  // By the row's id: a row keeps its view while the rows above it come and go.
  const rowRefs = new Map<string, ViewRef>();
  const revealed = () => rowRefs.get(current()?.id ?? "");
  let box: InputRef | undefined;

  // A new question starts the list over: its highlighted row (the top) comes into view.
  effect(() => {
    const asked = page().query;
    queueMicrotask(() => {
      if (untracked(() => page().query) !== asked) return;
      revealed()?.reveal({ vertical: "nearest", animated: false });
    });
  });
  // Text set from a row, a crumb or a key: the box takes the keys back, the caret after the text.
  effect(() => {
    if (typed() === 0 || phone()) return;
    queueMicrotask(() => {
      box?.focus();
      box?.setSelection(value().length);
    });
  });
  const move = (direction: "next" | "previous") => {
    if (quiet()) return;
    flow.update((state) =>
      moveActive(setActive(state, selected()), options(), direction),
    );
    revealed()?.reveal({ vertical: "nearest" });
  };
  /**
   * The highlighted row a key acts on: any row once the list answers what the box asks, and
   * before that only a row the client knows by itself.
   */
  const settled = () => {
    const entry = current();
    return stale() && !entry?.local ? undefined : entry;
  };
  const run = (pick: (entry: ChoiceRow) => (() => void) | undefined) => {
    const entry = settled();
    if (quiet() || !entry || entry.disabled) return;
    const act = pick(entry);
    if (!act) return;
    error.set(undefined);
    act();
  };
  // Register navigation keys only while the result list owns keyboard input.
  effect(() => {
    // In the browser, Tab and Enter operate the focused drive, folder or footer button.
    if (!input() || direct()) return;
    cleanup(
      keymap.bind(
        { down: () => move("next"), up: () => move("previous") },
        { when: "always", repeat: true },
      ),
    );
    cleanup(
      keymap.bind(
        {
          enter: () => select(settled()),
          "mod+enter": () => run((entry) => entry.choose ?? entry.select),
          tab: () => run((entry) => entry.walk),
          "shift+tab": () => {
            if (stale()) return;
            if (mode()?.kind === "path") {
              const up = listing()?.parent;
              if (up) p.type(walkInto(up.display, flavor()), listing()?.path);
              return;
            }
            run((entry) => entry.reveal);
          },
        },
        { when: "always" },
      ),
    );
  });
  const walking = () => mode()?.kind === "path";

  const strip = () => {
    const entry = current();
    if (
      emptyStart() ||
      browsing() ||
      cloneProgress() ||
      !entry ||
      entry.disabled
    )
      return "";
    // A key does nothing until the list answers the box: the line says so instead.
    if (!settled()) return waiting();
    return `⏎ ${entry.action}`;
  };
  const hints = () => {
    const entry = current();
    if (phone() || !entry) return "";
    const parts = [
      entry.choose
        ? t(
            `${keymap.label("mod+enter")} Choose`,
            `${keymap.label("mod+enter")} 选择`,
          )
        : "",
      entry.walk ? t("Tab Open", "Tab 打开") : "",
      walking()
        ? t("⇧Tab Up", "⇧Tab 上一级")
        : entry.reveal
          ? t("⇧Tab Its folder", "⇧Tab 上级文件夹")
          : "",
    ];
    return parts.filter(Boolean).join(" · ");
  };
  function renderRow(entry: () => ChoiceRow) {
    const active = () => input() && current()?.id === entry().id && !!value();
    const disabled = () =>
      !!entry().disabled || quiet() || (stale() && !entry().local);
    const detail = () => entry().display ?? entry().detail;
    return (
      <>
        <If when={entry().section}>
          <View style={{ paddingVertical: space[8] }}>
            <Label variant="caption" tone="muted">
              {entry().section}
            </Label>
          </View>
        </If>
        <View style={{ ...row, gap: space[4] }}>
          <View
            ref={(node: ViewRef) => rowRefs.set(entry().id, node)}
            role="button"
            accessibilityLabel={entry().label}
            testID={
              entry().projectId
                ? `${ui.style}-project-${entry().projectId}`
                : `${ui.style}-place-${entry().id}`
            }
            accessibilityState={{ disabled: disabled(), selected: active() }}
            onPress={() => {
              if (!disabled()) select(entry());
            }}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              ...grow,
              minHeight: props.phone ? control.touch : placeHeight,
              gap: space[8],
              borderRadius: rounding(ui),
              paddingHorizontal: space[8],
              backgroundColor: active() ? c().selectedSoft : undefined,
              opacity: disabled() ? opacity.disabled : 1,
              cursor: disabled() ? "default" : "pointer",
            }}
          >
            <Icon
              name={
                entry().icon === "download"
                  ? "clone"
                  : entry().icon === "check"
                    ? "check"
                    : entry().icon === "back"
                      ? "back"
                      : entry().icon === "plus"
                        ? "new"
                        : "folder"
              }
              size={icon.md}
            />
            <Label
              variant={props.phone ? "body" : "small"}
              weight={weight.medium}
              lines={1}
              style={grow}
            >
              {entry().label}
            </Label>
            <If when={detail()}>
              <Label
                variant="caption"
                mono
                tone="muted"
                lines={1}
                style={{ maxWidth: detailShare }}
              >
                {detail()}
              </Label>
            </If>
            <Icon name="right" size={icon.sm} />
          </View>
          <If when={entry().choose}>
            <Action
              ui={ui}
              phone={props.phone}
              label={t("Choose", "选择")}
              disabled={disabled()}
              onPress={() => entry().choose?.()}
            />
          </If>
          <If when={input() && entry().reveal}>
            <Action
              ui={ui}
              phone={props.phone}
              label="↑"
              hint={t("Show the folder it is in", "显示上级文件夹")}
              disabled={disabled()}
              onPress={() => entry().reveal?.()}
            />
          </If>
        </View>
      </>
    );
  }
  return (
    <View
      style={{
        ...grow,
        paddingHorizontal: inset(phone()),
        paddingBottom: space[8],
      }}
    >
      <If when={input()}>
        <If when={github() || kind() === "clone-location"}>
          <Label
            variant="small"
            tone="muted"
            lines={1}
            style={{ paddingBottom: space[4] }}
          >
            {github()
              ? t("Repository URL", "仓库地址")
              : t(`Clone ${cloning()} into`, `克隆 ${cloning()} 到`)}
          </Label>
        </If>
        <View style={{ ...row, gap: space[8], marginBottom: space[4] }}>
          <Each of={[`${pageKey(page())}-${typed()}-${g.source()}`]}>
            {() => (
              <Entry
                ui={ui}
                phone={phone()}
                inputRef={(node) => {
                  box = node;
                }}
                search={!github()}
                focus={!phone()}
                style={grow}
                testID={`${ui.style}-newconv-search`}
                label={
                  github()
                    ? t("Repository URL", "仓库地址")
                    : uiText("searchDirectories")
                }
                placeholder={placeholder()}
                value={value()}
                onSubmit={() => {
                  if (!direct()) select(settled());
                }}
                change={(next) => {
                  error.set(undefined);
                  flow.update((state) =>
                    setQuery(state, github() ? `gh ${next}` : next),
                  );
                }}
              />
            )}
          </Each>
          <If when={value()}>
            <Action
              ui={ui}
              phone={phone()}
              label=""
              leading="close"
              hint={t("Clear", "清空")}
              onPress={() => {
                p.destination.set(undefined);
                p.type(github() ? "gh " : "");
              }}
            />
          </If>
        </View>
      </If>
      <If when={walking() && !clone()}>
        <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
          <If when={listing()?.parent}>
            {(parent) => (
              <Action
                ui={ui}
                phone={phone()}
                label="↑"
                hint={uiText("newConvUpOneLevel")}
                onPress={() =>
                  p.type(walkInto(parent().display, flavor()), listing()?.path)
                }
              />
            )}
          </If>
          <If when={browsing()}>
            <Each of={listing()?.drives ?? []}>
              {(drive) => (
                <Action
                  ui={ui}
                  phone={phone()}
                  label={drive()}
                  onPress={() => p.type(drive())}
                />
              )}
            </Each>
            <Label variant="caption" mono tone="muted" style={grow} lines={1}>
              {listing()?.display}
            </Label>
          </If>
          <If when={g.custom() && p.canChooseManaged()}>
            <Action
              ui={ui}
              phone={phone()}
              label={t("Use default location", "恢复默认位置")}
              onPress={() => g.selectSource("new")}
            />
          </If>
        </View>
      </If>
      <If when={direct()}>
        <StepScroll style={{ ...grow, paddingTop: space[16] }}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              minHeight: control.lg,
            }}
          >
            <Label variant="small" tone="muted">
              {t("Clone to", "克隆到")}
            </Label>
            <If when={p.destination() !== undefined}>
              <Action
                ui={ui}
                phone={phone()}
                label={t("Use repository name", "跟随仓库名")}
                onPress={() => p.destination.set(undefined)}
              />
            </If>
          </View>
          <Entry
            ui={ui}
            phone={phone()}
            testID="group-clone-path"
            label={t("Clone destination", "克隆路径")}
            placeholder={t("Full directory path", "完整目录路径")}
            value={p.clonePath()}
            change={(next) => {
              error.set(undefined);
              p.destination.set(next);
            }}
          />
        </StepScroll>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            paddingVertical: space[4],
          }}
        >
          <Action
            ui={ui}
            phone={phone()}
            label={t("Browse folders", "浏览文件夹")}
            disabled={quiet()}
            onPress={() => select(settled())}
          />
          <Action
            ui={ui}
            phone={phone()}
            testID="group-start-clone"
            primary
            next
            label={t("Clone", "克隆")}
            disabled={quiet() || !p.cloneRequest()}
            onPress={p.cloneRemote}
          />
        </View>
      </If>
      <If when={!direct()}>
        <StepScroll style={grow}>
          <If
            when={cloneProgress()}
            else={
              <>
                <If when={loading()}>
                  <Label
                    variant="caption"
                    tone="muted"
                    style={{ paddingVertical: space[8] }}
                  >
                    {waiting()}
                  </Label>
                </If>
                <If when={!listed().length && !loading() && !error()}>
                  <Label
                    variant="small"
                    tone="muted"
                    style={{ paddingVertical: space[16] }}
                  >
                    {nothing()}
                  </Label>
                </If>
                <Each of={listed()} key={(r) => r.id}>
                  {(entry) => renderRow(entry)}
                </Each>
                <If when={notice()}>
                  {(text) => (
                    <Label variant="caption" tone="muted">
                      {text()}
                    </Label>
                  )}
                </If>
              </>
            }
          >
            {(active) => (
              <View
                testID={`${ui.style}-newconv-clone-progress`}
                style={{ gap: space[12], paddingVertical: space[16] }}
              >
                <Label variant="body">
                  {uiText("newConvCloneStatus", {
                    name: cloning() ?? active().repo,
                  })}
                </Label>
                <Label variant="small" mono>
                  {active().target.display}
                </Label>
                <View
                  style={{ height: space[4], backgroundColor: c().surface }}
                >
                  <View
                    style={{
                      height: space[4],
                      width: `${cloneStanding(active().progress).overall}%`,
                      backgroundColor: c().ink,
                    }}
                  />
                </View>
                <View style={{ ...row, gap: space[12] }}>
                  <Each of={cloneSteps()}>
                    {(step, i) => (
                      <Label
                        variant="small"
                        tone={
                          i() === cloneStanding(active().progress).step
                            ? "ink"
                            : "muted"
                        }
                      >
                        {step()}
                      </Label>
                    )}
                  </Each>
                </View>
                <If when={cloneSlow()}>
                  <Label variant="caption" tone="muted">
                    {waiting()}
                  </Label>
                </If>
                <Action
                  ui={ui}
                  phone={phone()}
                  testID={`${ui.style}-newconv-cancel-clone`}
                  label={uiText("newConvCancelClone")}
                  disabled={cancelling()}
                  onPress={() => void cancelClone()}
                />
              </View>
            )}
          </If>
        </StepScroll>
        <If when={input() && !phone() && strip()}>
          <View style={{ ...row, gap: space[8], paddingVertical: space[4] }}>
            <Label variant="caption" tone="muted" lines={1} style={grow}>
              {strip()}
            </Label>
            <Label variant="caption" tone="muted" lines={1}>
              {hints()}
            </Label>
          </View>
        </If>
      </If>
      <If
        when={
          (g.source() || g.canCancelDirectoryChange()) && !clone() && !direct()
        }
      >
        <View
          style={{
            ...row,
            gap: space[8],
            justifyContent: "space-between",
            flexWrap: "wrap",
            borderTopWidth: border.hair,
            borderColor: c().border,
            paddingTop: space[8],
            marginTop: space[4],
          }}
        >
          <If when={g.canCancelDirectoryChange() && !g.source()}>
            <Action
              ui={ui}
              phone={phone()}
              leading="back"
              label={t("Keep current folder", "保留原目录")}
              onPress={g.cancelDirectoryChange}
            />
          </If>
          <If when={kind() === "clone-location" || browsing() || g.custom()}>
            <Action
              ui={ui}
              phone={phone()}
              leading="back"
              label={uiText("back")}
              onPress={g.handleBack}
            />
          </If>
          <If when={browsing()}>
            <Action
              ui={ui}
              phone={phone()}
              primary
              label={t("Select this folder", "选择当前文件夹")}
              disabled={!listing() || stale() || !!error()}
              onPress={p.chooseCurrentFolder}
            />
          </If>
          <If when={!github()}>
            <Each of={docked()} key={(r) => r.id}>
              {(entry) => (
                <Action
                  ui={ui}
                  phone={phone()}
                  testID={entry().id === "dock:new" ? "place-mkdir" : undefined}
                  label={entry().label}
                  disabled={quiet() || entry().disabled}
                  selected={entry().id === current()?.id}
                  onPress={() => select(entry())}
                />
              )}
            </Each>
          </If>
        </View>
      </If>
    </View>
  );
}
