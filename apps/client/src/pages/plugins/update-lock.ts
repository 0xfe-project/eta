import { uiText } from "../../i18n";
import { useHost } from "../../services/host";

/** Plugin file changes must not race a Host upgrade that can restart the service. */
export function usePluginUpdateLock() {
  const host = useHost();
  const blocked = () => host.upgrade()?.state === "running";
  const reason = () => uiText("pluginChangesPausedForUpdate");
  return { blocked, reason };
}
