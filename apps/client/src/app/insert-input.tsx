import type { ConversationResults, MessageView } from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { EditorStyle } from "../shared/editor-skin-types";
import { effect, signal, untracked } from "nsh";
import {
  chatText,
  draft,
  limit,
  openDocDraft,
  serialize,
  submitKeys,
} from "../components/eta-editor";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { problemText } from "../services/problem-text";
import { isTouchIme } from "../shared/pointer";
import { randomUUID } from "../shared/random-uuid";
import { EditorSurfaceSkin } from "./editor-skin";

/** Opens the persisted `EtaEditor` draft document for a steer/insert popover. */
export function openInsertDraft(
  origin: string | undefined,
  conversationId: string,
  messageId: string,
) {
  return openDocDraft(
    `eta.insert.v1.${JSON.stringify([origin, conversationId, messageId])}`,
  );
}

export interface InsertInputOptions {
  message: MessageView;
  recipients: () => string[];
  initialRecipients: string[];
  store: ReturnType<typeof openInsertDraft>;
  onClose: () => void;
  onLate?: () => void;
}

/**
 * Shared steer/insert popover controller used by both Minimalist and Colorful UIs.
 * Wires `chatText.createEditor` (`richText`, `codeBlock`, `pasteBlock`, `submitKeys`,
 * `draft`, `limit`, `serialize`) with idempotent `clientId` retries and `blocks` payload.
 */
export function createInsertInput(options: InsertInputOptions) {
  const host = useHost();
  const sending = signal(false);
  const error = signal("");
  const targets = signal(options.initialRecipients);
  effect(() => {
    const live = options.recipients();
    if (live.length) targets.set(live);
  });

  const drafts = draft({ save: options.store.save });
  const limits = limit();
  const out = serialize();
  /** One id per wording, so a retry of the same words is the same message. */
  let attempt: { text: string; id: string } | undefined;

  const enterSends = !isTouchIme();
  const editor = chatText.createEditor({
    doc: untracked(() => options.store.doc()),
    plugins: [
      submitKeys({
        enter: enterSends ? "send" : "newline",
        onSubmit: () => void send(),
      }),
      drafts,
      limits,
      out,
    ],
  });
  editor.onChange(() => error.set(""));

  async function send() {
    if (
      out.state().blank ||
      limits.tooLong() ||
      sending() ||
      host.state().status !== "open"
    ) {
      return;
    }
    drafts.flush();
    const sent = out.read();
    if (attempt?.text !== sent.text) {
      attempt = { text: sent.text, id: randomUUID() };
    }
    sending.set(true);
    error.set("");
    try {
      const result = await host.call<ConversationResults["send"]>(
        "conversations",
        "send",
        {
          conversationId: options.message.conversationId,
          text: sent.text,
          blocks: sent.blocks.length ? sent.blocks : undefined,
          into: options.message.id,
          mentions: targets(),
          mode: "steer",
          clientId: attempt.id,
        },
      );
      editor.clear();
      drafts.flush();
      attempt = undefined;
      if (result.message.data.into !== options.message.id) options.onLate?.();
      options.onClose();
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      sending.set(false);
    }
  }

  const names = () =>
    targets()
      .map((id) => host.agent(id)?.name ?? id)
      .join(", ");

  const canSend = () =>
    !out.state().blank && !limits.tooLong() && host.state().status === "open";

  return {
    editor,
    enterSends,
    sending,
    error,
    targets,
    names,
    tooLong: limits.tooLong,
    canSend,
    send,
  };
}

export type InsertInputController = ReturnType<typeof createInsertInput>;

/** Shared rich editor surface wrapping `chatText.Editor` for steer/insert popovers. */
export function InsertInputField(props: {
  controller: InsertInputController;
  surface?: EditorStyle;
  testID?: string;
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
  variant?: "body" | "small";
  minHeight?: number;
  maxHeight?: number;
  clip?: boolean;
  padding?: { top: number; bottom: number; left: number; right: number };
  style?: ViewStyle;
}) {
  return (
    <EditorSurfaceSkin surface={props.surface}>
      <chatText.Editor
        editor={props.controller.editor}
        testID={props.testID}
        label={props.label ?? uiText("insertMessage")}
        placeholder={props.placeholder ?? uiText("addToThisTurn")}
        autoFocus={props.autoFocus}
        variant={props.variant}
        minHeight={props.minHeight}
        maxHeight={props.maxHeight}
        clip={props.clip}
        padding={props.padding}
        style={props.style}
      />
    </EditorSurfaceSkin>
  );
}
