import type {
  MenuItem,
  MenuMember,
  MenuSkill,
  MenuState,
  MenuTask,
} from "@eta/client-contracts/composer-menu";
import type { RichNodeViewProps } from "nsh/base";
import type {
  EditorMentionChipProps,
  EditorSuggestionListProps,
} from "../../../shared/editor-skin-types";
import type { EtaEditorHandle } from "../editor";
import type { TextPlugin } from "../plugin";
import { DOC_NODES } from "@eta/client-contracts/composer-doc";
import { buildMenu } from "@eta/client-contracts/composer-menu";
import { effect, signal, untracked } from "nsh";
import {
  defineExtension,
  exitSuggestion,
  insertMention,
  replaceSuggestion,
  setSuggestionOpen,
  suggestion,
} from "nsh/base";
import { uiText } from "../../../i18n";
import { EtaNodeView } from "../node-view";
import { EtaEditorSkinContext } from "../skin";
import { standIn } from "../view-source";

const SUGGESTION_MAX_ANCHOR_OFFSET = 300;
const SUGGESTION_CARET_MARGIN = 12;

/** What may come right before `@` or `#`: a space, or a CJK or Latin punctuation mark. */
const PREFIXES = [
  " ",
  "\n",
  "\t",
  "，",
  "。",
  "！",
  "？",
  "、",
  "；",
  "：",
  ",",
  ".",
  "!",
  "?",
  ";",
  ":",
];
/** Excludes `:` and `.` so URLs (`https://...`) and relative paths (`./foo`, `../bar`) do not trigger `/`. */
const SLASH_PREFIXES = PREFIXES.filter(
  (prefix) => prefix !== ":" && prefix !== ".",
);
const KEYS = ["ArrowUp", "ArrowDown", "Enter", "Tab"];
type SuggestionKey = "mention" | "task" | "slash";

function MentionView(props: RichNodeViewProps) {
  const skin = EtaEditorSkinContext();
  return (
    <skin.MentionChip
      label={String(props.node.attrs.label)}
      selected={props.selected}
      accessibilityLabel={uiText("mention", {
        name: String(props.node.attrs.label),
      })}
    />
  );
}

function ShownMentionChip(props: EditorMentionChipProps) {
  const skin = EtaEditorSkinContext();
  return <skin.MentionChip {...props} />;
}

function EditorSuggestionList(props: EditorSuggestionListProps) {
  const skin = EtaEditorSkinContext();
  return <skin.SuggestionList {...props} />;
}

/** Mentions where the text is shown: `@Opus` in blue; with `onOpen`, a press opens the member. */
function mentionView(onOpen?: (id: string) => void): TextPlugin["view"] {
  return {
    extensions: [standIn(DOC_NODES.mention)],
    renderCustom: {
      [DOC_NODES.mention]: (node, view) => {
        const label = node.attributes?.label ?? "";
        const id = node.attributes?.id ?? "";
        return (
          <ShownMentionChip
            label={label}
            variant={view.variant}
            accessibilityLabel={uiText(onOpen ? "openMember" : "mention", {
              name: label,
            })}
            onPress={onOpen && id ? () => onOpen(id) : undefined}
          />
        );
      },
    },
  };
}

/** The mentions of a text that is only shown (a sent message): `onOpen` opens the member. */
export function shownMentions(onOpen?: (id: string) => void): TextPlugin {
  return { name: "mention", view: mentionView(onOpen) };
}

/**
 * `@` opens the list of members (and skills and the project's files), `#` the board's tasks, and
 * `/` session skills (when `options.skills` is supplied); picking one puts a mention block in
 * (`@Opus`, sent as the text `@Opus` plus its id in `mentions`), a `/skill-name ` trigger, a
 * file's path, or a task's number in as text. The list follows the caret (`coordsAtPos`); ↑ ↓ move
 * in it, ⏎ or Tab pick, Escape closes it. A list with nothing in it lets ⏎ through, so it sends.
 */
export function mention(options: {
  /** The members `@` offers; none: `@` offers files and skills only. */
  members?: () => MenuMember[];
  skills?: () => readonly MenuSkill[];
  /** Asked for the session's active skills when `@` or `/` opens. */
  onSkills?: () => void;
  files?: () => readonly string[];
  /** Asked for the project's files when `@` opens. */
  onFiles?: () => void;
  tasks?: () => readonly MenuTask[];
  groupId?: string;
  describe?: (item: MenuItem) => string;
  /** Laid out to the full width of the box (tablet) rather than under the caret. */
  wide?: () => boolean;
  /** Where the text is shown: a press on a mention opens its member, by id. */
  onOpen?: (id: string) => void;
}): TextPlugin {
  const menu = signal<
    (MenuState & { key: SuggestionKey; from: number; to: number }) | null
  >(null);
  const index = signal(0);
  const anchor = signal(0);
  /** An `@` or `#` being typed that nothing matches: the list says so, and ⏎ still sends. */
  const missed = signal<{ key: SuggestionKey; query: string } | null>(null);
  let editor: EtaEditorHandle | undefined;
  let activeKey: SuggestionKey | null = null;
  let skillsOpenKey: "mention" | "slash" | null = null;
  /** `@` is open: project files were asked for this opening, not each keystroke. */
  let filesOpen = false;
  const lastKeys: Record<SuggestionKey, number> = {
    mention: 0,
    task: 0,
    slash: 0,
  };
  const choices = () => menu()?.items ?? [];
  const selected = () => Math.min(index(), Math.max(0, choices().length - 1));
  function pick(item: MenuItem) {
    const current = menu();
    if (!editor || !current) return;
    const range = { from: current.from, to: current.to };
    if (item.kind === "member")
      editor.session.run(
        insertMention(range, item.memberId, item.label, DOC_NODES.mention),
      );
    else editor.session.run(replaceSuggestion(item.value, current.key));
    menu.set(null);
    editor.focus();
  }
  function read() {
    if (!editor) return;
    const keys: SuggestionKey[] = [
      "mention",
      ...(options.tasks ? (["task"] as const) : []),
      ...(options.skills ? (["slash"] as const) : []),
    ];
    const activeEntries: Array<{
      key: SuggestionKey;
      state: NonNullable<ReturnType<EtaEditorHandle["session"]["suggestion"]>>;
    }> = [];
    for (const key of keys) {
      const state = editor.session.suggestion(key);
      if (state?.active) activeEntries.push({ key, state });
    }
    let active = activeEntries[0];
    for (const entry of activeEntries.slice(1)) {
      if (!active || entry.state.range.from > active.state.range.from) {
        active = entry;
      }
    }
    for (const entry of activeEntries) {
      if (active && entry.key !== active.key && entry.state.open) {
        editor.session.run(setSuggestionOpen(false, entry.key));
      }
    }
    if (active) {
      const { key, state } = active;
      activeKey = key;
      // Once per opening, same as skills. Closing (below) clears it so the next `@` asks again.
      if (key === "mention") {
        if (!filesOpen) {
          filesOpen = true;
          options.onFiles?.();
        }
      } else {
        filesOpen = false;
      }
      if (key === "mention" || key === "slash") {
        if (skillsOpenKey !== key) {
          skillsOpenKey = key;
          options.onSkills?.();
        }
      } else {
        skillsOpenKey = null;
      }
      const triggerChar = key === "mention" ? "@" : key === "task" ? "#" : "/";
      const built = buildMenu({
        text: `${triggerChar}${state.query ?? ""}`,
        members: key === "mention" ? (options.members?.() ?? []) : [],
        skills:
          key === "mention" || key === "slash"
            ? (options.skills?.() ?? [])
            : [],
        files: key === "mention" ? (options.files?.() ?? []) : [],
        tasks: key === "task" ? (options.tasks?.() ?? []) : [],
        groupId: options.groupId,
        dismissed: false,
      });
      // The list says whether it has rows, so an empty one lets ⏎ send.
      if (state.open !== !!built)
        editor.session.run(setSuggestionOpen(!!built, key));
      const previous = menu();
      if (!built) {
        menu.set(null);
        if (key === "slash") {
          missed.set(null);
          return;
        }
        missed.set({ key, query: state.query ?? "" });
        const at = editor.session.coordsAtPos(state.range.from) as {
          x: number;
        } | null;
        anchor.set(at?.x ?? 0);
        return;
      }
      missed.set(null);
      if (previous?.query !== built.query || previous.key !== key) index.set(0);
      menu.set({ ...built, key, from: state.range.from, to: state.range.to });
      const coords = editor.session.coordsAtPos(state.range.from) as {
        x: number;
      } | null;
      anchor.set(coords?.x ?? 0);
      if (state.keyCount !== lastKeys[key]) {
        lastKeys[key] = state.keyCount;
        if (editor.session.composing || editor.composing()) return;
        const count = built.items.length;
        if (state.lastKey === "ArrowUp")
          index.set((selected() - 1 + count) % count);
        else if (state.lastKey === "ArrowDown")
          index.set((selected() + 1) % count);
        else if (state.lastKey === "Enter" || state.lastKey === "Tab") {
          const item = built.items[selected()];
          if (item) pick(item);
        }
      }
      return;
    }
    activeKey = null;
    skillsOpenKey = null;
    filesOpen = false;
    menu.set(null);
    missed.set(null);
  }
  return {
    name: "mention",
    view: mentionView(options.onOpen),
    editor: {
      extensions: [
        defineExtension({
          name: DOC_NODES.mention,
          node: {
            group: "inline",
            inline: true,
            atom: true,
            selectable: false,
            attrs: { id: { default: "" }, label: { default: "" } },
            renderText: "@{label}",
            parseDOM: [
              {
                tag: "span[data-eta=mention]",
                getAttrs: { id: "data-id", label: "data-label" },
              },
            ],
            toDOM: [
              "span",
              {
                "data-eta": "mention",
                "data-id": { attr: "id" },
                "data-label": { attr: "label" },
              },
            ],
          },
          addNodeView: () => EtaNodeView,
        }),
        defineExtension({
          name: "mentionSuggestion",
          // Before the send key, so ⏎ picks while the list is open.
          priority: 1100,
          addProseMirrorPlugins: () => [
            suggestion({
              key: "mention",
              char: "@",
              allowedPrefixes: PREFIXES,
              captureKeys: KEYS,
            }),
            ...(options.tasks
              ? [
                  suggestion({
                    key: "task",
                    char: "#",
                    allowedPrefixes: PREFIXES,
                    captureKeys: KEYS,
                  }),
                ]
              : []),
            ...(options.skills
              ? [
                  suggestion({
                    key: "slash",
                    char: "/",
                    allowedPrefixes: SLASH_PREFIXES,
                    captureKeys: KEYS,
                  }),
                ]
              : []),
          ],
        }),
      ],
      nodeViews: { [DOC_NODES.mention]: MentionView },
      setup(handle) {
        editor = handle;
        const stop = handle.session.on("transaction", read);
        // Rows that arrive later (the project's files, session skills) refresh an active trigger.
        effect(() => {
          options.files?.();
          options.skills?.();
          options.members?.();
          untracked(() => {
            if (activeKey !== null || menu()) read();
          });
        });
        return stop;
      },
      overlay: () => (
        <EditorSuggestionList
          menu={menu}
          missed={missed}
          selected={selected}
          anchor={() =>
            // Under the `@`, kept inside the box.
            Math.max(
              -1,
              Math.min(
                anchor() - SUGGESTION_CARET_MARGIN,
                (editor?.width() ?? 0) - SUGGESTION_MAX_ANCHOR_OFFSET,
              ),
            )
          }
          wide={options.wide}
          describe={options.describe}
          onHover={(i) => index.set(i)}
          onPick={pick}
          onDismiss={() => {
            const current = menu()?.key ?? missed()?.key;
            if (current && editor) editor.session.run(exitSuggestion(current));
            missed.set(null);
          }}
        />
      ),
    },
  };
}
