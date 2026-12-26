import type { MachineView } from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { LayerView } from "../../ui/components/layer-view";
import type { Screen } from "../kit/screens";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { decisionGuard } from "../../ui/decision-guard";
import { connectionUrl } from "../kit/connection";
import { createHostCall } from "../kit/host-call";
import { reading } from "../kit/reading";
import { screenLayer } from "../kit/screens";
import { targetSource } from "../kit/wire-sources";
import { enrollUrl } from "./address";
import { detailScreen } from "./detail";
import { KIND_KEYS, STATUS_KEYS } from "./facts";
import { machinesMessages } from "./messages";

interface Enrollment {
  code: string;
  expiresAt: number;
  url: string;
  command: string;
}

function formatTime(epochMs: number): string {
  const at = new Date(epochMs);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

export function machinesView(
  ctx: ShellContext,
  handle: LayerHandle,
): LayerView {
  const t = ctx.messages(machinesMessages);
  const wire = ctx.wire;
  const screens = screenLayer(ctx);
  const source = targetSource(wire, "machines");
  const list = () => source.get()?.sections.list as MachineView[] | undefined;
  const waiting = reading(ctx, ["machines"], () =>
    list() === undefined ? t("loading") : undefined,
  );

  const enroll = async () => {
    const { tailnet } = await wire.call<{ tailnet: string | null }>(
      "machines",
      "addresses",
      {},
    );
    const url = enrollUrl({
      tailnet,
      connectionUrl: connectionUrl(ctx.connection),
    });
    return wire.call<Enrollment>(
      "machines",
      "enroll",
      url === undefined ? {} : { url },
    );
  };

  function addScreen(): Screen {
    let enrollment: Enrollment | undefined;
    const enrolling = createHostCall(
      () => ctx.locale,
      () => screens.view.redraw(),
      (error) => ctx.notify(t("enrollFailed", { error }), "error"),
    );
    enrolling.run(enroll, (result) => {
      enrollment = result;
      screens.view.redraw();
    });
    const code = new Lines(() => {
      if (enrollment === undefined) return [];
      const { accent, muted } = ctx.styles;
      return [
        t("code", { code: enrollment.code }),
        t("expires", { time: formatTime(enrollment.expiresAt) }),
        "",
        t("runThis"),
        accent(enrollment.command),
        "",
        t("connectsTo", { url: enrollment.url }),
        muted(t("arrives")),
      ].join("\n");
    });
    return {
      title: () => t("title"),
      footer: () => t("addFooter"),
      body: () => [code],
      waiting: () =>
        enrollment === undefined && enrolling.error === undefined
          ? t("enrolling")
          : undefined,
      leave: () => enrolling.leave(),
      failure: () => enrolling.error,
      key: (data) => {
        if (matchesKey(data, "escape")) screens.show(listScreen());
      },
    };
  }

  function listScreen(): Screen {
    const rows = new List(ctx, {
      items: () =>
        (list() ?? []).map((machine) => ({
          key: machine.id,
          label: machine.name,
          hint: [
            t(KIND_KEYS[machine.kind]),
            t(STATUS_KEYS[machine.status]),
            ...(machine.os === null ? [] : [machine.os]),
          ].join(" · "),
          ...(machine.kind === "primary" ? { tag: t("thisHost") } : {}),
        })),
      empty: () => waiting() ?? t("empty"),
      onPick: (id) =>
        screens.show(
          detailScreen(ctx, screens, {
            machine: () => list()?.find((machine) => machine.id === id),
            onBack: () => screens.show(listScreen()),
          }),
        ),
    });
    return {
      title: () => t("title"),
      footer: () => t("listFooter"),
      body: () => [rows],
      key: (data) => {
        if (matchesKey(data, "escape")) handle.close();
        else if (matchesKey(data, "a")) {
          decisionGuard(ctx.tui).claim();
          screens.show(addScreen());
        } else rows.handleInput(data);
      },
    };
  }

  screens.show(listScreen());
  screens.view.watch(source, () => {});
  return screens.view;
}
