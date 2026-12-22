import type { Component } from "@earendil-works/pi-tui";
import type { TabRef } from "../../config/types";
import type { ShellContext, View } from "../../extensions/types";
import type { ComposerHost, Submitted } from "./composer/editor";
import type { TranscriptItem } from "./contract";
import type { Feed, FeedState } from "./feed/store";
import type { ColumnContent } from "./transcript/column";
import { VStack, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { isHiddenFromQueue } from "@eta/client-contracts";
import { formatKeyBinding } from "../../config/keys";
import { runCommandLine } from "../../extensions/command-line";
import { Lifecycle } from "../../extensions/view";
import { copyToClipboard } from "../../ui/clipboard";
import { shellMessages } from "../../ui/shell/messages";
import { truncateToWidth } from "../../ui/text-width";
import { ComposerEditor } from "./composer/editor";
import { composerMessages } from "./composer/messages";
import { namedMembers, replyingNames } from "./facts";
import { feedFor, feedItems } from "./feed/store";
import { conversationMessages } from "./messages";
import { mentionedMembers } from "./model/mentions";
import { queuedLine } from "./model/voices";
import { projectFiles } from "./project-files";
import { renderItem } from "./render";
import { markRead, sendMessage, stopReplies } from "./send";
import { createItemKeeper } from "./stable-items";
import { transcriptMessages } from "./transcript/messages";
import { TranscriptPane } from "./transcript/pane";
import { isExpanded } from "./transcript/ui";

const HELD_MARK = "⧗ ";
const STATUS_SEPARATOR = " · ";

function lines(render: (width: number) => string[]): Component {
  return { render, invalidate: () => {} };
}

function memo<T>(make: () => T, inputs: () => readonly unknown[]): () => T {
  let was: readonly unknown[] | undefined;
  let value: T;
  return () => {
    const now = inputs();
    if (was === undefined || now.some((input, at) => input !== was![at])) {
      was = now;
      value = make();
    }
    return value;
  };
}

export class ConversationView extends VStack implements View {
  private readonly ctx: ShellContext;
  private readonly feed: Feed;
  private readonly lifecycle: Lifecycle;
  private readonly pane: TranscriptPane;
  private readonly editor: ComposerEditor;
  private detach: (() => void) | undefined;
  private visible = true;
  private drawnOldest: FeedState["rows"][number] | undefined;

  constructor(tab: TabRef, ctx: ShellContext) {
    super();
    this.ctx = ctx;
    const feed = feedFor(ctx.wire, tab.id);
    this.feed = feed;
    this.lifecycle = new Lifecycle(ctx.tui);
    this.pane = new TranscriptPane({
      tui: ctx.tui,
      styles: ctx.styles,
      renderItem,
      keybindings: () => ctx.config.keybindings,
      content: this.columnContent(),
      ui: () => feed.store.getState().ui,
      setUi: (update) => feed.setUi(update),
      reachedTop: () => this.loadOlder(),
      dragging: () =>
        (ctx.tui as unknown as { selectionPressActive: boolean })
          .selectionPressActive,
      laidOut: () => this.markRead(),
      copy: (text) => {
        void copyToClipboard(text).then((copied) => {
          if (copied) ctx.notify(ctx.messages(transcriptMessages)("copied"));
          else ctx.notify(ctx.messages(shellMessages)("copyFailed"), "error");
        });
      },
    });
    this.editor = this.composer();
    const ready = () => this.isReady();
    const sends = () => ready() && ctx.wire.can("conversations.send");
    this.addChild(
      lines((width) => this.statusLines(width)),
      { visible: () => !ready() },
    );
    this.addChild(this.pane.scroll, { basis: 0, grow: 1, visible: ready });
    this.addChild(
      lines((width) => this.mutedLines([this.awayLine()], width)),
      { shrink: 1, visible: ready },
    );
    this.addChild(
      lines((width) => this.mutedLines(this.queuedLines(), width)),
      { shrink: 1, visible: ready },
    );
    this.addChild(
      lines((width) => this.mutedLines([this.activityLine()], width)),
      { shrink: 0, visible: ready },
    );
    this.addChild(this.editor, { shrink: 0, visible: sends });
    this.addChild(
      lines((width) => [this.muted(this.text()("hostTooOld"), width)]),
      { shrink: 0, visible: () => ready() && !sends() },
    );
    let { restarted } = feed.store.getState();
    this.lifecycle.own(
      feed.store.subscribe((state) => {
        if (state.restarted !== restarted && !this.pane.following)
          ctx.notify(this.text()("gapReloads"));
        restarted = state.restarted;
        this.lifecycle.redraw();
      }),
    );
    this.lifecycle.own(ctx.wire.store.subscribe(() => this.lifecycle.redraw()));
    this.lifecycle.own(() => this.pane.dispose());
    this.lifecycle.own(() => this.detach?.());
    this.detach = feed.attach();
  }

  get focused(): boolean {
    return this.editor.focused;
  }

  set focused(focused: boolean) {
    this.editor.focused = focused;
  }

  get capturesViewportInput(): boolean {
    return this.editor.capturesViewportInput;
  }

  takesKey(): boolean {
    return this.pane.selecting;
  }

  handleInput(data: string): void {
    if (this.pane.handleKey(data)) return;
    if (this.isReady() && this.ctx.wire.can("conversations.send"))
      this.editor.handleInput(data);
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    if (visible) this.detach = this.feed.attach();
    else {
      this.pane.save();
      this.detach?.();
      this.detach = undefined;
    }
    this.lifecycle.redraw();
  }

  copyText(selected: string): string {
    return this.pane.unframed(selected);
  }

  copiedNotice(): string {
    return this.ctx.messages(transcriptMessages)("copied");
  }

  dispose(): void {
    this.lifecycle.dispose();
  }

  private state(): FeedState {
    return this.feed.store.getState();
  }

  private isReady(): boolean {
    return this.state().loaded && !this.isMissing();
  }

  private isMissing(): boolean {
    return (
      this.ctx.wire.store.getState().missing[
        `conversations.${this.feed.conversationId}`
      ] === true
    );
  }

  private text() {
    return this.ctx.messages(conversationMessages);
  }

  private muted(text: string, width: number): string {
    return this.ctx.styles.muted(truncateToWidth(text, width));
  }

  private columnContent(): () => ColumnContent {
    const state = () => this.state();
    const reviewKey = () => {
      const binding = this.ctx.config.keybindings["review.open"][0];
      return binding === undefined ? undefined : formatKeyBinding(binding);
    };
    const unfolded = memo(
      () => {
        const { expanded, expandAll } = state().ui;
        return (key: string) => isExpanded({ expanded, expandAll }, key);
      },
      () => [state().ui.expanded, state().ui.expandAll],
    );
    const keep = createItemKeeper();
    const stepsOpen = () =>
      this.ctx.config.transcript.toolCalls === "collapsed"
        ? unfolded()
        : undefined;
    const items = memo<readonly TranscriptItem[]>(
      () => keep(feedItems(state(), this.ctx.locale, reviewKey(), stepsOpen())),
      () => [
        state().rows,
        state().members,
        state().agents,
        state().info,
        state().sessions,
        this.ctx.locale,
        reviewKey(),
        stepsOpen(),
      ],
    );
    return () => ({
      items: this.itemsDrawn(items()),
      previewLines: this.ctx.config.toolOutput.previewLines,
      theme: this.ctx.config.theme,
      locale: this.ctx.locale,
      isExpanded: unfolded(),
    });
  }

  private itemsDrawn(
    items: readonly TranscriptItem[],
  ): readonly TranscriptItem[] {
    this.drawnOldest = this.state().rows[0];
    return items;
  }

  private composer(): ComposerEditor {
    const { ctx, feed } = this;
    const id = feed.conversationId;
    const host: ComposerHost = {
      keybindings: () => ctx.config.keybindings,
      locale: () => ctx.locale,
      hint: () => ctx.messages(composerMessages)("hint"),
      completeCommand: (prefix) =>
        ctx.commands.filter((command) => command.name.startsWith(prefix)),
      members: () => namedMembers(this.state()),
      loadFiles: () => {
        const projectId = this.state().info?.projectId;
        return projectId === undefined
          ? Promise.reject(new Error("the conversation has not loaded"))
          : projectFiles(ctx.wire, id, projectId);
      },
      replying: () => replyingNames(this.state()).length > 0,
      send: (message) => this.send(message),
      command: (line) =>
        void runCommandLine(
          line,
          {
            command: (name) => ctx.commands.find((each) => each.name === name),
          },
          ctx,
        ),
      stop: () => ctx.reportFailure(stopReplies(ctx.wire, id)),
      panel: () => ctx.selectPinnedTab(),
    };
    const kept = this.state().ui.composer;
    if (kept instanceof ComposerEditor) {
      kept.host = host;
      return kept;
    }
    const editor = new ComposerEditor(ctx.tui, ctx.styles, host);
    feed.setUi({ composer: editor });
    return editor;
  }

  private send(message: Submitted): void {
    const { ctx, editor } = this;
    const mentions = mentionedMembers(message.text, namedMembers(this.state()));
    ctx.reportFailure(
      sendMessage(ctx, this.feed.conversationId, {
        text: message.text,
        pastes: message.pastes,
        mentions,
        mode: message.mode,
      }).catch((error: unknown) => {
        ctx.tui.requestRender();
        if (editor.giveBack(message.written)) throw error;
        const reason = error instanceof Error ? error.message : String(error);
        ctx.notify(this.text()("unsent", { error: reason }), "error");
      }),
    );
  }

  private loadOlder(): void {
    const { hasOlder, loadingOlder, rows } = this.state();
    if (hasOlder && !loadingOlder && rows[0] === this.drawnOldest)
      this.ctx.reportFailure(this.feed.loadOlder());
  }

  private markRead(): void {
    const info = this.state().info;
    if (
      this.visible &&
      this.pane.following &&
      info !== undefined &&
      info.lastSeq > info.readSeq
    )
      markRead(this.ctx.wire, this.feed.conversationId, info.lastSeq);
  }

  private statusLines(width: number): string[] {
    return this.isMissing()
      ? wrapTextWithAnsi(this.text()("missing"), width)
      : [this.muted(this.text()("loading"), width)];
  }

  private mutedLines(
    shown: readonly (string | undefined)[],
    width: number,
  ): string[] {
    return shown
      .filter((line): line is string => line !== undefined)
      .map((line) => this.muted(line, width));
  }

  private queuedLines(): string[] {
    const { held, agents } = this.state();
    return held
      .filter((message) => !isHiddenFromQueue(message))
      .map(
        (message) => HELD_MARK + queuedLine(message, agents, this.ctx.locale),
      );
  }

  private awayLine(): string | undefined {
    if (this.pane.following) return undefined;
    const t = this.ctx.messages(transcriptMessages);
    const bottom = this.ctx.config.keybindings["transcript.bottom"][0];
    const { scroll } = this.pane;
    return bottom === undefined
      ? t("below", {
          count: Math.max(
            0,
            this.pane.height - scroll.scrollTop - scroll.viewportHeight,
          ),
        })
      : t("bottomKey", { key: formatKeyBinding(bottom) });
  }

  private activityLine(): string | undefined {
    const t = this.ctx.messages(transcriptMessages);
    if (this.pane.selecting) return t("selectKeys");
    if (this.ctx.tui.hasOverlay())
      return t(this.pane.drawing ? "drawingOlder" : "searchShown");
    if (this.state().loadingOlder) return t("loadingOlder");
    const names = replyingNames(this.state());
    return names.length === 0 ? undefined : this.replyStatus(names);
  }

  private replyStatus(names: readonly string[]): string {
    const t = this.text();
    const keys = this.ctx.config.keybindings;
    const stopKey = keys["reply.stop"][0];
    const steerKey = keys["message.steer"][0];
    return [
      t(names.length === 1 ? "replyingOne" : "replyingMany", {
        names: names.join(t("nameSeparator")),
      }),
      ...(stopKey ? [t("stopKey", { key: formatKeyBinding(stopKey) })] : []),
      ...(steerKey ? [t("steerKey", { key: formatKeyBinding(steerKey) })] : []),
    ].join(STATUS_SEPARATOR);
  }
}
