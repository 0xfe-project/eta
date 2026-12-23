import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import type {
  AttachmentView,
  ConversationResults,
  MessageView,
} from "@eta/client-contracts";
import type { TabRef } from "../../config/types";
import type { ShellContext, View } from "../../extensions/types";
import type { Attachments } from "./composer/attachments";
import type { ComposerHost, Fate, Submitted } from "./composer/editor";
import type { Written } from "./composer/undelivered";
import type { TranscriptItem } from "./contract";
import type { Feed, FeedState } from "./feed/store";
import type { Activity } from "./model/activity";
import type { ColumnContent } from "./transcript/column";
import type { Covering } from "./transcript/scroll";
import {
  getKeybindings,
  visibleWidth,
  VStack,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { isHiddenFromQueue } from "@eta/client-contracts";
import { formatKeyBinding } from "../../config/keys";
import { runCommandLine } from "../../extensions/command-line";
import { Lifecycle } from "../../extensions/view";
import { copyToClipboard } from "../../ui/clipboard";
import { quietAtFirst } from "../../ui/components/loading";
import { EtaScreen } from "../../ui/screen";
import { shellMessages } from "../../ui/shell/messages";
import { truncateToWidth } from "../../ui/text-width";
import { captainNeedsModel } from "../kit/captain";
import { callErrorText } from "../kit/errors";
import { activityLine } from "./activity-line";
import { composerHint } from "./composer/addressee";
import { ComposerEditor } from "./composer/editor";
import { deliverFirstMessage } from "./composer/first-message";
import { composerMessages } from "./composer/messages";
import {
  dropMissingFiles,
  keepForWithdrawal,
  uploadFile,
} from "./composer/upload";
import { uploadFailed } from "./composer/upload-messages";
import { messageArrived, namedMembers, replyingNames } from "./facts";
import { feedFor, feedItems } from "./feed/store";
import { conversationMessages } from "./messages";
import { activityOf } from "./model/activity";
import { attachmentsOf } from "./model/attachments";
import { mentionedMembers } from "./model/mentions";
import { currentNextLine } from "./model/next-line";
import { ownMessages } from "./model/own-messages";
import { pasteBlocksOf } from "./model/paste-blocks";
import { lastRecallable } from "./model/recall";
import { runningReplies } from "./model/timeline";
import { queuedLine } from "./model/voices";
import { projectFiles } from "./project-files";
import { renderItem } from "./render";
import {
  markRead,
  mayHaveArrived,
  onSending,
  sendMessage,
  stopReplies,
} from "./send";
import { createItemKeeper } from "./stable-items";
import { Ticker } from "./ticker";
import { MessageFinder } from "./transcript/find";
import { FRAME_INSET, framesShown } from "./transcript/frames";
import { transcriptMessages } from "./transcript/messages";
import { TranscriptPane } from "./transcript/pane";
import { isExpanded } from "./transcript/ui";

const LEAST_ACTIVITY_COLUMNS = 8;
const ROOMY_ROWS = 12;
const HELD_MARK = "⧗ ";
const STATUS_SEPARATOR = " · ";
function unsentNotice(written: Written) {
  if (written.files.length === 0) return "unsent";
  return written.text.trim() === "" ? "unsentFiles" : "unsentWithFiles";
}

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

function aboutTab(ctx: ShellContext, tab: TabRef): ShellContext {
  let own: TabRef | undefined = tab;
  const notify: ShellContext["notify"] = (text, tone, about = own) =>
    ctx.notify(text, tone, about);
  const reportFailure: ShellContext["reportFailure"] = (task, about = own) =>
    ctx.reportFailure(task, about);
  const underway: ShellContext["underway"] = (label, about = own, over) =>
    ctx.underway(label, about, over);
  const openLayer: ShellContext["openLayer"] = (create) => {
    own = undefined;
    return ctx.openLayer(create);
  };
  return Object.create(ctx, {
    notify: { value: notify },
    reportFailure: { value: reportFailure },
    underway: { value: underway },
    openLayer: { value: openLayer },
  }) as ShellContext;
}

export class ConversationView extends VStack implements View {
  private readonly tab: TabRef;
  private readonly ctx: ShellContext;
  private readonly feed: Feed;
  private readonly lifecycle: Lifecycle;
  private readonly pane: TranscriptPane;
  private readonly editor: ComposerEditor;
  private readonly ticker: Ticker;
  private readonly activity: () => Activity;
  private activityWidth = 0;
  private activityWhole = false;
  private recalling = false;
  private readonly quiet: (message: string) => string | undefined;
  private readonly recalled = new Set<string>();
  private readonly finder: MessageFinder;
  private withCaptain = false;
  private detach: (() => void) | undefined;
  private visible = true;
  private drawnOldest: FeedState["rows"][number] | undefined;
  private hintedWhile: "replying" | "loading" | undefined;

  constructor(tab: TabRef, ctx: ShellContext) {
    super();
    this.ctx = ctx;
    this.tab = tab;
    this.quiet = quietAtFirst(ctx);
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
      countsBelow: () =>
        ctx.config.keybindings["transcript.bottom"].length === 0,
      covering: () => this.covering(),
      copy: (text) => {
        void copyToClipboard(text).then((copied) => {
          if (copied) ctx.notify(ctx.messages(transcriptMessages)("copied"));
          else this.failed(ctx.messages(shellMessages)("copyFailed"));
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
      () => this.activityText(this.activityWidth, this.activityWhole),
      () => this.lifecycle.redraw(),
    );
    this.finder = this.messageFinder();
    const ready = () => this.isReady();
    this.addChild(
      lines((width) => this.statusLines(width)),
      { basis: 0, grow: 1, visible: () => !ready() },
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
      lines((width) => this.mutedLines(this.queuedLines(width), width)),
      { shrink: 1, visible: ready },
    );
    this.addChild(
      lines((width) => this.statusRow(width)),
      {
        shrink: 1,
        visible: ({ height }) =>
          ready() && (height >= ROOMY_ROWS || this.hasStatus()),
      },
    );
    this.addChild(this.editor, {
      shrink: 0,
      visible: () => this.takesInput(),
    });
    this.addChild(
      lines((width) => [this.muted(this.text()("hostTooOld"), width)]),
      { shrink: 0, visible: () => ready() && !this.takesInput() },
    );
    this.lifecycle.own(feed.store.subscribe(() => this.reconcile()));
    this.reconcile();
    let { restarted } = feed.store.getState();
    this.lifecycle.own(
      feed.store.subscribe((state) => {
        if (state.restarted !== restarted && !this.pane.following)
          ctx.notify(this.text()("gapReloads"));
        restarted = state.restarted;
        if (replyingNames(state).length === 0) this.dropHint("replying");
        if (state.loaded) this.dropHint("loading");
        this.lifecycle.redraw();
      }),
    );
    this.lifecycle.own(ctx.wire.store.subscribe(() => this.lifecycle.redraw()));
    this.lifecycle.own(() => this.pane.dispose());
    this.lifecycle.own(
      onSending(this.feed, () => this.pane.scroll.scrollToEnd()),
    );
    if (ctx.tui instanceof EtaScreen)
      this.lifecycle.own(
        ctx.tui.onUserAction(() => this.pane.scroll.stopGlide()),
      );
    this.lifecycle.own(() => this.ticker.stop());
    this.lifecycle.own(() => this.detach?.());
    this.detach = feed.attach();
    this.lifecycle.own(feed.store.subscribe(() => this.find()));
    this.find();
    this.lifecycle.own(feed.store.subscribe(() => this.followCaptain()));
    this.followCaptain();
    this.lifecycle.own(deliverFirstMessage(ctx.wire, feed, this.editor));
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

  holdsText(): boolean {
    return this.takesInput() && this.editor.getText() !== "";
  }

  clearText(): boolean {
    return this.takesInput() && this.edit(() => this.editor.clearDraft());
  }

  takesOnlyTyping(): boolean {
    return this.takesInput() && !this.pane.selecting;
  }

  inputEmpty(): boolean {
    return !this.pane.selecting && this.editor.getText() === "";
  }

  takesKey(): boolean {
    return this.pane.selecting;
  }

  handleInput(data: string): void {
    if (this.pane.handleKey(data)) return;
    if (this.takesInput())
      this.edit(
        () => this.editor.handleInput(data),
        getKeybindings().matches(data, "tui.input.submit"),
      );
  }

  drawsAboveInput(): boolean {
    return this.isReady();
  }

  private takesInput(): boolean {
    return !this.isMissing() && this.ctx.wire.can("conversations.send");
  }

  private dropHint(state: "replying" | "loading"): void {
    if (this.hintedWhile !== state) return;
    this.hintedWhile = undefined;
    this.ctx.dismissKeyHint();
  }

  private edit<T>(change: () => T, submits = false): T {
    const { aboveInput } = this.ctx;
    const standing = aboveInput.failureId(this.tab);
    const text = this.editor.getText();
    const files = this.editor.attachments.list;
    const result = change();
    if (
      standing !== undefined &&
      (submits ||
        this.editor.getText() !== text ||
        this.editor.attachments.list !== files)
    )
      aboveInput.dismiss(this.tab, standing);
    return result;
  }

  private failed(text: string): void {
    this.ctx.notify(text, "error", this.tab);
  }

  override handleMouse(
    event: TuiMouseEvent,
  ): ReturnType<VStack["handleMouse"]> {
    if (event.type !== "wheel" || !this.isReady()) return undefined;
    this.pane.scroll.glideBy(event.wheelDelta ?? 0);
    const { screenX, screenY, x, y, width, height } = event;
    return {
      handled: true,
      render: false,
      target: {
        component: this,
        originX: screenX - x,
        originY: screenY - y,
        width,
        height,
      },
    };
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.pane.scroll.stopGlide();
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
        this.failed(t("findFailed", { error: reason }));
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

  private columnContent(): (width: number) => ColumnContent {
    const state = () => this.state();
    const reviewKey = () => this.reviewKey();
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
    let columns = 0;
    const items = memo<readonly TranscriptItem[]>(
      () =>
        keep(
          feedItems(state(), this.ctx.locale, reviewKey(), stepsOpen(), {
            framed: framesShown(columns) ? columns - FRAME_INSET : columns,
            bare: columns,
          }),
        ),
      () => [
        state().rows,
        state().members,
        state().agents,
        state().info,
        state().sessions,
        this.ctx.locale,
        reviewKey(),
        stepsOpen(),
        stepsOpen() === undefined ? 0 : columns,
      ],
    );
    return (width) => ({
      items: this.itemsDrawn(((columns = width), items())),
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

  private waitingNames(): string[] {
    const members = namedMembers(this.state());
    return runningReplies(this.state().rows)
      .filter((row) => row.status === "waiting_for_input")
      .flatMap((row) =>
        members
          .filter((member) => member.id === row.agentId)
          .map((member) => member.name),
      );
  }

  private suggestion(): string | undefined {
    const listed = this.ctx.wire.store.getState().targets.conversations
      ?.sections.nextLine as { enabled?: boolean } | undefined;
    if (listed?.enabled === false || this.waitingNames().length > 0)
      return undefined;
    const { nextLine, rows } = this.state();
    return currentNextLine(nextLine, rows);
  }

  private withdrawSuggestion(): void {
    if (this.state().nextLine === undefined) return;
    this.feed.withdrawNextLine();
    const { wire } = this.ctx;
    if (!wire.can("conversations.consumeNextLine")) return;
    wire
      .call("conversations", "consumeNextLine", {
        conversationId: this.feed.conversationId,
      })
      .catch(() => {});
  }

  private hint(width: number, suggestion: string | undefined): string {
    return composerHint({
      info: this.state().info,
      members: namedMembers(this.state()),
      waiting: this.waitingNames(),
      suggestion,
      reviewKey: this.reviewKey(),
      width,
      t: this.ctx.messages(composerMessages),
    });
  }

  private reviewKey(): string | undefined {
    const binding = this.ctx.config.keybindings["review.open"][0];
    return binding === undefined ? undefined : formatKeyBinding(binding);
  }

  private composer(): ComposerEditor {
    const { ctx, feed } = this;
    const id = feed.conversationId;
    const host: ComposerHost = {
      keybindings: () => ctx.config.keybindings,
      locale: () => ctx.locale,
      hint: (width, suggestion) => this.hint(width, suggestion),
      suggestion: () => this.suggestion(),
      completeCommand: (prefix) =>
        ctx.commands.filter((command) => command.name.startsWith(prefix)),
      members: () => namedMembers(this.state()),
      loadSkills: () =>
        ctx.wire.can("conversations.skills")
          ? ctx.wire
              .call<ConversationResults["skills"]>("conversations", "skills", {
                conversationId: id,
              })
              .then((result) => result.skills)
          : undefined,
      refuse: (text) => ctx.notify(text, "warning"),
      loadFiles: () => {
        const projectId = this.state().info?.projectId;
        return projectId === undefined
          ? Promise.reject(new Error("the conversation has not loaded"))
          : projectFiles(ctx.wire, id, projectId);
      },
      replying: () => replyingNames(this.state()).length > 0,
      send: (message) => this.send(message),
      arrived: (clientId) => this.hasArrived(clientId),
      heldOffline: () => this.heldOffline(),
      restoredFiles: (files, attachments) =>
        this.dropMissing(files, attachments),
      command: (line) =>
        runCommandLine(
          line,
          {
            command: (name) => ctx.commands.find((each) => each.name === name),
          },
          aboutTab(ctx, this.tab),
        ),
      stop: () => {
        this.dropHint("replying");
        ctx.reportFailure(stopReplies(ctx, id), this.tab);
      },
      hintWhile: (state, text) => {
        this.hintedWhile = state;
        ctx.keyHint(text, "warning");
      },
      ready: () => this.isReady(),
      panel: () => ctx.selectPinnedTab(),
      recall: () => this.recall(),
      sent: () => ownMessages([...this.state().rows, ...this.state().held]),
      older: () => {
        const { hasOlder, loadingOlder } = this.state();
        if (hasOlder && !loadingOlder)
          ctx.reportFailure(feed.loadOlder(), this.tab);
      },
      dropFile: (file) => this.dropFile(file),
      moreFiles: (count) =>
        ctx.messages(composerMessages)("moreFiles", { count }),
      attachKey: () => {
        const binding = ctx.config.keybindings["attachment.add"][0];
        return binding === undefined ? undefined : formatKeyBinding(binding);
      },
      attach: ctx.wire.can("conversations.attach")
        ? (path) => this.attachFile(path)
        : undefined,
      filesLine: (names) => {
        const t = ctx.messages(composerMessages);
        return `${t("files", { names })}  ·  ${t("dropKey")}`;
      },
    };
    const kept = this.state().ui.composer;
    const editor =
      kept instanceof ComposerEditor
        ? kept
        : new ComposerEditor(ctx.tui, ctx.styles, host);
    editor.host = host;
    if (editor !== kept) {
      feed.setUi({ composer: editor });
      editor.persist(ctx.drafts, id);
    }
    keepForWithdrawal(ctx.wire, id, editor.attachments);
    return editor;
  }

  private dropMissing(
    files: readonly AttachmentView[],
    attachments: Attachments,
  ): void {
    const { ctx } = this;
    ctx.reportFailure(
      dropMissingFiles(
        ctx.wire,
        this.feed.conversationId,
        attachments,
        files,
      ).then((names) => {
        if (names.length === 0) return;
        const t = ctx.messages(composerMessages);
        this.failed(t("draftFilesGone", { names: names.join(", ") }));
      }),
      this.tab,
    );
  }

  private hasArrived(clientId: string): boolean {
    return messageArrived(this.state(), clientId);
  }

  private reconcile(): void {
    const { loaded } = this.state();
    if (this.editor.reconcile((id) => this.hasArrived(id), loaded))
      this.ctx.notify(this.text()("alreadySent"));
  }

  private connected(): boolean {
    return this.ctx.wire.store.getState().status === "open";
  }

  private heldOffline(): boolean {
    if (this.connected()) return false;
    this.ctx.notify(this.text()("notSentOffline"), "warning");
    return true;
  }

  private send(message: Submitted): Promise<Fate> {
    const { ctx } = this;
    const { clientId, resent } = message;
    const mentions = mentionedMembers(message.text, namedMembers(this.state()));
    const newest = this.state().rows.at(-1)?.seq ?? 0;
    this.withdrawSuggestion();
    const fate = sendMessage(ctx, this.feed.conversationId, {
      text: message.text,
      pastes: message.pastes,
      mentions,
      mode: message.mode,
      attachments: message.attachments,
      clientId,
    }).then(
      (result): Fate => {
        if (resent && result.message.seq <= newest)
          ctx.notify(this.text()("alreadySent"));
        return { delivered: true };
      },
      (error: unknown): Fate => {
        ctx.tui.requestRender();
        const unanswered = mayHaveArrived(error);
        if (unanswered && this.hasArrived(clientId)) {
          ctx.notify(this.text()("alreadySent"));
          return { delivered: true };
        }
        const reason = callErrorText(error, ctx.locale);
        return {
          delivered: false,
          unanswered,
          told: (inBox) =>
            this.failed(
              inBox
                ? this.text()("notSent", { error: reason })
                : this.text()(unsentNotice(message.written), {
                    error: reason,
                  }),
            ),
        };
      },
    );
    ctx.reportFailure(fate, this.tab);
    return fate;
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
          this.failed(
            this.text()("takeBackFailed", {
              error: callErrorText(error, this.ctx.locale),
            }),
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
        this.failed(
          this.text()("unattachFailed", {
            name: file.name,
            error: callErrorText(error, this.ctx.locale),
          }),
        );
        this.lifecycle.redraw();
      });
  }

  private attachFile(path: string): void {
    const { ctx } = this;
    ctx.reportFailure(
      uploadFile(path, {
        wire: ctx.wire,
        conversationId: this.feed.conversationId,
        files: this.editor.attachments,
        failed: (name, failure) =>
          this.failed(uploadFailed(ctx, name, failure)),
      }),
      this.tab,
    );
  }

  private loadOlder(): void {
    const { hasOlder, loadingOlder, rows } = this.state();
    if (
      hasOlder &&
      !loadingOlder &&
      rows[0] === this.drawnOldest &&
      this.connected()
    )
      this.ctx.reportFailure(this.feed.loadOlder(), this.tab);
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
      : [this.muted(this.quiet(this.text()("loading")) ?? "", width)];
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

  private activityText(width: number, whole = false): string | undefined {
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
      whole,
    });
  }

  private note(): string | undefined {
    return this.noteLine() ?? this.awayLine();
  }

  private hasStatus(): boolean {
    return (
      this.note() !== undefined ||
      this.ctx.aboveInput.occupied(this.tab) ||
      this.activityText(Number.MAX_SAFE_INTEGER) !== undefined
    );
  }

  private covering(): Covering {
    const width = this.ctx.tui.terminal.columns;
    return {
      menu: this.ctx.wire.can("conversations.send")
        ? this.editor.menuRows(width)
        : 0,
      notice: this.ctx.aboveInput.foldedRows(this.tab, width),
    };
  }

  private statusRow(width: number): string[] {
    let shown: string | undefined;
    const activity = (room: number, whole: boolean) => {
      this.activityWidth = room;
      this.activityWhole = whole;
      shown =
        room < LEAST_ACTIVITY_COLUMNS
          ? undefined
          : this.activityText(room, whole);
      return shown;
    };
    const row = this.ctx.aboveInput.draw(
      this.tab,
      { activity, hint: this.note() },
      width,
      this.ctx.styles,
    );
    const { running, waits } = this.activity();
    this.ticker.drew(
      shown,
      this.visible &&
        !this.lifecycle.disposed &&
        shown !== undefined &&
        running.length + waits.length > 0,
    );
    return row;
  }
}
