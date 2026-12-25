import type { ViewRef } from "nsh";
import { mount, signal, Text, View } from "nsh";
import { SmoothScroll } from "../../src/components/smooth-scroll";
import { NextScroll } from "../../src/next/ui/scroll";

// SmoothScroll and NextScroll follow the props they are given as signals
// change, as Scroll does: a menu's `maxHeight: room()` (undefined until the
// menu is placed), the workspace board's `tablet() ? 8 : 7`, a process step's
// `height`. The buttons change them; "box: ..." and "next-box: ..." report
// where each scroll view was laid out.
function Fixture() {
  const room = signal<number | undefined>(undefined);
  const tablet = signal(false);
  const height = signal<number | undefined>(undefined);
  const box = signal("");
  const nextBox = signal("");
  let smoothNode: ViewRef | undefined;
  let nextNode: ViewRef | undefined;
  const look = async () => {
    const smoothAt = await smoothNode?.measure();
    if (smoothAt)
      box.set(
        `box: top ${Math.round(smoothAt.pagePosition.y)} height ${Math.round(smoothAt.bounds.size.height)}`,
      );
    const nextAt = await nextNode?.measure();
    if (nextAt)
      nextBox.set(
        `next-box: top ${Math.round(nextAt.pagePosition.y)} height ${Math.round(nextAt.bounds.size.height)}`,
      );
  };
  const later = () => setTimeout(() => void look(), 50);
  later();
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", height: 40 }}>
        <View role="button" onPress={() => (room.set(200), later())}>
          <Text>room 200</Text>
        </View>
        <View role="button" onPress={() => (room.set(120), later())}>
          <Text>room 120</Text>
        </View>
        <View role="button" onPress={() => (tablet.set(true), later())}>
          <Text>tablet</Text>
        </View>
        <View role="button" onPress={() => (height.set(90), later())}>
          <Text>height 90</Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", height: 600 }}>
        <View style={{ flex: 1, alignItems: "stretch" }}>
          <SmoothScroll
            ref={(view) => {
              smoothNode = view;
            }}
            style={{
              maxHeight: room(),
              height: height(),
              marginTop: tablet() ? 8 : 7,
              flexShrink: 0,
            }}
          >
            <View style={{ height: 1000 }} />
          </SmoothScroll>
        </View>
        <View style={{ flex: 1, alignItems: "stretch" }}>
          <NextScroll
            ref={(view) => {
              nextNode = view;
            }}
            style={{
              maxHeight: room(),
              height: height(),
              marginTop: tablet() ? 8 : 7,
              flexShrink: 0,
            }}
          >
            <View style={{ height: 1000 }} />
          </NextScroll>
        </View>
      </View>
      <Text>{box()}</Text>
      <Text>{nextBox()}</Text>
    </View>
  );
}
mount(Fixture);
