import type { AgentView } from "@eta/client-contracts";
import type { ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import type { Model } from "../kit/models";
import type { Screen, Screens } from "../kit/screens";
import type { PersonaCardSummary } from "./first-run";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { quietAtFirst } from "../../ui/components/loading";
import { keepTogether } from "../../ui/text-width";
import { callErrorText } from "../kit/errors";
import { cardsWithAgents, readAgentsNow } from "./first-run";
import { setupMessages } from "./messages";

const AGENTS_WAIT_MS = 10_000;

export interface AgentsProgress {
  unticked: Set<string>;
  created: Set<string>;
}

export interface AgentsStepOptions {
  title: () => string;
  heading: Part;
  progress: AgentsProgress;
  cards: () => PersonaCardSummary[] | undefined;
  agents: () => AgentView[] | undefined;
  model: () => Model | undefined;
  onBack: () => void;
  onLeave: () => void;
  onDone: (created: number) => void;
}

export function agentsScreen(
  ctx: ShellContext,
  screens: Screens,
  options: AgentsStepOptions,
): Screen {
  const t = ctx.messages(setupMessages);
  const wire = ctx.wire;
  const { progress } = options;
  let busy = false;
  let left = false;
  let creating: string | undefined;
  let error: string | undefined;

  const loaded = () => {
    const cards = options.cards();
    const agents = options.agents();
    if (cards === undefined || agents === undefined) return undefined;
    const built = new Set([...cardsWithAgents(agents), ...progress.created]);
    return { cards, built };
  };

  const ticked = () => {
    const state = loaded();
    return new Set(
      (state?.cards ?? [])
        .map((card) => card.id)
        .filter((id) => !state?.built.has(id) && !progress.unticked.has(id)),
    );
  };

  const failed = (name: string, reason: string) => {
    if (left) ctx.notify(t("createFailed", { name, error: reason }), "error");
    else error = reason;
  };

  const createAll = async (wanted: readonly PersonaCardSummary[]) => {
    const created = new Set<string>();
    const model = options.model();
    error = undefined;
    let attempted = "";
    try {
      if (model === undefined) {
        error = t("agentsIntroNoModel");
        return;
      }
      for (const card of wanted) {
        attempted = card.name;
        const current = await readAgentsNow(wire, AGENTS_WAIT_MS);
        if (current === undefined) {
          failed(attempted, t("agentsUnread"));
          return;
        }
        if (cardsWithAgents(current).has(card.id)) continue;
        creating = card.name;
        screens.view.redraw();
        await wire.call<{ agent: AgentView }>("agents", "create", {
          name: card.name,
          persona: card.id,
          model: model.id,
        });
        created.add(card.id);
      }
      options.onDone(progress.created.size + created.size);
    } catch (cause) {
      failed(attempted, callErrorText(cause, ctx.locale));
    } finally {
      for (const id of created) progress.created.add(id);
      busy = false;
      creating = undefined;
      screens.view.redraw();
    }
  };

  const create = (chosen: ReadonlySet<string>) => {
    const state = loaded();
    if (busy || state === undefined) return;
    busy = true;
    ctx.reportFailure(
      createAll(state.cards.filter((card) => chosen.has(card.id))),
    );
  };

  const list = new List(ctx, {
    items: () => {
      const state = loaded();
      return (state?.cards ?? []).map((card) => ({
        key: card.id,
        label: card.name,
        disabled: state?.built.has(card.id) ?? false,
        ...(state?.built.has(card.id) ? { tag: t("built") } : {}),
      }));
    },
    empty: () => t("noCards"),
    onPick: () => {},
    check: {
      checked: ticked,
      onToggle: (key, next) => {
        if (busy) return;
        if (next) progress.unticked.delete(key);
        else progress.unticked.add(key);
      },
      onConfirm: create,
    },
  });

  const intro = new Lines(() => {
    const model = options.model();
    const text =
      model === undefined
        ? t("agentsIntroNoModel")
        : t("agentsIntro", {
            model: keepTogether(`${model.providerName} / ${model.name}`),
          });
    return `${text}\n `;
  });
  const waiting = quietAtFirst(ctx);
  const reading = new Lines(() =>
    ctx.styles.muted(waiting(t("loading")) ?? ""),
  );

  return {
    leave: () => {
      left = true;
    },
    title: options.title,
    footer: () => t(busy ? "creatingFooter" : "agentsFooter"),
    body: () =>
      loaded() === undefined
        ? [options.heading, reading]
        : [options.heading, intro, list],
    waiting: () => {
      if (!busy) return undefined;
      return creating === undefined
        ? t("loading")
        : t("creating", { name: keepTogether(creating) });
    },
    failure: () => error,
    key: (data) => {
      if (matchesKey(data, "escape")) options.onLeave();
      else if (!busy && matchesKey(data, "left")) options.onBack();
      else if (loaded()?.cards.length === 0 && matchesKey(data, "enter"))
        create(new Set());
      else if (loaded() !== undefined) list.handleInput(data);
    },
  };
}
