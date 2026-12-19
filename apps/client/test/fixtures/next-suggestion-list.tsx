import type { MenuItem } from "@eta/client-contracts/composer-menu";
import { mount, signal, View } from "nsh";
import { LegacySuggestionList } from "../../src/components/eta-editor/suggestion-list";
import { nextEditorSkin } from "../../src/next/ui/editor-skin";

const longTitle =
  "Fix NextSuggestionList crushing task #number to 0px and clipping long titles across narrow composer popovers";

const items: MenuItem[] = [
  {
    kind: "task",
    value: "#1170 ",
    label: longTitle,
    number: 1170,
    status: "in_progress",
  },
  {
    kind: "skill",
    value: "/deploy-check ",
    label: "deploy-check",
    description:
      "Verify production release readiness with a very long summary that must truncate cleanly",
    source: "project",
  },
  {
    kind: "member",
    value: "@Ada ",
    label: "Ada",
    hint: "busy working on a very long background migration task right now",
    memberId: "ada",
  },
];

function Fixture() {
  const mode = signal<"next" | "legacy">("next");
  const menu = () => ({
    key: "hash",
    kind: "hash" as const,
    query: "",
    start: 0,
    items,
  });
  const missed = () => null;
  const selected = () => 0;
  const anchor = () => 0;
  const wide = () => false;
  const describe = (item: MenuItem) => {
    if (item.kind === "task") return `${item.label} · ${item.status}`;
    if (item.kind === "skill") return item.description;
    if (item.kind === "member") return item.hint;
    return "";
  };

  const NextList = nextEditorSkin.SuggestionList;

  return (
    <View style={{ flex: 1, padding: 24, justifyContent: "space-between" }}>
      <View
        testID="switch-legacy"
        role="button"
        onPress={() => mode.set("legacy")}
        style={{ height: 28, width: 80 }}
      />
      <View
        style={{
          position: "relative",
          width: 400,
          height: 40,
        }}
      >
        <If
          when={mode() === "next"}
          else={
            <LegacySuggestionList
              menu={menu}
              missed={missed}
              selected={selected}
              anchor={anchor}
              wide={wide}
              describe={describe}
              onHover={() => {}}
              onPick={() => {}}
              onDismiss={() => {}}
            />
          }
        >
          <NextList
            menu={menu}
            missed={missed}
            selected={selected}
            anchor={anchor}
            wide={wide}
            describe={describe}
            onHover={() => {}}
            onPick={() => {}}
            onDismiss={() => {}}
          />
        </If>
      </View>
    </View>
  );
}

mount(Fixture);
