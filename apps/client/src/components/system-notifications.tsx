/**
 * The system banners for what is waiting and for Captain's replies: raised when eta is not in
 * front of the user.
 */
import { bindSystemNotifications } from "../shared/system-notifications";

export function SystemNotifications(props: {
  /** Captain's direct conversation id, which is not listed in `host.conversations()`. */
  captain?: () => string;
  /** Opens the conversation a notification is about, when its banner is pressed. */
  onOpen: (id: string) => void;
  /** Whether the user wants to be told what waits. */
  enabled: () => boolean;
}) {
  bindSystemNotifications(props);
  return null;
}
