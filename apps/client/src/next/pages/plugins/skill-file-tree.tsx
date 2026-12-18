import type { SkillFileEntry } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { computed, effect, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextScroll, NextText } from "../../ui";
import {
  formatSkillSize,
  joinSkillPath,
  sortSkillEntries,
} from "./skill-helpers";

// design-value: spec #1145 right-docked bundle file tree width is 200px
const treeWidth = 200;
const treeRowHeight = 28; // control.md

interface FlattenedTreeNode {
  path: string;
  parentPath: string;
  name: string;
  entry: SkillFileEntry;
  depth: number;
  expanded: boolean;
  loading: boolean;
}

export function NextSkillFileTree(props: {
  rootEntries: SkillFileEntry[];
  selected: string;
  loadDirectory: (path: string) => Promise<SkillFileEntry[]>;
  onRead: (path: string) => void;
  /** Increment when skill reloads to drop cached subdirectory listings. */
  refreshKey?: number;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const expanded = signal<Record<string, boolean>>({});
  const childrenMap = signal<Record<string, SkillFileEntry[]>>({});
  const loadingMap = signal<Record<string, boolean>>({});
  const focusedPath = signal("");
  const itemRefs = new Map<string, ViewRef>();

  let lastRefreshKey = props.refreshKey;
  effect(() => {
    const key = props.refreshKey;
    if (key !== lastRefreshKey) {
      lastRefreshKey = key;
      expanded.set({});
      childrenMap.set({});
      loadingMap.set({});
    }
  });

  // Auto-expand ancestors of currently selected file (e.g. when following a relative link)
  effect(() => {
    const sel = props.selected;
    if (!sel || !sel.includes("/")) return;
    const parts = sel.split("/").slice(0, -1);
    let current = "";
    for (const part of parts) {
      current = joinSkillPath(current, part);
      if (!expanded()[current]) {
        void toggleDirectory(current, true);
      }
    }
  });

  async function toggleDirectory(path: string, forceOpen = false) {
    const isOpen = Boolean(expanded()[path]);
    if (isOpen && !forceOpen) {
      expanded.update((prev) => ({ ...prev, [path]: false }));
      return;
    }
    expanded.update((prev) => ({ ...prev, [path]: true }));
    if (childrenMap()[path] || loadingMap()[path]) return;
    loadingMap.update((prev) => ({ ...prev, [path]: true }));
    try {
      const loaded = await props.loadDirectory(path);
      childrenMap.update((prev) => ({ ...prev, [path]: loaded }));
    } catch {
      childrenMap.update((prev) => ({ ...prev, [path]: [] }));
    } finally {
      loadingMap.update((prev) => ({ ...prev, [path]: false }));
    }
  }

  const nodes = computed<FlattenedTreeNode[]>(() => {
    const out: FlattenedTreeNode[] = [];
    const exp = expanded();
    const map = childrenMap();
    const loading = loadingMap();

    const visit = (
      entries: readonly SkillFileEntry[],
      parentPath: string,
      depth: number,
    ) => {
      const sorted = sortSkillEntries(entries, depth === 0);
      for (const entry of sorted) {
        const path = joinSkillPath(parentPath, entry.path);
        const isDir = entry.kind === "directory";
        const isOpen = isDir && Boolean(exp[path]);
        out.push({
          path,
          parentPath,
          name: entry.path,
          entry,
          depth,
          expanded: isOpen,
          loading: isDir && Boolean(loading[path]),
        });
        if (isOpen) {
          const children = map[path];
          if (children) visit(children, path, depth + 1);
        }
      }
    };

    visit(props.rootEntries, "", 0);
    return out;
  });

  const activeFocusPath = () => {
    const list = nodes();
    const cur = focusedPath();
    if (cur && list.some((n) => n.path === cur)) return cur;
    if (props.selected && list.some((n) => n.path === props.selected))
      return props.selected;
    return list[0]?.path ?? "";
  };

  const focusNode = (path: string) => {
    focusedPath.set(path);
    const ref = itemRefs.get(path);
    if (ref) ref.focus?.();
  };

  const handleKeyDown = (node: FlattenedTreeNode, key: string) => {
    const list = nodes();
    const idx = list.findIndex((n) => n.path === node.path);
    if (idx < 0) return;

    if (key === "ArrowDown") {
      const next = list[idx + 1];
      if (next) focusNode(next.path);
    } else if (key === "ArrowUp") {
      const prev = list[idx - 1];
      if (prev) focusNode(prev.path);
    } else if (key === "Home") {
      const first = list[0];
      if (first) focusNode(first.path);
    } else if (key === "End") {
      const last = list.at(-1);
      if (last) focusNode(last.path);
    } else if (key === "ArrowRight") {
      if (node.entry.kind === "directory") {
        if (!node.expanded) {
          void toggleDirectory(node.path, true);
        } else {
          const next = list[idx + 1];
          if (next && next.parentPath === node.path) focusNode(next.path);
        }
      }
    } else if (key === "ArrowLeft") {
      if (node.entry.kind === "directory" && node.expanded) {
        void toggleDirectory(node.path);
      } else if (node.parentPath) {
        focusNode(node.parentPath);
      }
    } else if (key === "Enter" || key === " ") {
      if (node.entry.kind === "directory") void toggleDirectory(node.path);
      else if (node.entry.kind === "file") props.onRead(node.path);
    }
  };

  return (
    <View
      testID="next-skills-file-tree"
      style={{
        width: treeWidth,
        flexShrink: 0,
        backgroundColor: el().recessed,
        borderLeftWidth: border.hair,
        borderColor: el().isDark ? el().railBorder : c().border,
      }}
    >
      <View
        style={{
          ...row,
          height: control.touch,
          paddingHorizontal: space[12],
          borderBottomWidth: border.hair,
          borderColor: el().isDark ? el().railBorder : c().border,
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <NextText variant="caption" weight={weight.strong} tone="mutedInk">
          {uiText("files")}
        </NextText>
        <NextText variant="caption" tone="faint" mono tabular>
          {String(props.rootEntries.length)}
        </NextText>
      </View>
      <NextScroll style={{ flex: 1, minHeight: 0 }} scrollbar={false}>
        <View
          role="tree"
          accessibilityLabel={uiText("files")}
          style={{ padding: space[8], gap: space[2] }}
        >
          <If
            when={nodes().length > 0}
            else={
              <View style={{ padding: space[8] }}>
                <NextText variant="caption" tone="faint">
                  {uiText("skillNoFiles")}
                </NextText>
              </View>
            }
          >
            <Each of={nodes()} key={(n) => n.path}>
              {(node) => {
                const isDir = () => node().entry.kind === "directory";
                const isBlocked = () => node().entry.kind === "blocked";
                const isSelected = () =>
                  !isDir() && props.selected === node().path;
                const isFocusable = () =>
                  !isBlocked() && activeFocusPath() === node().path;
                const sizeText = () =>
                  !isDir() && !isBlocked() && node().entry.size > 0
                    ? formatSkillSize(node().entry.size)
                    : "";
                return (
                  <View
                    ref={(elRef) => {
                      const p = node().path;
                      if (elRef) itemRefs.set(p, elRef);
                      else itemRefs.delete(p);
                    }}
                    testID={`next-skills-tree-item:${node().path}`}
                    role="treeitem"
                    focusable={!isBlocked() && isFocusable()}
                    accessibilityLabel={node().name}
                    accessibilityState={{
                      selected: isSelected(),
                      expanded: isDir() ? node().expanded : undefined,
                      disabled: isBlocked(),
                    }}
                    disabled={isBlocked()}
                    onPress={() => {
                      focusedPath.set(node().path);
                      if (isDir()) void toggleDirectory(node().path);
                      else if (!isBlocked()) props.onRead(node().path);
                    }}
                    onKeyDown={(event) => {
                      const key = (event as { key?: string }).key;
                      if (!key) return;
                      if (
                        [
                          "ArrowDown",
                          "ArrowUp",
                          "ArrowLeft",
                          "ArrowRight",
                          "Home",
                          "End",
                          "Enter",
                          " ",
                        ].includes(key)
                      ) {
                        (
                          event as { preventDefault?: () => void }
                        ).preventDefault?.();
                        handleKeyDown(node(), key);
                      }
                    }}
                    hoverStyle={
                      isBlocked() || isSelected()
                        ? undefined
                        : { backgroundColor: c().selectedSoft }
                    }
                    focusVisibleStyle={
                      isBlocked() ? undefined : focusRing(c(), "inset")
                    }
                    style={{
                      ...row,
                      height: treeRowHeight,
                      paddingLeft: space[8] + node().depth * space[12],
                      paddingRight: space[8],
                      gap: space[4],
                      borderRadius: radius.md,
                      alignItems: "center",
                      opacity: isBlocked() ? opacity.disabled : 1,
                      backgroundColor: isSelected()
                        ? c().selected
                        : "transparent",
                      cursor: isBlocked() ? "default" : "pointer",
                    }}
                  >
                    <If
                      when={isDir()}
                      else={<View style={{ width: icon.sm, flexShrink: 0 }} />}
                    >
                      <KubaiIcon
                        name={node().expanded ? "down" : "right"}
                        sm
                        tone="muted"
                      />
                    </If>
                    <KubaiIcon
                      name={isDir() ? "folder" : "file"}
                      sm
                      tone={isSelected() ? "ink" : "muted"}
                    />
                    <NextText
                      variant="caption"
                      tone={isSelected() ? "ink" : "mutedInk"}
                      weight={isSelected() ? weight.strong : weight.regular}
                      lines={1}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {node().name}
                    </NextText>
                    <If when={sizeText()}>
                      <NextText variant="caption" tone="faint" mono tabular>
                        {sizeText()}
                      </NextText>
                    </If>
                  </View>
                );
              }}
            </Each>
          </If>
        </View>
      </NextScroll>
    </View>
  );
}
