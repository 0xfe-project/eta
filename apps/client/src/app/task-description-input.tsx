import type { MenuMember } from "@eta/client-contracts/composer-menu";
import type { ViewStyle } from "nsh";
import type { EtaEditorHandle } from "../components/eta-editor/editor";
import { docText } from "@eta/client-contracts/composer-doc";
import { sameDoc } from "@eta/client-contracts/composer-markdown";
import { mentionLabel } from "@eta/client-contracts/composer-target";
import { signal, untracked, View } from "nsh";
import {
  descriptionText,
  limit,
  mention,
  submitKeys,
} from "../components/eta-editor";
import { uiText } from "../i18n";
import { NextText } from "../next/ui";
import { useHost } from "../services/host";
import { colors, nextElevation, row } from "../shared/theme";
import { radius, space } from "../shared/tokens";
import { EditorSurfaceSkin } from "./editor-skin";

/** The longest description the forms take. */
const DESCRIPTION_MAX = 20_000;

/** A count with its thousands apart: 20 000. */
const grouped = (count: number) =>
  String(count).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** The description being written: its editor and what the form reads from it. */
export interface NextDescription {
  editor: EtaEditorHandle;
  /** The description as Markdown, to keep: the text it started with when nothing was changed. */
  read: () => string;
  /** Characters written. */
  count: () => number;
  /** Over `DESCRIPTION_MAX`: the form does not take it. */
  tooLong: () => boolean;
}

/**
 * The agents `@` offers in a description, by the names it writes: `members` first (a task's own),
 * then the others.
 */
function useAgents(first?: () => readonly string[]) {
  const host = useHost();
  return (): MenuMember[] => {
    const own = new Set(first?.() ?? []);
    const agents = host.agents();
    const ordered = [
      ...agents.filter((agent) => own.has(agent.id)),
      ...agents.filter((agent) => !own.has(agent.id)),
    ].map((agent) => ({ id: agent.id, name: agent.name, busy: false }));
    return ordered.map((member) => ({
      ...member,
      name: mentionLabel(member, ordered),
    }));
  };
}

/**
 * A task's description in the WYSIWYG editor: Markdown as you type, ⌘B / ⌘I / ⌘E, `@` an agent.
 * ⏎ is a new line; ⌘⏎ is `onSubmit` (the form's own button). The text is read as Markdown and kept
 * as Markdown; a mention is kept as its `@name`, as the agent reads it. A description opened and
 * not changed is kept as it was written, byte for byte.
 */
export function createNextDescription(options: {
  /** The description as kept (Markdown). */
  text: string;
  /** The task's own agents, offered first. */
  agents?: () => readonly string[];
  onSubmit?: () => void;
}): NextDescription {
  const limits = limit(DESCRIPTION_MAX);
  const count = signal(0);
  const members = useAgents(options.agents);
  const editor = descriptionText.createEditor({
    text: { text: options.text },
    plugins: [
      submitKeys({ enter: "newline", onSubmit: () => options.onSubmit?.() }),
      mention({ members, describe: () => uiText("mentionInDescription") }),
      limits,
      {
        name: "count",
        editor: {
          setup(handle) {
            const measure = () => count.set(docText(handle.doc()).length);
            measure();
            return handle.onChange(measure);
          },
        },
      },
    ],
  });
  const first = untracked(() => editor.doc());
  return {
    editor,
    count,
    tooLong: limits.tooLong,
    read() {
      const doc = editor.doc();
      if (sameDoc(doc, first)) return options.text;
      return descriptionText.write(doc).text.trim();
    },
  };
}

/** The line under the box: the Markdown it takes, then the count. */
const footHeight = 28;

/**
 * The description box of the Next task forms (create, and a detail editor): a fixed height that
 * scrolls inside, a line under it with the Markdown it takes and the count. No toolbar.
 */
export function NextDescriptionBox(props: {
  testID?: string;
  description: NextDescription;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
  minHeight?: number;
  maxHeight?: number;
  style?: ViewStyle;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const editor = props.description.editor;
  const minHeight = props.minHeight ?? 120;
  return (
    <View
      testID={props.testID}
      style={{
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: editor.focused() ? c().strong : c().border,
        backgroundColor: el().input,
        flexShrink: 0,
        overflow: "hidden",
        ...props.style,
      }}
    >
      <EditorSurfaceSkin surface="next">
        <descriptionText.Editor
          editor={editor}
          label={props.label}
          placeholder={props.placeholder}
          autoFocus={props.autoFocus}
          variant="small"
          clip
          minHeight={minHeight}
          maxHeight={props.maxHeight ?? minHeight}
          padding={{
            top: space[8],
            bottom: space[8],
            left: space[12],
            right: space[12],
          }}
          style={{ flexShrink: 0 }}
        />
      </EditorSurfaceSkin>
      <View
        style={{
          ...row,
          height: footHeight,
          flexShrink: 0,
          gap: space[8],
          paddingHorizontal: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <NextText variant="caption" tone="faint" lines={1} style={{ flex: 1 }}>
          {uiText("descriptionMarkdownHint")}
        </NextText>
        <NextText
          variant="caption"
          tone={props.description.tooLong() ? "warningInk" : "faint"}
          style={{ flexShrink: 0, cursor: "default" }}
        >
          {`${grouped(props.description.count())} / ${grouped(DESCRIPTION_MAX)}`}
        </NextText>
      </View>
    </View>
  );
}
