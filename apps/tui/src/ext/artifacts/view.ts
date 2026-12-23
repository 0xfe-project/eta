import type { ArtifactResults, ArtifactView } from "@eta/client-contracts";
import type { ConnectionController } from "../../connection/types";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import { matchesKey } from "@earendil-works/pi-tui";
import { agentsOf } from "../../extensions/eager-lists";
import { hostHas } from "../../extensions/host-ops";
import { select } from "../../extensions/source";
import { copyToClipboard } from "../../ui/clipboard";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { Spinner } from "../../ui/components/spinner";
import { decisionGuard } from "../../ui/decision-guard";
import { shellMessages } from "../../ui/shell/messages";
import { callErrorText } from "../kit/errors";
import { reading } from "../kit/reading";
import { targetSource } from "../kit/wire-sources";
import { artifactMessages } from "./messages";
import { relativeTime } from "./relative-time";

const COMMAND = "artifacts";

type Opened =
  | { kind: "download" }
  | { kind: "loading" }
  | { kind: "failed"; error: string }
  | { kind: "preview"; url: string };

function hostOrigin(connection: ConnectionController): string {
  const { phase } = connection.getState();
  const url = "url" in phase ? (phase.url ?? "") : "";
  return url.replace(/\/+$/, "");
}

function absolute(origin: string, address: string): string {
  return address.startsWith("/") ? `${origin}${address}` : address;
}

export function artifactsView(
  ctx: ShellContext,
  handle: LayerHandle,
): LayerView {
  const t = ctx.messages(artifactMessages);
  const { wire, styles } = ctx;
  const openedAt = Date.now();
  let listed: ArtifactView[] | undefined;
  let opened: { artifact: ArtifactView; state: Opened } | undefined;
  let asked = 0;

  const artifacts = () =>
    (listed ?? []).slice().sort((a, b) => b.updatedAt - a.updatedAt);

  const open = (id: string) => {
    const artifact = artifacts().find((one) => one.id === id);
    const version = artifact?.versions[0];
    if (artifact === undefined || version === undefined) return;
    if (version.viewer !== "iframe") {
      opened = { artifact, state: { kind: "download" } };
      return;
    }
    if (!hostHas(ctx, "artifacts.preview", COMMAND)) return;
    const request = ++asked;
    opened = { artifact, state: { kind: "loading" } };
    const settle = (state: Opened) => {
      if (request !== asked) return;
      opened = { artifact, state };
      ctx.tui.requestRender();
    };
    wire
      .call<ArtifactResults["preview"]>("artifacts", "preview", {
        artifactId: artifact.id,
        version: version.number,
      })
      .then(
        (result) =>
          settle({
            kind: "preview",
            url: absolute(hostOrigin(ctx.connection), result.url),
          }),
        (error: unknown) =>
          settle({
            kind: "failed",
            error: callErrorText(error, ctx.locale),
          }),
      );
  };

  const list = new List(ctx, {
    items: () => {
      const agents = agentsOf(wire.store.getState());
      return artifacts().map((artifact) => {
        const publisher = agents.find(
          (agent) => agent.id === artifact.publisherAgentId,
        )?.name;
        return {
          key: artifact.id,
          label: artifact.title,
          hint: [
            `v${artifact.versions[0]?.number ?? 0}`,
            ...(publisher === undefined ? [] : [publisher]),
            relativeTime(artifact.updatedAt, openedAt, ctx.locale),
          ].join("  "),
        };
      });
    },
    empty: () => (listed === undefined ? "" : t("empty")),
    onPick: open,
  });

  const waiting = reading(ctx, ["artifacts"], () =>
    (opened === undefined && listed === undefined) ||
    opened?.state.kind === "loading"
      ? t("loading")
      : undefined,
  );
  const loading = new Spinner(ctx, waiting);

  const detail = new Lines(() => {
    if (opened === undefined) return [];
    const { artifact, state } = opened;
    if (state.kind === "download") return t("cannotPreview");
    if (state.kind === "failed") return styles.error(state.error);
    if (state.kind === "loading") return [];
    const shareUrl = artifact.versions[0]?.shareUrl ?? null;
    return [
      styles.accent(state.url),
      styles.muted(t("validForAnHour")),
      ...(shareUrl === null
        ? []
        : [
            t("publicAddress", {
              url: absolute(hostOrigin(ctx.connection), shareUrl),
            }),
          ]),
    ].join("\n");
  });

  const listParts: Part[] = [loading, list];
  const openedParts: Part[] = [loading, detail];

  const onOpenedKey = (layer: LayerView, data: string) => {
    if (matchesKey(data, "escape")) {
      asked += 1;
      opened = undefined;
      layer.rewind();
    } else if (matchesKey(data, "y") && opened?.state.kind === "preview") {
      decisionGuard(ctx.tui).claim();
      void copyToClipboard(opened.state.url).then((copied) => {
        if (copied) ctx.notify(t("copied"), "info");
        else ctx.notify(ctx.messages(shellMessages)("copyFailed"), "error");
      });
    }
  };

  const view: LayerView = new LayerView(ctx, {
    title: () =>
      opened === undefined
        ? t("title")
        : `${t("title")} · ${opened.artifact.title}`,
    footer: () =>
      opened === undefined
        ? t("listFooter")
        : opened.state.kind === "preview"
          ? t("previewFooter")
          : t("plainFooter"),
    body: () => (opened === undefined ? listParts : openedParts),
    onKey: (data) => {
      if (opened !== undefined) onOpenedKey(view, data);
      else if (matchesKey(data, "escape")) handle.close();
      else list.handleInput(data);
      view.redraw();
    },
  });
  view.own(() => loading.dispose());
  view.watch(targetSource(wire, "artifacts"), (target) => {
    listed = target?.sections.list as ArtifactView[] | undefined;
    view.redraw();
  });
  view.watch(select(wire.store, agentsOf), () => view.redraw());
  return view;
}
