import { List, mount, Scroll, signal, Text, View } from "nsh";
import { onWindows } from "../../src/app/platform";
import { SmoothScroll } from "../../src/components/smooth-scroll";
import { NextScroll } from "../../src/next/ui/scroll";

type Mode = "smooth-scroll" | "next-scroll" | "list";

const listItems = Array.from({ length: 24 }, (_, i) => `row-${i}`);

function NestedContent(props: {
  onInnerX: (x: number) => void;
  onInnerY: (y: number) => void;
}) {
  return (
    <View testID="direct-content-child" style={{ gap: 8 }}>
      <View testID="outer-plain-area" style={{ height: 60 }}>
        <Text>outer-plain</Text>
      </View>
      <Scroll
        horizontal
        testID="inner-h-scroll"
        style={{ height: 70, width: 320 }}
        onScroll={(e) => props.onInnerX(Math.round(e.offset.x))}
      >
        <View style={{ width: 1200, height: 60 }}>
          <Text>wide-table-content</Text>
        </View>
      </Scroll>
      <Scroll
        testID="inner-v-scroll"
        style={{ height: 90, width: 320 }}
        onScroll={(e) => props.onInnerY(Math.round(e.offset.y))}
      >
        <View style={{ height: 600 }}>
          <Text>inner-vertical-content</Text>
        </View>
      </Scroll>
      <View style={{ height: 1200 }}>
        <Text>outer-tail</Text>
      </View>
    </View>
  );
}

function Fixture() {
  const mode = signal<Mode>("smooth-scroll");
  const outerY = signal(0);
  const innerX = signal(0);
  const innerY = signal(0);
  const wheelCount = signal(0);

  function select(next: Mode) {
    outerY.set(0);
    innerX.set(0);
    innerY.set(0);
    wheelCount.set(0);
    mode.set(next);
  }

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", height: 36, gap: 8 }}>
        <View role="button" onPress={() => select("smooth-scroll")}>
          <Text>mode:smooth-scroll</Text>
        </View>
        <View role="button" onPress={() => select("next-scroll")}>
          <Text>mode:next-scroll</Text>
        </View>
        <View role="button" onPress={() => select("list")}>
          <Text>mode:list</Text>
        </View>
      </View>
      <Text testID="metrics">
        {`outerY:${outerY()} innerX:${innerX()} innerY:${innerY()} wheel:${wheelCount()}`}
      </Text>
      <If when={mode() === "smooth-scroll"}>
        <SmoothScroll
          testID="outer-container"
          style={{ height: 320, width: 360 }}
          contentStyle={{ paddingTop: 12, paddingLeft: 10 }}
          onScroll={(e) => outerY.set(Math.round(e.offset.y))}
          onWheel={() => wheelCount.set(wheelCount() + 1)}
        >
          <NestedContent
            onInnerX={(x) => innerX.set(x)}
            onInnerY={(y) => innerY.set(y)}
          />
        </SmoothScroll>
      </If>
      <If when={mode() === "next-scroll"}>
        <NextScroll
          testID="outer-container"
          style={{ height: 320, width: 360 }}
          contentStyle={{ paddingTop: 12, paddingLeft: 10 }}
          onScroll={(e) => outerY.set(Math.round(e.offset.y))}
          onWheel={() => wheelCount.set(wheelCount() + 1)}
        >
          <NestedContent
            onInnerX={(x) => innerX.set(x)}
            onInnerY={(y) => innerY.set(y)}
          />
        </NextScroll>
      </If>
      <If when={mode() === "list"}>
        <List
          testID="outer-container"
          style={{ height: 320, width: 360 }}
          each={listItems}
          keyExtractor={(item) => item}
          estimatedItemSize={120}
          smoothWheel={onWindows}
          onScroll={(e) => outerY.set(Math.round(e.offset.y))}
        >
          {(item) => (
            <If
              when={item() === "row-0"}
              else={
                <View style={{ height: 120 }}>
                  <Text>{item()}</Text>
                </View>
              }
            >
              <View style={{ height: 240, gap: 8 }}>
                <View testID="outer-plain-area" style={{ height: 50 }}>
                  <Text>list-plain</Text>
                </View>
                <Scroll
                  horizontal
                  testID="inner-h-scroll"
                  style={{ height: 70, width: 320 }}
                  onScroll={(e) => innerX.set(Math.round(e.offset.x))}
                >
                  <View style={{ width: 1200, height: 60 }}>
                    <Text>list-wide-table</Text>
                  </View>
                </Scroll>
                <Scroll
                  testID="inner-v-scroll"
                  style={{ height: 90, width: 320 }}
                  onScroll={(e) => innerY.set(Math.round(e.offset.y))}
                >
                  <View style={{ height: 600 }}>
                    <Text>list-inner-vertical</Text>
                  </View>
                </Scroll>
              </View>
            </If>
          )}
        </List>
      </If>
    </View>
  );
}

mount(Fixture);
