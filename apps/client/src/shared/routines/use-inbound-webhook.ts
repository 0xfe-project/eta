import type { RoutineInfo, WebhookTriggerInfo } from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { ErrorPolicy } from "../../api/eta-query";
import type { Submit } from "../../api/use-submit";
import { effect, signal, untracked } from "nsh";
import { routinesApi } from "../../api/domains/routines";
import { useRead } from "../../api/use-read";
import { useSubmit } from "../../api/use-submit";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { showToast } from "../toast-store";
import { webhookFullUrl } from "./schedule";

/**
 * The inbound webhook of one routine and the writes to it. A change to the routine asks again and
 * resets the form; of the reads and writes out, only the latest one's answer is taken.
 * `releaseStale` frees the buttons also when an overtaken write settles.
 */
export function useInboundWebhook(
  routine: () => Pick<RoutineInfo, "id" | "trigger" | "updatedAt">,
  options: { errorPolicy: ErrorPolicy; releaseStale: boolean },
) {
  const host = useHost();
  const allowed = (op: string) => host.can(op) || host.state().ops.length === 0;

  const info = useRead(routinesApi.queries.webhookInfo, {
    errorPolicy: "inline",
    vars: () => {
      const current = routine();
      return current.trigger?.provider === "webhook" &&
        untracked(() => allowed("routines.webhookInfo"))
        ? { routineId: current.id }
        : undefined;
    },
  });
  const setSecret = useSubmit(routinesApi.mutations.webhookSetSecret, {
    errorPolicy: options.errorPolicy,
    lock: "open",
  });
  const rotate = useSubmit(routinesApi.mutations.webhookRotate, {
    errorPolicy: options.errorPolicy,
    lock: "open",
  });

  const actionError = signal("");
  const secretVisible = signal(false);
  const customSecret = signal("");
  const savingSecret = signal(false);
  const rotating = signal(false);
  const confirmRotate = signal(false);

  let latest = 0;
  let askedFor: string | undefined;

  effect(() => {
    const current = routine();
    const id = current.id;
    const provider = current.trigger?.provider;
    void JSON.stringify(current.trigger?.config ?? {});
    void current.updatedAt;
    untracked(() => {
      latest++;
      secretVisible.set(false);
      customSecret.set("");
      confirmRotate.set(false);
      savingSecret.set(false);
      rotating.set(false);
      actionError.set("");
      if (askedFor === id) info.reload();
      askedFor = provider === "webhook" ? id : undefined;
    });
  });

  function write<TVars extends { routineId: string }>(
    submit: Submit<WebhookTriggerInfo, TVars, never>,
    busy: Signal<boolean>,
    vars: TVars,
    written: () => void,
  ) {
    const mine = ++latest;
    info.drop();
    busy.set(true);
    actionError.set("");
    const release = () => {
      if (options.releaseStale || mine === latest) busy.set(false);
    };
    void submit.run(vars, {
      onSuccess: (updated) => {
        release();
        if (mine !== latest || routine().id !== vars.routineId) return;
        if (updated && typeof updated.path === "string") {
          info.set(updated);
          written();
        }
      },
      onError: (error) => {
        release();
        if (mine === latest) actionError.set(problemText(error));
      },
    });
  }

  return {
    info: info.data,
    loading: info.loading,
    loadError: () => {
      const error = info.error();
      return error ? problemText(error) : "";
    },
    retry: () => {
      latest++;
      info.reload();
    },
    fullUrl: () => {
      const current = info.data();
      return current ? webhookFullUrl(current, host.address()?.origin) : "";
    },
    canRotate: () => allowed("routines.webhookRotate"),
    canSetSecret: () => allowed("routines.webhookSetSecret"),
    actionError,
    secretVisible,
    customSecret,
    savingSecret,
    rotating,
    confirmRotate,
    saveSecret() {
      const secret = customSecret().trim();
      if (!secret || savingSecret()) return;
      write(
        setSecret,
        savingSecret,
        { routineId: routine().id, secret },
        () => {
          customSecret.set("");
          showToast({ title: uiText("webhookSecretSaved"), tone: "green" });
        },
      );
    },
    rotateCredentials() {
      if (rotating()) return;
      write(rotate, rotating, { routineId: routine().id }, () => {
        confirmRotate.set(false);
        secretVisible.set(false);
        showToast({ title: uiText("webhookRotated"), tone: "green" });
      });
    },
  };
}
