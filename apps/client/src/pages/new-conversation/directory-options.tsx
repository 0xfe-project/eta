import type { InputRef, ViewRef } from "nsh";
import type { Layout } from "../../components";
import type { ChoiceRow } from "./place-choices";
import type { usePlaceFlow } from "./use-place-flow";
import {
  cloneStanding,
  managedGroupDisplayPath,
  moveActive,
  pageKey,
  setActive,
  setQuery,
  walkInto,
} from "@eta/client-contracts";
import { cleanup, effect, keymap, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import {
  Button,
  colors,
  focusRing,
  grow,
  Icon,
  Label,
  ListSkeleton,
  row,
  SmoothScroll,
  textFaces,
} from "../../components";
import { DownloadProgressBar } from "../../components/download-progress";
import { EmptyState } from "../../components/empty-state";
import { shownWhile } from "../../components/pending";
import { Spinner } from "../../components/spinner";
import {
  border,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { localizedText, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { Callout } from "../../ui";
import { failureText } from "./place-errors";

/** A place to choose: a finger's row on phones, a list row elsewhere. */
const optionRowHeight = { phone: 56, desktop: 28 } as const;
/** How much of a row its name may take; the rest is for the folder it is in. */
const nameShare = "70%";
/** The longest "where it is" a row shows before it drops the start of it. */
const detailLength = { phone: 40, desktop: 36 } as const;

function shortened(text: string, most: number) {
  return text.length > most ? `…${text.slice(text.length - most + 1)}` : text;
}

export function DirectoryOptions(props: {
  picker: ReturnType<typeof usePlaceFlow>;
  title: string;
  layout: Layout;
}) {
  const host = useHost();
  const phone = () => props.layout === "phone";
  const c = colors();
  const type = textFaces();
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
    machineName,
    machines,
    loading,
    partial,
    cloneProgress,
    cancelling,
    cancelClone,
    typed,
    stale,
    capped,
  } = props.picker;
  // While a clone runs, its progress takes the list's place.
  const listed = () =>
    cloneProgress() ? [] : rows().filter((entry) => !entry.docked);
  const emptyStart = () =>
    mode()?.kind === "start" && listed().length === 0 && !error() && !loading();
  const docked = () => rows().filter((entry) => entry.docked);
  const current = () => rows()[selected()];
  const refreshingShown = shownWhile(
    () => (loading() || busy()) && listed().length > 0,
  );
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
    switch (kind()) {
      case "machine":
        return localizedText("Search machines", "搜索机器");
      case "clone-location":
        return localizedText(
          "Type the path of the folder to clone into",
          "输入要克隆到的文件夹路径",
        );
      default:
        return localizedText(
          "Search folders or enter a path",
          "搜索文件夹或输入路径",
        );
    }
  };
  const waiting = () =>
    localizedText("Waiting for the machine…", "正在等待机器响应…");
  /** What an empty list says: what it lists, and the search that found none. */
  const nothing = () => {
    const asked = mode();
    if (browsing()) return localizedText("No subfolders", "没有子文件夹");
    if (kind() === "machine") return localizedText("No machines", "没有机器");
    switch (asked?.kind) {
      case "name":
        return localizedText(
          `No folders match “${asked.words}”`,
          `没有匹配「${asked.words}」的文件夹`,
        );
      case "github":
        return asked.words
          ? localizedText(
              `No repository matches “${asked.words}”. Paste its URL or type owner/repo.`,
              `没有找到「${asked.words}」。可以粘贴仓库网址，或输入 owner/repo。`,
            )
          : localizedText(
              "Paste a GitHub URL or type owner/repo.",
              "粘贴 GitHub 网址，或输入 owner/repo。",
            );
      case "machine":
        return localizedText("No machines match", "没有匹配的机器");
      case "start":
        return localizedText("No recent folders", "暂无最近使用的文件夹");
      default:
        return localizedText("No folders here", "这里没有文件夹");
    }
  };
  /** Why the list may not be all there is, when it may not. */
  const notice = () => {
    if (!partial() || cloneProgress()) return undefined;
    if (browsing())
      return localizedText("Folder list truncated", "文件夹列表未完整显示");
    switch (mode()?.kind) {
      case "path":
        return listed().length > 0
          ? localizedText(
              "Only the first folders are listed. Type to narrow them.",
              "只列出了前面的文件夹，输入名字可以缩小范围。",
            )
          : undefined;
      case "name":
        return capped()
          ? localizedText(
              "Showing the best matches. Type more to narrow them.",
              "只显示最接近的结果，多输入几个字可以缩小范围。",
            )
          : localizedText(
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
    localizedText("Connect", "连接"),
    localizedText("Download", "下载文件"),
    localizedText("Unpack", "整理文件"),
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
  let pointer: { x: number; y: number } | undefined;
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
      box?.setSelection(page().query.length);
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
  // The bindings leave with these rows, so Enter can edit the conversation name on the members step.
  effect(() => {
    // In the browser, Tab and Enter operate the focused drive, folder or footer button.
    if (browsing()) return;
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
              if (up)
                props.picker.type(
                  walkInto(up.display, flavor()),
                  listing()?.path,
                );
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
  const multiple = () => machines().length > 1;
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
        ? localizedText(
            `${keymap.label("mod+enter")} Choose`,
            `${keymap.label("mod+enter")} 选择`,
          )
        : "",
      entry.walk ? localizedText("Tab Open", "Tab 打开") : "",
      walking()
        ? localizedText("⇧Tab Up", "⇧Tab 上一级")
        : entry.reveal
          ? localizedText("⇧Tab Its folder", "⇧Tab 上级文件夹")
          : "",
    ];
    return parts.filter(Boolean).join(" · ");
  };
  const crumbText = (index: number) => {
    const crumbs = listing()?.crumbs ?? [];
    const separator = flavor() === "win32" ? "\\" : "/";
    const names = crumbs.slice(0, index + 1).map((crumb) => crumb.name);
    const [first = "", ...rest] = names;
    const head = /[\\/]$/.test(first) ? first : `${first}${separator}`;
    return `${head}${rest.map((name) => `${name}${separator}`).join("")}`;
  };

  const Row = (rowProps: { entry: ChoiceRow; index: number }) => {
    const entry = () => rowProps.entry;
    const active = () => !browsing() && selected() === rowProps.index;
    const trailing = () =>
      entry().choose
        ? {
            label: localizedText("Choose", "选择"),
            press: entry().choose!,
          }
        : entry().reveal
          ? {
              label: localizedText(
                "Show the folder it is in",
                "显示上级文件夹",
              ),
              press: entry().reveal!,
              icon: true,
            }
          : undefined;
    return (
      <View
        ref={(node: ViewRef) => rowRefs.set(entry().id, node)}
        role="button"
        accessibilityLabel={entry().label}
        accessibilityState={{
          disabled: !!entry().disabled || quiet(),
          selected: active(),
        }}
        onPress={() => {
          if (!quiet()) select(entry());
        }}
        onMouseMove={(event) => {
          if (browsing()) return;
          // A list that changes under a resting pointer keeps the keyboard's row.
          const { x, y } = event.pagePosition;
          if (pointer && pointer.x === x && pointer.y === y) return;
          pointer = { x, y };
          if (!quiet() && !entry().disabled && !active())
            flow.update((state) => setActive(state, rowProps.index));
        }}
        hoverStyle={browsing() ? { backgroundColor: c().selected } : undefined}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          ...row,
          minHeight: phone() ? optionRowHeight.phone : optionRowHeight.desktop,
          paddingLeft: space[16],
          // The row's own control stays clear of the list's scrollbar.
          paddingRight: trailing() ? space[12] : space[16],
          gap: space[8],
          borderLeftWidth: border.thick,
          borderColor: active() ? c().ink : "transparent",
          backgroundColor: active() ? c().selected : undefined,
          cursor: entry().disabled ? "default" : "pointer",
          opacity: entry().disabled ? opacity.disabled : 1,
        }}
      >
        <If when={browsing() || phone() || entry().docked}>
          <Icon name={entry().icon} size={icon.md} tone="muted" />
        </If>
        <View
          style={{
            ...grow,
            flexDirection: phone() ? "column" : "row",
            alignItems: phone() ? "stretch" : "center",
            gap: phone() ? 0 : space[8],
          }}
        >
          <View
            style={{
              ...row,
              gap: space[8],
              flexShrink: 0,
              maxWidth: nameShare,
            }}
          >
            <Label variant={entry().docked ? "small" : "body"} lines={1}>
              {entry().label}
            </Label>
            <If when={entry().git}>
              <Icon
                name="branch"
                size={icon.sm}
                tone="faint"
                accessibilityLabel={localizedText("Repository", "仓库")}
              />
            </If>
            <If when={entry().project}>
              <Label variant="caption" tone="blue" lines={1}>
                {entry().project}
              </Label>
            </If>
          </View>
          <If when={entry().detail && !(phone() && entry().docked)}>
            <Label
              tone="muted"
              variant="small"
              lines={1}
              style={{ flexShrink: 1, marginLeft: phone() ? 0 : "auto" }}
            >
              {shortened(
                entry().detail ?? "",
                phone() ? detailLength.phone : detailLength.desktop,
              )}
            </Label>
          </If>
        </View>
        <If when={trailing()}>
          {(action) => (
            <Button
              label={action().label}
              iconOnly={!!action().icon}
              icon={action().icon ? "right" : undefined}
              tone="ghost"
              size={phone() ? control.touch : control.sm}
              labelVariant="small"
              disabled={quiet()}
              onPress={() => {
                error.set(undefined);
                action().press();
              }}
            />
          )}
        </If>
      </View>
    );
  };

  return (
    <View style={{ ...grow }}>
      <If
        when={
          !browsing() &&
          kind() === "search" &&
          mode()?.kind !== "machine" &&
          !cloneProgress() &&
          props.picker.canChooseManaged()
        }
      >
        <View
          style={{
            paddingHorizontal: space[16],
            paddingTop: space[12],
            paddingBottom: space[8],
            flexShrink: 0,
          }}
        >
          <View
            testID="legacy-newconv-managed"
            role="button"
            focusable
            accessibilityLabel={uiText("newConvManagedTitle")}
            onPress={() => props.picker.chooseManaged()}
            hoverStyle={{
              backgroundColor: c().selected,
              borderColor: c().strong,
            }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[12],
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
              cursor: "pointer",
            }}
          >
            <View
              style={{
                width: control.md,
                height: control.md,
                borderWidth: 1,
                borderColor: c().border,
                backgroundColor: c().canvas,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Icon name="sparkles" size={icon.md} />
            </View>
            <View style={{ ...grow, gap: space[2] }}>
              <Label weight={weight.strong} lines={1}>
                {uiText("newConvManagedTitle")}
              </Label>
              <Label variant="small" tone="muted" lines={1}>
                {uiText("newConvManagedDesc", {
                  machine: machineName(),
                  path: managedGroupDisplayPath("", flavor(), {
                    placeholder: "<group>",
                  }),
                })}
              </Label>
            </View>
            <Icon name="right" size={icon.sm} tone="muted" />
          </View>
        </View>
      </If>
      <If when={!browsing()}>
        <View
          style={{
            ...row,
            height: phone() ? control.touch + space[4] : space[40],
            flexShrink: 0,
            paddingLeft: space[16],
            paddingRight: space[8],
            gap: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Icon name="search" size={icon.md} tone="muted" />
          <Each of={[`${pageKey(page())}\0${typed()}`]}>
            {() => (
              <Input
                ref={(node: InputRef) => {
                  box = node;
                }}
                accessibilityLabel={props.title}
                value={page().query}
                placeholder={placeholder()}
                autoFocus={!phone()}
                autoCapitalize="none"
                autoCorrect={false}
                submitBehavior="submit"
                onSubmit={() => select(settled())}
                onChange={({ value }) => {
                  error.set(undefined);
                  flow.update((state) => setQuery(state, value));
                }}
                style={{
                  ...grow,
                  height: phone() ? control.touch : control.lg,
                  color: c().ink,
                  placeholderColor: c().muted,
                  fontSize: type("body").size,
                }}
              />
            )}
          </Each>
          <If when={refreshingShown()}>
            <Spinner size={icon.sm} tone="muted" />
          </If>
          <If when={walking() ? listing()?.parent : undefined}>
            {(up) => (
              <Button
                label={localizedText("Up one level", "上一级")}
                icon="arrowUp"
                iconOnly
                tone="ghost"
                size={phone() ? control.touch : control.sm}
                tooltip={localizedText("Up one level (⇧Tab)", "上一级（⇧Tab）")}
                onPress={() =>
                  props.picker.type(
                    walkInto(up().display, flavor()),
                    listing()?.path,
                  )
                }
              />
            )}
          </If>
          <If when={page().query}>
            <Button
              label={localizedText("Clear", "清空")}
              icon="close"
              iconOnly
              tone="ghost"
              size={phone() ? control.touch : control.sm}
              tooltip={localizedText("Clear (Esc)", "清空（Esc）")}
              onPress={() => {
                error.set(undefined);
                props.picker.type("");
              }}
            />
          </If>
          <If when={kind() === "search" && multiple()}>
            <Button
              label={machineName()}
              tone="ghost"
              size={control.sm}
              labelVariant="small"
              labelTone="muted"
              tooltip={localizedText("Switch machine (@)", "换机器（@）")}
              onPress={() => props.picker.type("@")}
            />
          </If>
        </View>
      </If>
      <If when={browsing() && (listing()?.drives.length ?? 0) > 0}>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            gap: space[4],
            paddingHorizontal: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Each of={listing()?.drives ?? []} key={(drive) => drive}>
            {(drive) => (
              <Button
                label={drive()}
                tone="ghost"
                selected={listing()
                  ?.path.toLowerCase()
                  .startsWith(drive().toLowerCase())}
                size={phone() ? control.touch : control.md}
                onPress={() => props.picker.type(drive())}
              />
            )}
          </Each>
        </View>
      </If>
      <If
        when={
          walking() &&
          listing() &&
          !cloneProgress() &&
          !(browsing() && listing()?.drives.includes(listing()!.path))
        }
      >
        <View
          style={{
            ...row,
            flexShrink: 0,
            flexWrap: "wrap",
            paddingHorizontal: space[12],
            minHeight: phone() ? control.touch : control.md,
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <If when={browsing() && listing()?.parent}>
            <Button
              label={localizedText("Up one level", "上一级")}
              icon="arrowUp"
              iconOnly
              tone="ghost"
              size={phone() ? control.touch : control.md}
              onPress={() => {
                const up = listing()?.parent;
                if (up)
                  props.picker.type(
                    walkInto(up.display, flavor()),
                    listing()?.path,
                  );
              }}
            />
          </If>
          <Each of={listing()?.crumbs ?? []} key={(crumb) => crumb.path}>
            {(crumb, index) => (
              <View style={row}>
                <If
                  when={
                    index() > 0 &&
                    !/[\\/]$/.test(listing()?.crumbs[index() - 1]?.name ?? "")
                  }
                >
                  <Label variant="small" tone="faint">
                    {flavor() === "win32" ? "\\" : "/"}
                  </Label>
                </If>
                <Button
                  label={crumb().name}
                  style={
                    phone()
                      ? { minWidth: 0, paddingHorizontal: space[4] }
                      : undefined
                  }
                  tone="ghost"
                  size={phone() ? control.touch : control.sm}
                  labelVariant="small"
                  labelTone={
                    index() === (listing()?.crumbs.length ?? 0) - 1
                      ? "ink"
                      : "muted"
                  }
                  onPress={() => props.picker.type(crumbText(index()))}
                />
              </View>
            )}
          </Each>
        </View>
      </If>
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
            style={{
              flexShrink: 0,
              paddingHorizontal: space[16],
              paddingTop: space[8],
            }}
          />
        )}
      </If>
      <SmoothScroll
        style={emptyStart() ? { flexGrow: 0, flexShrink: 0 } : grow}
      >
        <Each of={listed()} key={(entry) => entry.id}>
          {(entry, index) => (
            <View>
              <If when={entry().section}>
                <Label
                  variant="caption"
                  tone="faint"
                  style={{
                    paddingHorizontal: space[16],
                    paddingTop: index() === 0 ? space[8] : space[12],
                    paddingBottom: space[4],
                  }}
                >
                  {entry().section}
                </Label>
              </If>
              <Row entry={entry()} index={index()} />
            </View>
          )}
        </Each>
        <If when={(loading() || busy()) && listed().length === 0}>
          <ListSkeleton
            label={waiting()}
            style={{ paddingHorizontal: space[16] }}
          />
        </If>
        <If
          when={
            listed().length === 0 &&
            !emptyStart() &&
            !loading() &&
            !busy() &&
            !error() &&
            !cloneProgress()
          }
        >
          <EmptyState
            size="row"
            status="empty"
            loading={waiting()}
            error={null}
            empty={{ title: nothing() }}
            announce={!!page().query}
            style={{ paddingHorizontal: space[16], paddingVertical: space[12] }}
          />
        </If>
        <If when={notice()}>
          {(text) => (
            <Label
              variant="small"
              tone="faint"
              style={{
                paddingHorizontal: space[16],
                paddingVertical: space[8],
              }}
            >
              {text()}
            </Label>
          )}
        </If>
        <If when={cloneProgress()}>
          {(active) => (
            <View style={{ padding: space[16], gap: space[8] }}>
              <Label variant="small" tone="muted">
                {localizedText(
                  `Cloning ${cloning() ?? active().repo} to`,
                  `正在把 ${cloning() ?? active().repo} 克隆到`,
                )}
              </Label>
              <Label>{active().target.display}</Label>
              <DownloadProgressBar
                value={cloneStanding(active().progress).overall}
                monochrome
              />
              <View style={{ ...row, gap: space[16] }}>
                <Each of={cloneSteps()}>
                  {(step, index) => {
                    const standing = () => cloneStanding(active().progress);
                    const running = () => standing().step === index();
                    return (
                      <Label
                        variant="caption"
                        tone={
                          running()
                            ? "ink"
                            : standing().step > index()
                              ? "green"
                              : "faint"
                        }
                      >
                        {running() && standing().percent !== null
                          ? `${step()} ${standing().percent}%`
                          : step()}
                      </Label>
                    );
                  }}
                </Each>
              </View>
              <If when={cloneSlow()}>
                <Label variant="small" tone="warningInk">
                  {uiText("takingLongerThanUsual")}
                </Label>
              </If>
              <Button
                label={localizedText("Cancel clone", "取消克隆")}
                size={phone() ? control.touch : undefined}
                disabled={cancelling() || !host.can("places.cancelClone")}
                onPress={() => void cancelClone()}
              />
            </View>
          )}
        </If>
      </SmoothScroll>
      <If when={docked().length > 0}>
        <View
          style={{
            flexShrink: 0,
            flexDirection: phone() ? "row" : "column",
            paddingVertical: phone() ? 0 : space[4],
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <Each of={docked()} key={(entry) => entry.id}>
            {(entry) => (
              <View style={phone() ? grow : undefined}>
                <Row
                  entry={entry()}
                  index={rows().findIndex((row) => row.id === entry().id)}
                />
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={strip()}>
        <View
          style={{
            ...row,
            flexShrink: 0,
            minHeight: control.md,
            paddingHorizontal: space[16],
            gap: space[12],
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label variant="small" tone="muted" lines={2} style={grow}>
            {strip()}
          </Label>
          <If when={hints()}>
            <Label variant="caption" tone="faint" lines={1}>
              {hints()}
            </Label>
          </If>
        </View>
      </If>
    </View>
  );
}
