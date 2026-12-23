import type { LlmConnector, LlmLogin, LlmResults } from "@eta/client-contracts";
import { cleanup, effect, signal, untracked } from "nsh";
import { llmApi } from "../api/domains/llm";
import { useSubmit } from "../api/use-submit";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { llmProblemText, wireErrorText } from "./model-sources";

const POLL_MS = 1500;

/**
 * A device-code sign-in: started once when shown, polled while it waits, cancelled when left.
 */
export function useDeviceLogin(connector: LlmConnector, onDone: () => void) {
  const host = useHost();
  const loginStart = useSubmit(llmApi.mutations.loginStart, {
    errorPolicy: "inline",
  });
  const login = signal<LlmLogin | undefined>(undefined);
  const failure = signal<string | undefined>(undefined);
  const now = signal(Date.now());
  let alive = true;

  function cancel(id: string) {
    void host
      .call("llm", "loginCancel", { id }, { silent: true })
      .catch(() => undefined);
  }

  function start() {
    failure.set(undefined);
    login.set(undefined);
    void loginStart.run(
      { connector: connector.id },
      {
        onSuccess: (result) => {
          if (alive) login.set(result.login);
          else cancel(result.login.id);
        },
        onError: (cause) => {
          if (alive) failure.set(wireErrorText(cause));
        },
      },
    );
  }
  untracked(start);

  // Poll while it waits; a status that is not pending ends it.
  effect(() => {
    const current = login();
    if (current?.status !== "pending") return;
    const id = current.id;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await host.call<LlmResults["loginPoll"]>(
          "llm",
          "loginPoll",
          { id },
        );
        if (!active) return;
        login.set(result.login);
        if (result.login.status !== "pending") return;
      } catch (cause) {
        if (!active) return;
        failure.set(wireErrorText(cause));
        return;
      }
      timer = setTimeout(() => void poll(), POLL_MS);
    };
    timer = setTimeout(() => void poll(), POLL_MS);
    const clock = setInterval(() => now.set(Date.now()), 1000);
    cleanup(() => {
      active = false;
      clearTimeout(timer);
      clearInterval(clock);
    });
  });
  effect(() => {
    if (login()?.status === "succeeded") untracked(onDone);
  });
  cleanup(() => {
    alive = false;
    const current = untracked(login);
    if (current?.status === "pending") cancel(current.id);
  });

  return {
    login,
    start,
    starting: () => loginStart.pending(),
    seconds: () => {
      const current = login();
      return current
        ? Math.max(
            0,
            Math.round((new Date(current.expiresAt).getTime() - now()) / 1000),
          )
        : 0;
    },
    error: () => {
      const problem = failure();
      if (problem) return problem;
      const current = login();
      if (
        !current ||
        current.status === "pending" ||
        current.status === "succeeded"
      )
        return undefined;
      return current.error
        ? llmProblemText(current.error)
        : uiText("addSourceLoginFailed");
    },
  };
}

/**
 * A key the gateway holds (Google AI Studio): checked with the provider before it is kept.
 */
export function useKeyLogin(
  connector: LlmConnector,
  on: { pending: (pending: boolean) => void; done: () => void },
) {
  const signIn = useSubmit(llmApi.mutations.signInWithKey, {
    errorPolicy: "inline",
  });
  const apiKey = signal("");
  const failure = signal<string | undefined>(undefined);

  function save() {
    const key = apiKey().trim();
    if (!key || signIn.pending()) return;
    on.pending(true);
    failure.set(undefined);
    void signIn.run(
      { connector: connector.id, apiKey: key },
      {
        onSuccess: (done) => {
          if (done.status === "succeeded") on.done();
          else if (done.error) failure.set(llmProblemText(done.error));
        },
        onError: (cause) => failure.set(wireErrorText(cause)),
        onSettled: () => on.pending(false),
      },
    );
  }

  return { apiKey, failure, save };
}
