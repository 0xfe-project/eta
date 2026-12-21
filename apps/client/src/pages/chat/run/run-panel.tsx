import type { JSX } from "nsh";
import { windowSize } from "nsh";
import { Modal } from "../../../components";
import { overlaySafeInsets } from "../../../components/safe-area";
import { space } from "../../../components/tokens";

/**
 * The frame a whole run is read in: a task run's log, a member's run, a reply's process. Its size
 * does not follow what is in it — 960 wide on a desktop, the window less 144 on a tablet, the
 * window's height less 100 (48 on a tablet) — so a log that grows while it is read does not move
 * the frame. On a phone it is the whole screen, over the tab bar. The body (`MemberRun`) draws its
 * own header and close button off a phone; a phone keeps the page header unless `hideHeader`.
 */
/** A run's panel on a desktop-wide window; narrower windows leave a margin around it. */
const runPanelWidth = 960;
// design-value: matches Legacy RunPanel 100px total vertical margin (50px top + 50px bottom) on desktop
const desktopRunMarginY = 50;

export function RunPanel(props: {
  /** The dialog's name; shown only in a phone's page header. */
  title: string;
  phone: boolean;
  hideHeader?: boolean;
  testID?: string;
  children: JSX.Element;
  onClose: () => void;
}) {
  const insets = overlaySafeInsets();
  const desktop = () => windowSize().width >= 1200;
  const modalHeight = () => {
    if (props.phone) return "100%" as const;
    const marginY = desktop() ? desktopRunMarginY : space[24];
    const topReserve = Math.max(marginY, insets().top + space[8]);
    const bottomReserve = insets().bottom + marginY;
    return Math.max(0, windowSize().height - topReserve - bottomReserve);
  };
  return (
    <Modal
      testID={props.testID}
      title={props.title}
      width={desktop() ? runPanelWidth : Math.max(0, windowSize().width - 144)}
      height={modalHeight()}
      phone={props.phone}
      phonePage={props.phone}
      hideHeader={props.hideHeader ?? !props.phone}
      modalFocus
      overPhoneNavigation
      onClose={props.onClose}
    >
      {props.children}
    </Modal>
  );
}
