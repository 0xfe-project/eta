import { machinesApi } from "../api/domains/machines";
import { queryErrorText } from "../api/eta-query";
import { useSubmit } from "../api/use-submit";
import { setTailscaleServeArgs } from "./remote-access";

/** Turning Tailscale HTTPS on and off: one switch at a time, saying which way it is going. */
export function useTailscaleServe() {
  const submit = useSubmit(machinesApi.mutations.setTailscaleServe, {
    errorPolicy: "inline",
    key: (vars) => (vars.enabled ? "enabling" : "disabling"),
  });
  const toggling = () =>
    submit.pending("enabling")
      ? "enabling"
      : submit.pending("disabling")
        ? "disabling"
        : "";
  return {
    toggling,
    error: () => queryErrorText(submit.error()),
    toggle: (
      enabled: boolean,
      port: number | undefined,
      handlers: Parameters<typeof submit.run>[1],
    ) => void submit.run(setTailscaleServeArgs(enabled, port), handlers),
  };
}
