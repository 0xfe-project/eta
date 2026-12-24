import type { JSX, ViewRef, ViewStyle } from "nsh";
import type { Placement } from "nsh/base";
import type { MenuRows } from "./menu-rows";
import type { Layout } from "./theme";
import {
  cleanup,
  context,
  effect,
  inputModality,
  platform,
  reduceMotion,
  safeArea,
  signal,
  untracked,
  View,
} from "nsh";
import { createParts } from "nsh-ui-sdk";
import { menu } from "nsh-ui-sdk/primitives";
import { Menu, MenuItem, MenuSeparator, Popover, Sheet } from "nsh/base";
import {
  createCoveredCancel,
  createTrackedLayer,
} from "../shared/covered-layer";
import { isActivation } from "../shared/key-repeat";
import { canHover, touchScreen } from "../shared/pointer";
import { TextSelectable } from "../shared/text-selectable";
import { Compact } from "./density";
import { EmptyState } from "./empty-state";
import { createMenuRows } from "./menu-rows";
import { menuMotion } from "./motion";
import { screenInsets } from "./safe-area";
import { SmoothScroll } from "./smooth-scroll";
import { colors, focusRing, Screen } from "./theme";
import { space } from "./tokens";

/** The grabber atop a phone sheet. */
const grabberWidth = 36;
/** How much of the screen a phone's menu sheet may take. */
const sheetMaxHeight = "80%";
/**
 * How far a popup stays from the window edge. NSH's menu default is none, so an
 * upward menu sits on the top edge and the first row's glyphs are cut off.
 */
const popupMargin = space[8];

/** How a menu shows: a sheet at the bottom of the screen, or a popup at its trigger. */
export type MenuPresentation = "sheet" | "popup";

/**
 * How a menu shows in a layout. The layout decides, not the platform: a
 * phone's menu is the design's sheet at the bottom (full width, a grabber,
 * 52pt rows); a tablet's and a desktop's is a popup at the trigger, so an
 * iPad or an unfolded foldable, which draw the tablet layout, get the popup.
 */
export function menuPresentation(layout: Layout): MenuPresentation {
  return layout === "phone" ? "sheet" : "popup";
}

/** The NSH component that draws a menu. */
export type MenuEngine = "menu" | "popover" | "sheet";

/**
 * Which NSH component draws a presentation on this platform. A popup is
 * NSH's `Menu` on a desktop and a `Popover` on touch. A sheet is always eta's
 * `Sheet`: unlike NSH's `Menu`, it lets a short menu keep the same framing
 * and minimum height as a long one.
 */
export function menuEngine(
  presentation: MenuPresentation,
  desktop: boolean = platform.desktop,
  native: boolean = true,
): MenuEngine {
  if (presentation === "popup") return desktop && native ? "menu" : "popover";
  return "sheet";
}

export { canHover, touchScreen };

/** The least height of a menu row a finger presses, in a popup. */
export const touchRow = 44;

function Passthrough(props: { children?: JSX.Element }) {
  return <>{props.children}</>;
}

const MenuParts = createParts(menu, { root: Passthrough });

let rowCount = 0;

/** The menu around a `MenuRow`: whether NSH's `Menu` draws it, how it shows, and how to close it. */
const MenuHost = context<{
  native: boolean;
  sheet: boolean;
  close: () => void;
  rows?: MenuRows;
}>({ native: true, sheet: false, close: () => {} });

/** Whether the menu around it is a sheet: rows take the sheet's padding. */
export function inSheet() {
  return MenuHost().sheet;
}

/** The grabber at the top of a sheet. */
function Grabber() {
  const c = colors();
  return (
    <View
      testID="menu-grabber"
      style={{
        alignItems: "center",
        paddingTop: space[8],
        paddingBottom: space[4],
      }}
    >
      <View
        style={{
          width: grabberWidth,
          height: space[4],
          backgroundColor: c().strong,
        }}
      />
    </View>
  );
}

/**
 * A menu its trigger opens, shown as the layout says (`menuPresentation`): a
 * phone's sheet at the bottom with a grabber, else a popup at the trigger in
 * `popupStyle`. Its rows are `MenuRow`s, its rules `MenuRule`s.
 */
export function MenuFrame(props: {
  trigger: JSX.Element;
  /** The popup's look: width, border, padding. */
  popupStyle: ViewStyle;
  /** The sheet's, over its full width, top rule and canvas. */
  sheetStyle?: ViewStyle;
  /** Drawn under the sheet's grabber, such as a title row. */
  sheetHeader?: JSX.Element;
  align?: "start" | "end";
  offset?: number;
  margin?: number;
  /** Open (controlled), with `onOpenChange`; else it keeps its own state. */
  open?: boolean;
  /** The trigger opens nothing. */
  disabled?: boolean;
  /**
   * Use NSH's native `Menu` for desktop popups (default `true`). Set `false`
   * when the popup hosts interactive controls (such as a search field) or a
   * virtualized list that should not mount inside a Win32 native menu popup.
   */
  native?: boolean;
  /**
   * Wrap popup/sheet children in `SmoothScroll` (default `true`). Set `false`
   * when children manage their own virtualized scroll container (e.g. `List`).
   */
  scroll?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** What the menu says while it has no options to choose (one muted line): pass it only then. */
  empty?: string;
  children?: JSX.Element;
}) {
  const c = colors();
  const layout = Screen();
  const sheet = () => menuPresentation(layout()) === "sheet";
  const engine = () =>
    menuEngine(
      menuPresentation(layout()),
      platform.desktop,
      props.native ?? true,
    );
  const scrollable = () => props.scroll ?? true;
  const own = signal(false);
  const opened = () => !props.disabled && (props.open ?? own());
  const change = (next: boolean) => {
    if (next && props.disabled) return;
    own.set(next);
    props.onOpenChange?.(next);
  };
  const close = () => change(false);
  effect(() => {
    if (props.disabled && untracked(() => props.open ?? own())) close();
  });
  const layer = createTrackedLayer();
  const drawn = () => engine() !== "menu" && opened();
  const receiveCancel = createCoveredCancel({
    active: drawn,
    isTop: layer.isTop,
    cancel: close,
  });
  const onNativeOpenChange = (event: { open: boolean; reason: string }) => {
    if (event.reason === "cancel") receiveCancel();
    else change(event.open);
  };
  const rows = createMenuRows();
  const enter = () => {
    if (scrollable() && inputModality() === "keyboard") void rows.focusStart();
  };
  const surfaceInsets = screenInsets();
  const bottomInset = () => Math.max(safeArea().bottom, surfaceInsets().bottom);
  // At least `popupMargin` from the window, even when a caller asks for less.
  const edge = () => Math.max(props.margin ?? popupMargin, popupMargin);
  const room = signal<number | undefined>(undefined);
  const placed = signal<Placement>("bottom");
  const place = (event: {
    placement: Placement;
    available: { height: number };
  }) => {
    room.set(event.available.height);
    placed.set(event.placement);
  };
  // A popup grows out of the trigger's corner on the side it actually opened.
  const rise = () =>
    menuMotion(props.align ?? "start", reduceMotion(), placed());
  const sheetStyle = (): ViewStyle => {
    const baseBottom =
      typeof props.sheetStyle?.paddingBottom === "number"
        ? props.sheetStyle.paddingBottom
        : space[8];
    return {
      width: "100%",
      borderTopWidth: 1,
      borderColor: c().strong,
      backgroundColor: c().canvas,
      ...props.sheetStyle,
      paddingBottom: baseBottom + bottomInset(),
    };
  };
  const contentBody = (native: boolean, includeSheetChrome = true) => (
    <>
      <If when={sheet() && includeSheetChrome}>
        <Grabber />
        {props.sheetHeader}
      </If>
      <Compact>
        {props.children}
        <If when={props.empty}>
          {(text) => <MenuEmpty text={text()} native={native} />}
        </If>
      </Compact>
    </>
  );
  const content = (native: boolean) => (
    <MenuHost.Provider value={{ native, sheet: sheet(), close }}>
      {contentBody(native)}
    </MenuHost.Provider>
  );
  const viaMenu = () => (
    <Menu
      placement="bottom"
      align={props.align ?? "start"}
      offset={props.offset ?? 3}
      margin={edge()}
      open={props.disabled ? false : props.open}
      onOpenChange={(event) => change(event.open)}
      onPosition={place}
      popupStyle={
        sheet() ? sheetStyle() : { ...props.popupStyle, ...rise().style }
      }
      popupStartingStyle={sheet() ? undefined : rise().starting}
      popupEndingStyle={sheet() ? undefined : rise().ending}
      backdropStyle={{ backgroundColor: c().sheetScrim }}
      trigger={props.trigger}
    >
      {/* NSH's own menu scroll has no bar. This one is bounded by the room
          on the side the menu opened, and its bar shows while it scrolls. */}
      <SmoothScroll
        testID="menu-scroll"
        scrollbar={true}
        style={{ maxHeight: room(), flexShrink: 1 }}
      >
        {content(true)}
      </SmoothScroll>
    </Menu>
  );
  const viaPopover = () => (
    <MenuHost.Provider value={{ native: false, sheet: false, close, rows }}>
      <Popover
        placement="bottom"
        align={props.align ?? "start"}
        offset={props.offset ?? 3}
        margin={edge()}
        open={opened()}
        onOpenChange={onNativeOpenChange}
        onOpen={enter}
        onPosition={place}
        popupStyle={{ ...props.popupStyle, ...rise().style }}
        popupStartingStyle={rise().starting}
        popupEndingStyle={rise().ending}
        trigger={props.trigger}
      >
        <If
          when={scrollable()}
          else={
            <View role="menu" style={{ maxHeight: room(), flexShrink: 1 }}>
              {contentBody(false)}
            </View>
          }
        >
          <SmoothScroll
            role="menu"
            style={{ maxHeight: room(), flexShrink: 1 }}
            scrollbar={false}
          >
            {contentBody(false)}
          </SmoothScroll>
        </If>
      </Popover>
    </MenuHost.Provider>
  );
  const viaSheet = () => (
    <>
      <View
        role="button"
        accessibilityState={{ expanded: opened() }}
        onPress={() => change(!opened())}
        focusVisibleStyle={focusRing(c())}
        style={{ minWidth: 0 }}
      >
        {props.trigger}
      </View>
      {/* The sheet renders children in a top layer, so provide its menu host around it. */}
      <MenuHost.Provider value={{ native: false, sheet: true, close, rows }}>
        <Sheet
          side="bottom"
          open={opened()}
          autoFocus={!scrollable()}
          onOpenChange={onNativeOpenChange}
          onOpen={enter}
          popupStyle={{ ...sheetStyle(), maxHeight: sheetMaxHeight }}
          backdropStyle={{ backgroundColor: c().sheetScrim }}
        >
          <Grabber />
          {props.sheetHeader}
          <If
            when={scrollable()}
            else={
              <View role="menu" style={{ flexShrink: 1 }}>
                {contentBody(false, false)}
              </View>
            }
          >
            <SmoothScroll
              role="menu"
              style={{ flexShrink: 1 }}
              scrollbar={false}
            >
              {contentBody(false, false)}
            </SmoothScroll>
          </If>
        </Sheet>
      </MenuHost.Provider>
    </>
  );
  return (
    <MenuParts.Root
      open={drawn()}
      disabled={props.disabled}
      closeOnSelect={false}
      stack={layer.stack}
      onOpenChange={change}
    >
      <If
        when={engine() === "menu"}
        else={
          <If when={engine() === "popover"} else={viaSheet()}>
            {viaPopover()}
          </If>
        }
      >
        {viaMenu()}
      </If>
    </MenuParts.Root>
  );
}

/** A menu with nothing to choose: one muted line, no art, no button. In a menu the platform
 * draws, a disabled item holds it. */
function MenuEmpty(props: { text: string; native: boolean }) {
  const line = (
    <EmptyState
      size="menu"
      status="empty"
      loading={null}
      error={null}
      empty={{ title: props.text }}
      style={inSheet() ? { paddingHorizontal: space[16] } : undefined}
    />
  );
  return (
    <If when={props.native} else={line}>
      <MenuItem disabled accessibilityLabel={props.text}>
        {line}
      </MenuItem>
    </If>
  );
}

/**
 * A row of a `MenuFrame`: NSH's `MenuItem` where its `Menu` draws the menu,
 * else a pressable row that chooses and closes the popover or sheet.
 */
export function MenuRow(props: {
  label: string;
  /** A second line screen readers say, such as a status's hint. */
  description?: string;
  role?: "menuitem" | "menuitemradio";
  checked?: boolean;
  disabled?: boolean;
  style: ViewStyle;
  onSelect: () => void;
  children?: JSX.Element;
}) {
  const c = colors();
  const host = MenuHost();
  const hover = canHover ? { backgroundColor: c().selected } : undefined;
  const pressable = () => {
    const id = `menu-row-${++rowCount}`;
    const row = host.rows?.add({
      checked: () => Boolean(props.checked),
      disabled: () => Boolean(props.disabled),
    });
    cleanup(() => row?.remove());
    let view: ViewRef | undefined;
    const choose = () => {
      host.close();
      props.onSelect();
    };
    return (
      <MenuParts.Item
        value={id}
        order={row?.order()}
        ref={(node) => {
          view = node;
          row?.attach(node);
        }}
        onFocus={() =>
          view?.reveal({ vertical: "nearest", horizontal: "nearest" })
        }
        onLayout={() => host.rows?.moved()}
        role={props.role ?? "menuitem"}
        label={props.label}
        accessibilityDescription={props.description}
        accessibilityState={{
          checked: props.checked,
          disabled: props.disabled,
        }}
        disabled={props.disabled}
        focusable={!props.disabled}
        captureKeys={["enter", "space"]}
        onKeyDown={(event) => {
          if (isActivation(event)) choose();
        }}
        onPress={choose}
        hoverStyle={hover}
        activeStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{ cursor: "pointer", ...props.style }}
      >
        <TextSelectable.Provider value={false}>
          {props.children}
        </TextSelectable.Provider>
      </MenuParts.Item>
    );
  };
  return (
    <If when={host.native} else={pressable()}>
      <MenuItem
        disabled={props.disabled}
        role={props.role ?? "menuitem"}
        checked={props.checked}
        accessibilityLabel={props.label}
        accessibilityDescription={props.description}
        style={props.style}
        hoverStyle={hover}
        indicatorStyle={{ width: 0 }}
        onSelect={props.onSelect}
      >
        <TextSelectable.Provider value={false}>
          {props.children}
        </TextSelectable.Provider>
      </MenuItem>
    </If>
  );
}

/** A rule between a `MenuFrame`'s groups. */
export function MenuRule(props: { style: ViewStyle }) {
  return (
    <If when={MenuHost().native} else={<View style={props.style} />}>
      <MenuSeparator style={props.style} />
    </If>
  );
}
