import type { Component } from "@earendil-works/pi-tui";
import type { AttachmentView, MessageView } from "@eta/client-contracts";
import type { TabRef } from "../../config/types";
import type { ShellContext, View } from "../../extensions/types";
import type { ComposerHost, Submitted } from "./composer/editor";
import type { TranscriptItem } from "./contract";
import type { Feed, FeedState } from "./feed/store";
import type { Activity } from "./model/activity";
import type { ColumnContent } from "./transcript/column";
import { visibleWidth, VStack, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { isHiddenFromQueue } from "@eta/client-contracts";
import { formatKeyBinding } from "../../config/keys";
import { runCommandLine } from "../../extensions/command-line";
import { Lifecycle } from "../../extensions/view";
import { copyToClipboard } from "../../ui/clipboard";
import { shellMessages } from "../../ui/shell/messages";
import { truncateToWidth } from "../../ui/text-width";
import { captainNeedsModel } from "../kit/captain";
import { callErrorText } from "../kit/errors";
import { activityLine } from "./activity-line";
import { ComposerEditor } from "./composer/editor";
import { composerMessages } from "./composer/messages";
import { namedMembers, replyingNames } from "./facts";
import { feedFor, feedItems } from "./feed/store";
import { conversationMessages } from "./messages";
import { activityOf } from "./model/activity";
import { attachmentsOf } from "./model/attachments";
import { mentionedMembers } from "./model/mentions";
import { pasteBlocksOf } from "./model/paste-blocks";
import { lastRecallable } from "./model/recall";
import { queuedLine } from "./model/voices";
import { projectFiles } from "./project-files";
import { renderItem } from "./render";
import { markRead, sendMessage, stopReplies } from "./send";
import { createItemKeeper } from "./stable-items";
import { Ticker } from "./ticker";
import { MessageFinder } from "./transcript/find";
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
  private readonly ticker: Ticker;
  private readonly activity: () => Activity;
  private activityWidth = 0;
  private recalling = false;
  private readonly recalled = new Set<string>();
  private readonly finder: MessageFinder;
  private withCaptain = false;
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
    this.activity = memo(
      () => activityOf(this.state(), ctx.locale),
      () => [
        this.state().rows,
        this.state().members,
        this.state().agents,
        this.state().sessions,
        this.state().watches,
        ctx.locale,
      ],
    );
    this.ticker = new Ticker(
      () => this.activityText(this.activityWidth),
      () => this.lifecycle.redraw(),
    );
    this.finder = this.messageFinder();
    const ready = () => this.isReady();
    const sends = () => ready() && ctx.wire.can("conversations.send");
    this.addChild(
      lines((width) => this.statusLines(width)),
      { visible: () => !ready() },
    );
    this.addChild(
      lines((width) =>
        wrapTextWithAnsi(this.text()("captainNoModel"), width).map((line) =>
          this.muted(line, width),
        ),
      ),
      { shrink: 0, visible: () => ready() && this.needsModel() },
    );
    this.addChild(this.pane.scroll, { basis: 0, grow: 1, visible: ready });
    this.addChild(
      lines((width) =>
        this.mutedLines([this.noteLine() ?? this.awayLine()], width),
      ),
      { shrink: 1, visible: ready },
    );
    this.addChild(
      lines((width) => this.mutedLines(this.queuedLines(width), width)),
      { shrink: 1, visible: ready },
    );
    this.addChild(
      lines((width) => this.activityLines(width)),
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
    this.lifecycle.own(() => this.ticker.stop());
    this.lifecycle.own(() => this.detach?.());
    this.detach = feed.attach();
    this.lifecycle.own(feed.store.subscribe(() => this.find()));
    this.find();
    this.lifecycle.own(feed.store.subscribe(() => this.followCaptain()));
    this.followCaptain();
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
      this.ticker.stop();
      this.pane.save();
      this.detach?.();
      this.detach = undefined;
    }
    this.find();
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

  private followCaptain(): void {
    if (this.withCaptain || this.state().info?.kind !== "captain") return;
    this.withCaptain = true;
    this.lifecycle.own(this.ctx.wire.subscribe("captain"));
  }

  private needsModel(): boolean {
    return captainNeedsModel(
      this.ctx.wire.store.getState(),
      this.feed.conversationId,
    );
  }

  private find(): void {
    if (this.visible) this.finder.step();
  }

  private messageFinder(): MessageFinder {
    const { ctx, feed } = this;
    const t = ctx.messages(transcriptMessages);
    return new MessageFinder({
      feed,
      pane: this.pane,
      delivered: () =>
        ctx.wire.store.getState().targets[
          `conversations.${feed.conversationId}`
        ] !== undefined,
      gone: () => ctx.notify(t("messageGone"), "warning"),
      failed: (error) => {
        const reason = callErrorText(error, ctx.locale);
        ctx.notify(t("findFailed", { error: reason }), "error");
      },
      again: () => this.find(),
    });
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
      recall: () => this.recall(),
      dropFile: (file) => this.dropFile(file),
      filesLine: (names) => {
        const t = ctx.messages(composerMessages);
        return `${t("files", { names })}  ·  ${t("dropKey")}`;
      },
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
        attachments: message.attachments,
      }).catch((error: unknown) => {
        ctx.tui.requestRender();
        const reason = callErrorText(error, ctx.locale);
        if (editor.giveBack(message.written))
          throw new Error(reason, { cause: error });
        ctx.notify(this.text()("unsent", { error: reason }), "error");
      }),
    );
  }

  private recallable(): MessageView | undefined {
    return this.ctx.wire.can("conversations.recall")
      ? lastRecallable(this.state().held, this.recalled)
      : undefined;
  }

  private recall(): boolean {
    if (this.recalling) return true;
    const message = this.recallable();
    if (message === undefined) return false;
    this.recalling = true;
    this.ctx.wire
      .call<{ recalled: boolean }>("conversations", "recall", {
        conversationId: this.feed.conversationId,
        messageId: message.id,
      })
      .then(
        ({ recalled }) => {
          if (!recalled) {
            this.ctx.notify(this.text()("noLongerWaiting"), "warning");
            return;
          }
          this.recalled.add(message.id);
          this.editor.restore({
            text: message.text,
            pastes: pasteBlocksOf(message.data, message.text) ?? [],
            files: attachmentsOf(message.data),
          });
        },
        (error: unknown) =>
          this.ctx.notify(
            this.text()("takeBackFailed", {
              error: callErrorText(error, this.ctx.locale),
            }),
            "error",
          ),
      )
      .finally(() => {
        this.recalling = false;
        this.lifecycle.redraw();
      });
    return true;
  }

  private dropFile(file: AttachmentView): void {
    if (!this.ctx.wire.can("conversations.unattach")) return;
    this.ctx.wire
      .call("conversations", "unattach", {
        conversationId: this.feed.conversationId,
        attachmentId: file.id,
      })
      .catch((error: unknown) => {
        this.editor.attach([file]);
        this.ctx.notify(
          this.text()("unattachFailed", {
            name: file.name,
            error: callErrorText(error, this.ctx.locale),
          }),
          "error",
        );
        this.lifecycle.redraw();
      });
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

  private queuedLines(width: number): string[] {
    const { held, agents } = this.state();
    const next = this.editor.hasDraft ? undefined : this.recallable();
    return held
      .filter((message) => !isHiddenFromQueue(message))
      .map((message) => {
        const line = HELD_MARK + queuedLine(message, agents, this.ctx.locale);
        if (message !== next) return line;
        const hint = STATUS_SEPARATOR + this.text()("takeBack");
        return truncateToWidth(line, width - visibleWidth(hint)) + hint;
      });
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

  private noteLine(): string | undefined {
    const t = this.ctx.messages(transcriptMessages);
    if (this.pane.selecting) return t("selectKeys");
    if (this.finder.searching) return t("findingMessage");
    if (this.ctx.tui.hasOverlay())
      return t(this.pane.drawing ? "drawingOlder" : "searchShown");
    return this.state().loadingOlder ? t("loadingOlder") : undefined;
  }

  private activityText(width: number): string | undefined {
    if (this.ctx.wire.store.getState().status !== "open") return undefined;
    const keys = this.ctx.config.keybindings;
    const named = (action: "reply.stop" | "message.steer") => {
      const binding = keys[action][0];
      return binding === undefined ? undefined : formatKeyBinding(binding);
    };
    return activityLine(this.activity(), {
      now: Date.now(),
      width,
      locale: this.ctx.locale,
      stopKey: named("reply.stop"),
      steerKey: named("message.steer"),
    });
  }

  private activityLines(width: number): string[] {
    this.activityWidth = width;
    const line = this.activityText(width);
    const { running, waits } = this.activity();
    this.ticker.drew(
      line,
      this.visible &&
        !this.lifecycle.disposed &&
        line !== undefined &&
        running.length + waits.length > 0,
    );
    return this.mutedLines([line], width);
  }
}
