import type {
  PluginLogoResult,
  PluginLogosCachedResult,
} from "@eta/client-contracts";
import type { Signal } from "nsh";
import { effect, Image, signal, untracked, View } from "nsh";
import { useHost } from "../../../services/host";
import { avatarFill, avatarInitial } from "../../../shared/plugins-logic";
import { colors, nextElevation } from "../../../shared/theme";
import { border, radius, weight } from "../../../shared/tokens";
import { NextText } from "../../ui";

interface LogoCache {
  found: Map<string, Signal<string | null | undefined>>;
  asked: Set<string>;
  flying: Map<string, Promise<void>>;
  generation: Signal<number>;
}

const caches = new WeakMap<object, LogoCache>();

function cacheOf(host: object): LogoCache {
  let cache = caches.get(host);
  if (!cache) {
    cache = {
      found: new Map(),
      asked: new Set(),
      flying: new Map(),
      generation: signal(0),
    };
    caches.set(host, cache);
  }
  return cache;
}

const repoKey = (
  repo: { repo: string; ref: string; path: string },
  homepage: string | null | undefined,
): string =>
  ["repo", repo.repo, repo.ref, repo.path, homepage ?? ""].join("\n");

function slot(host: object, key: string): Signal<string | null | undefined> {
  const cache = cacheOf(host);
  let one = cache.found.get(key);
  if (!one) {
    one = signal<string | null | undefined>(undefined);
    cache.found.set(key, one);
  }
  return one;
}

export function clearNextLogoCache(host: object): void {
  const cache = caches.get(host);
  if (!cache) return;
  cache.found.clear();
  cache.asked.clear();
  cache.flying.clear();
  cache.generation.update((n) => n + 1);
}

const LOGOS_CACHED_WAIT_MS = 400;
const LOGOS_CACHED_BATCH = 50;

export type NextLogoAsk =
  | { repo: string; ref: string; path: string; homepage: string | null }
  | { composio: string };

const askKey = (ask: NextLogoAsk): string =>
  "composio" in ask ? `composio:${ask.composio}` : repoKey(ask, ask.homepage);

export async function primeNextLogos(
  host: ReturnType<typeof useHost>,
  asks: NextLogoAsk[],
  waitMs = LOGOS_CACHED_WAIT_MS,
): Promise<void> {
  const cache = cacheOf(host);
  const gen = untracked(() => cache.generation());
  const fresh = new Map<string, NextLogoAsk>();
  const waits = new Set<Promise<void>>();
  for (const ask of asks) {
    const key = askKey(ask);
    if (slot(host, key)() !== undefined) continue;
    const going = cache.flying.get(key);
    if (going) waits.add(going);
    else if (!cache.asked.has(key) && !fresh.has(key)) fresh.set(key, ask);
  }
  const entries = [...fresh.values()];
  const batchOf = async (batch: NextLogoAsk[]): Promise<void> => {
    const answer = await host
      .call<PluginLogosCachedResult>(
        "plugins",
        "logosCached",
        { entries: batch },
        { silent: true },
      )
      .catch(() => undefined);
    if (
      !answer ||
      !Array.isArray(answer.logos) ||
      untracked(() => cache.generation()) !== gen
    ) {
      return;
    }
    answer.logos.forEach((one, index) => {
      const ask = batch[index];
      if (!ask || !one) return;
      const one_ = slot(host, askKey(ask));
      if (one_() !== undefined) return;
      if (one.status === "hit") {
        one_.set(`data:${one.type};base64,${one.data}`);
      } else if (one.status === "miss") {
        one_.set(null);
      }
    });
  };
  for (let at = 0; at < entries.length; at += LOGOS_CACHED_BATCH) {
    const batch = entries.slice(at, at + LOGOS_CACHED_BATCH);
    const keys = batch.map(askKey);
    for (const key of keys) cache.asked.add(key);
    const done: Promise<void> = batchOf(batch).finally(() => {
      for (const key of keys) {
        if (cache.flying.get(key) === done) cache.flying.delete(key);
      }
    });
    for (const key of keys) cache.flying.set(key, done);
    waits.add(done);
  }
  if (waits.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(waits),
    new Promise<undefined>((done) => {
      timer = setTimeout(done, waitMs, undefined);
    }),
  ]);
  clearTimeout(timer);
}

const LOOKUPS = 4;
let running = 0;
const queued: (() => void)[] = [];
async function turn<T>(run: () => Promise<T>): Promise<T> {
  if (running >= LOOKUPS) await new Promise<void>((go) => queued.push(go));
  else running++;
  try {
    return await run();
  } finally {
    const next = queued.shift();
    if (next) next();
    else running--;
  }
}

export function NextPluginLogo(props: {
  name: string;
  homepage?: string | null;
  repo?: { repo: string; ref: string; path: string } | null;
  composio?: string | null;
  installed?: boolean;
  size?: number;
  tone?: "colorful" | "neutral";
}) {
  const host = useHost();
  const c = colors();
  const size = () => props.size ?? 32;
  const key = () =>
    props.installed
      ? `installed:${props.name}`
      : props.composio
        ? `composio:${props.composio}`
        : props.repo
          ? repoKey(props.repo, props.homepage)
          : (props.homepage ?? "");

  const state = () => {
    cacheOf(host).generation();
    return slot(host, key());
  };

  effect(() => {
    const at = key();
    const cache = cacheOf(host);
    const gen = cache.generation();
    const one = slot(host, at);
    if (!at || untracked(() => one()) !== undefined) return;
    untracked(() => {
      one.set(null);
      const repo = props.repo;
      const ask = () =>
        host.call<PluginLogoResult>(
          "plugins",
          "logo",
          props.installed
            ? { plugin: props.name }
            : props.composio
              ? { composio: props.composio }
              : repo
                ? { ...repo, homepage: props.homepage ?? null }
                : { homepage: at },
          { silent: true },
        );
      (repo || props.composio ? turn(ask) : ask())
        .then((logo) => {
          if (logo && untracked(() => cache.generation()) === gen) {
            one.set(`data:${logo.type};base64,${logo.data}`);
          }
        })
        .catch(() => undefined);
    });
  });

  const picture = () => state()();
  const el = () => nextElevation(c());
  const isNeutral = () => props.tone === "neutral";
  const tintFill = () => `${avatarFill(props.name)}18`;

  return (
    <View
      testID="plugin-avatar"
      accessibilityElementsHidden
      style={{
        width: size(),
        height: size(),
        borderRadius: size() <= 28 ? radius.md : radius.lg,
        overflow: "hidden",
        backgroundColor: isNeutral()
          ? el().recessed
          : picture()
            ? c().selectedSoft
            : tintFill(),
        borderWidth: border.hair,
        borderColor: el().isDark ? el().surfaceBorder : c().border,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <If
        when={picture()}
        else={
          <NextText
            variant={size() >= 40 ? "body" : "small"}
            weight={isNeutral() ? weight.strong : weight.bold}
            mono
            tone={isNeutral() ? "mutedInk" : undefined}
            style={isNeutral() ? undefined : { color: avatarFill(props.name) }}
          >
            {avatarInitial(props.name)}
          </NextText>
        }
      >
        <Image
          src={picture()!}
          fadeDuration={0}
          style={{ width: size(), height: size() }}
        />
      </If>
    </View>
  );
}
