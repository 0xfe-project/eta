import type { UpgradeArgs, UpgradeResults } from "@eta/client-contracts";
import { cleanup, effect, signal } from "nsh";
import { uiText } from "../i18n";
import { follow, useHost } from "../services/host";
import { problemText } from "../services/problem-text";
import { recentResult } from "./update-progress";

/** Where INSTALL.md puts the Host, for one that does not say how it was started. */
const WINDOWS_PROGRAM = '& "$env:LOCALAPPDATA\\eta-host\\eta-host.exe"';

/**
 * How the Host said to run it, when that is one Windows executable on a drive and nothing else: it
 * is pasted into an Administrator's PowerShell, and what answers at an address is not always the
 * Host. PowerShell takes curly single quotes for straight ones, so they are refused.
 */
function windowsProgram(said: string | undefined): string {
  const path = String.raw`[A-Za-z]:\\(?:[^'\u2018-\u201B\p{C}]|'')*`;
  return said !== undefined &&
    said.length <= 1000 &&
    new RegExp(
      `^(?:\\$env:USERPROFILE='${path}'; )?& '${path}\\.exe'$`,
      "u",
    ).test(said)
    ? said
    : WINDOWS_PROGRAM;
}

function describeError(error: unknown) {
  return problemText(error);
}

export function useHostUpdate(
  options: { closeConfirmImmediately?: boolean } = {},
) {
  const closeConfirmImmediately = options.closeConfirmImmediately ?? true;
  const host = useHost();
  const check = host.upgradeCheck;
  const pending = signal("");
  const error = signal("");
  const checkedAt = signal(0);
  const checkClock = signal(Date.now());
  const advanced = signal<boolean>();
  const notes = signal(false);
  const confirm = signal(false);
  const editor = signal<"upstream" | "token">();
  const draft = signal("");
  const status = host.upgrade;
  const connected = () => host.state().status === "open";
  const active = () => status()?.state === "running";
  const editable = () => connected() && !pending() && !active();
  const canRead = () => connected() && host.can("upgrade.check");
  /** The channel menu takes a choice during a check, which the save waits for. */
  const channelEditable = () =>
    host.can("upgrade.setPrerelease") &&
    !!check() &&
    connected() &&
    !active() &&
    (!pending() || pending() === "check");
  /** Why the Host's row has no release to tell, when it cannot have one. */
  const unavailable = () =>
    !connected()
      ? uiText("updateHostNotConnected")
      : !host.can("upgrade.check") && !check()
        ? uiText("updatesAreUnavailableForThisHost")
        : undefined;
  const failed = () =>
    ["failed", "rolled-back", "broken", "lost"].includes(status()?.state ?? "");
  /** The last upgrade, once it has ended, while it is recent enough to tell. */
  const result = () => recentResult(status(), checkClock());
  /** Pressed and not answered yet: the row says so before the Host does. */
  const launched = signal<string>();
  const starting = () =>
    !active() &&
    (pending() === "start" ||
      (launched() !== undefined && status()?.id !== launched()));
  const version = () =>
    status()?.state === "done"
      ? (status()?.to ?? check()?.version)
      : check()?.version;
  const offer = () =>
    !!check()?.available && !!check()?.latest && check()?.latest !== version();
  const token = () => check()?.token;
  const source = () => check()?.upstream;
  const checkedLabel = () => {
    const minutes = Math.floor(
      Math.max(0, checkClock() - checkedAt()) / 60_000,
    );
    if (minutes < 1) return uiText("updateCheckedJustNow");
    if (minutes < 60) return uiText("updateCheckedMinutes", { minutes });
    return uiText("updateCheckedHours", { hours: Math.floor(minutes / 60) });
  };

  async function read() {
    await host.checkUpgrade();
    const now = Date.now();
    checkedAt.set(now);
    checkClock.set(now);
  }

  /** The check under way, which a save waits for so its own answer comes last. */
  let checking: Promise<void> | undefined;
  async function refresh() {
    if (!canRead() || pending()) return;
    error.set("");
    pending.set("check");
    checking = read()
      .catch((problem: unknown) => {
        error.set(describeError(problem));
      })
      .finally(() => {
        pending.set("");
        checking = undefined;
      });
    await checking;
  }

  async function save<A extends "setPrerelease" | "setUpstream" | "setToken">(
    action: A,
    args: UpgradeArgs[A],
  ): Promise<boolean> {
    if (checking) await checking;
    if (!editable() || !host.can(`upgrade.${action}`)) return false;
    error.set("");
    pending.set(action);
    try {
      await host.call<UpgradeResults[A]>("upgrade", action, args);
      editor.set(undefined);
      draft.set("");
      notes.set(false);
      await read();
      return true;
    } catch (problem) {
      error.set(describeError(problem));
      return false;
    } finally {
      pending.set("");
    }
  }

  async function request<A extends "start" | "cancel">(
    action: A,
    args: UpgradeArgs[A],
  ) {
    if (!connected() || pending()) return;
    error.set("");
    pending.set(action);
    // The dialog closes at once in Legacy UI: the row says what happens next.
    if (action === "start" && closeConfirmImmediately) confirm.set(false);
    try {
      const answer = await host.call<UpgradeResults[A]>(
        "upgrade",
        action,
        args,
      );
      if (action === "start") launch((answer as UpgradeResults["start"]).id);
      confirm.set(false);
    } catch (problem) {
      error.set(describeError(problem));
    } finally {
      pending.set("");
      host.refreshUpgrade();
    }
  }

  // The Host answered with the upgrade's id; its status follows within a poll. A Host whose
  // status never comes stops counting as starting after a while.
  let launchTimer: ReturnType<typeof setTimeout> | undefined;
  function launch(id: string) {
    launched.set(id);
    clearTimeout(launchTimer);
    launchTimer = setTimeout(() => launched.set(undefined), 20_000);
  }
  effect(() => {
    const id = launched();
    if (id !== undefined && status()?.id === id) {
      clearTimeout(launchTimer);
      launched.set(undefined);
    }
  });
  cleanup(() => clearTimeout(launchTimer));

  /** While waiting for work: give up waiting and restart now, stopping it. */
  async function updateNow() {
    if (!connected() || pending()) return;
    error.set("");
    pending.set("start");
    try {
      await host.call<UpgradeResults["cancel"]>("upgrade", "cancel", {});
      const answer = await host.call<UpgradeResults["start"]>(
        "upgrade",
        "start",
        { force: true },
      );
      launch(answer.id);
    } catch (problem) {
      error.set(describeError(problem));
    } finally {
      pending.set("");
      host.refreshUpgrade();
    }
  }

  let checked = false;
  let completed = "";
  effect(() => {
    if (!canRead() || pending()) return;
    const state = status();
    const newCompletion = state?.state === "done" && state.id !== completed;
    if (checked && !newCompletion) return;
    if (state?.state === "done") completed = state.id;
    checked = true;
    void refresh();
  });
  const clock = setInterval(() => checkClock.set(Date.now()), 30_000);
  cleanup(() => clearInterval(clock));

  function edit(mode: "upstream" | "token") {
    error.set("");
    draft.set(mode === "upstream" ? (source()?.saved ?? "") : "");
    editor.set(mode);
  }

  function closeEditor() {
    if (pending()) return;
    editor.set(undefined);
    error.set("");
    draft.set("");
  }

  const needsWindowsService = () => check()?.blocked === "no-windows-service";
  const saysProgram = () => host.can("data.check");
  follow(() => (needsWindowsService() && saysProgram() ? "data" : undefined));
  /** The PowerShell command that sets up the service; undefined until the Host says its path. */
  const windowsServiceCommand = () => {
    if (!needsWindowsService()) return undefined;
    if (saysProgram() && !host.state().targets.data) return undefined;
    return `${windowsProgram(host.section<string>("data", "program"))} install-service`;
  };

  const canUpdate = () =>
    host.can("upgrade.start") && editable() && !check()?.blocked && offer();

  return {
    check,
    status,
    pending,
    error,
    checkedAt,
    checkedLabel,
    advanced,
    notes,
    confirm,
    editor,
    draft,
    connected,
    active,
    editable,
    channelEditable,
    unavailable,
    canRead,
    failed,
    result,
    starting,
    updateNow,
    version,
    offer,
    canUpdate,
    windowsServiceCommand,
    token,
    source,
    refresh,
    save,
    request,
    edit,
    closeEditor,
  };
}

export type HostUpdate = ReturnType<typeof useHostUpdate>;
