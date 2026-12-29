import { mount, signal, Text, UrlScheme, View } from "nsh";
import {
  TilePlaceControl,
  type TilePlace,
} from "../../src/next/pages/chat/tile-place-controls";
import { moveTile } from "../../src/shared/tiling-columns";

// The column menu's bridge on its own, over as many columns as the address says (`?columns=12`,
// 12 by default), this column the one `&at=` names (the first by default): a strip longer than
// the menu, where the deck scrolls. What the menu gives the control is recorded below it: the
// order (this column marked `*`) and the control's calls (`move:<n>`, `start`, `at:<n>`, `end`).

const address = (UrlScheme.url() ?? "").split("?")[1] ?? "";
const params = new URLSearchParams(address);
const count = Math.max(2, Number(params.get("columns") ?? 12));
const ids = Array.from({ length: count }, (_, at) => `c${at + 1}`);
const me =
  ids[Math.max(0, Math.min(count - 1, Number(params.get("at") ?? 0)))]!;

const order = signal(ids);
const calls = signal<string[]>([]);
const note = (call: string) => calls.set([...calls(), call]);
let drawn = order().indexOf(me);
const place: TilePlace = {
  columns: () => ({ ids: order(), index: order().indexOf(me) }),
  move: (index) => {
    note(`move:${index}`);
    order.set(moveTile(order(), order().indexOf(me), index));
  },
  drag: {
    start: () => note("start"),
    at: (index) => {
      drawn = index;
      note(`at:${index}`);
    },
    end: (cancelled) => {
      note(cancelled ? "cancel" : "end");
      if (!cancelled) order.set(moveTile(order(), order().indexOf(me), drawn));
    },
  },
};

function Fixture() {
  return (
    <View style={{ padding: 4, width: 176 }}>
      <TilePlaceControl place={place} />
      <Text testID="order">
        {"order: " +
          order()
            .map((id) => (id === me ? `*${id}` : id))
            .join(" ")}
      </Text>
      <Text testID="calls">{"calls: " + calls().join(",")}</Text>
    </View>
  );
}

mount(Fixture);
