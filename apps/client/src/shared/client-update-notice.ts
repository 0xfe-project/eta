import type { ClientOffer } from "../services/client-update";
import { BackHandler } from "nsh/mobile";
import { uiText } from "../i18n";
import { clientPlatform, clientUpdate } from "../services/client-update";

export type ClientUpdatePlatform =
  | "desktop"
  | "flatpak"
  | "android"
  | undefined;

export interface ClientUpdateNoticeState {
  offer: () => ClientOffer | undefined;
  notice: () => ClientOffer | undefined;
  checking?: () => boolean;
  progress?: () => { received: number; total?: number } | undefined;
  downloading: () => boolean;
  restarting: () => boolean;
  ready: () => boolean;
  busy: () => boolean;
  failure: () => string;
  percentage: () => number | undefined;
  download: () => Promise<void>;
  dismiss: () => void;
}

/** Notice copy for an available/ready/failed client update offer. */
export function clientUpdateNoticeMessage(
  offer: ClientOffer | undefined,
  platformKind: ClientUpdatePlatform = clientPlatform,
  update: Pick<ClientUpdateNoticeState, "failure" | "ready"> = clientUpdate,
): string {
  if (!offer) return "";
  if (update.failure()) return update.failure();
  if (offer.kind === "app" && !offer.update.canInstall) {
    if (platformKind === "android")
      return uiText("appUpdateNeedsApk", { version: offer.version });
    if (platformKind === "flatpak")
      return uiText("appUpdateNeedsFlatpak", { version: offer.version });
    return uiText("appUpdateManualDownload", { version: offer.version });
  }
  if (update.ready())
    return uiText("appUpdateReady", { version: offer.version });
  return uiText("appUpdateAvailable", { version: offer.version });
}

/** Action button label for the client update offer, from finding it to restarting into it. */
export function clientUpdateActionLabel(
  offer: ClientOffer,
  platformKind: ClientUpdatePlatform = clientPlatform,
  update: Pick<
    ClientUpdateNoticeState,
    "downloading" | "percentage" | "ready" | "restarting"
  > = clientUpdate,
): string {
  if (update.downloading()) {
    const percentage = update.percentage();
    return percentage === undefined
      ? uiText("downloading")
      : uiText("downloadingWithCount", { percentage });
  }
  if (update.ready())
    return offer.kind === "package"
      ? uiText("closeEtaToUpdate")
      : update.restarting()
        ? uiText("restarting")
        : uiText("restartToUpdate");
  if (offer.kind === "app" && !offer.update.canInstall) {
    if (platformKind === "android") return uiText("downloadApk");
    if (platformKind === "flatpak") return uiText("downloadFlatpak");
    return uiText("downloadRelease");
  }
  return uiText("downloadUpdate");
}

/** Download, then restart: the desktop asks first, Android closes the app. */
export function pressClientUpdateAction(
  confirm: () => void,
  update: Pick<
    ClientUpdateNoticeState,
    "offer" | "busy" | "ready" | "download"
  > = clientUpdate,
): void {
  const offer = update.offer();
  if (!offer || update.busy()) return;
  if (!update.ready()) {
    void update.download();
    return;
  }
  if (offer.kind === "package") BackHandler.exitApp();
  else confirm();
}
