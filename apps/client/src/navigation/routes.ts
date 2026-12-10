import type { IconName } from "../components/icons";
import type { Message } from "../i18n";
import type { Navigation, Page } from "../shared/routes";

export type { Navigation, Page };

export type Destination = readonly [Page, Message, IconName];

export const sections: Destination[] = [
  ["chat", "chat", "chat"],
  ["pending", "pending", "bell"],
  ["tasks", "tasks", "tasks"],
  ["routines", "routines", "routines"],
  ["plugins", "plugins", "plugins"],
  ["usage", "usage", "usage"],
];
