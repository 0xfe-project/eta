import type { SheetDetent } from "../../src/next/ui/bottom-sheet";
import { mount, Scroll, signal, View } from "nsh";
import { Input } from "nsh/base";
import { NextBottomSheet } from "../../src/next/ui/bottom-sheet";
import { NextText } from "../../src/next/ui/text";

function detentName(detent: SheetDetent): string {
  if (typeof detent === "string") return detent;
  if ("fraction" in detent) return `fraction:${detent.fraction}`;
  return `height:${detent.height}`;
}

function Fixture() {
  const shown = signal(false);
  const multiShown = signal(false);
  const refuse = signal(false);
  const closed = signal(0);
  const actions = signal(0);
  const activeDetent = signal<SheetDetent>("medium");
  const detentChanges = signal(0);
  const query = signal("");

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <NextText>{`Closed:${closed()} Refuse:${refuse() ? 1 : 0} Actions:${actions()} Detent:${detentName(activeDetent())} DetentChanges:${detentChanges()}`}</NextText>
      <View
        role="button"
        accessibilityLabel="Open sheet"
        onPress={() => shown.set(true)}
        style={{ height: 44 }}
      >
        <NextText>Open sheet</NextText>
      </View>
      <View
        role="button"
        accessibilityLabel="Open detent sheet"
        onPress={() => {
          activeDetent.set("medium");
          multiShown.set(true);
        }}
        style={{ height: 44 }}
      >
        <NextText>Open detent sheet</NextText>
      </View>
      <View
        role="button"
        accessibilityLabel="Toggle refuse"
        onPress={() => refuse.set(!refuse())}
        style={{ height: 44 }}
      >
        <NextText>Toggle refuse</NextText>
      </View>
      <If when={shown()}>
        <NextBottomSheet
          onClose={() => {
            closed.update((n) => n + 1);
            shown.set(false);
          }}
          onBeforeClose={() => !refuse()}
        >
          {(close) => (
            <View style={{ padding: 16, gap: 8 }}>
              <View
                role="button"
                accessibilityLabel="Allow close"
                onPress={() => refuse.set(false)}
                style={{ height: 44 }}
              >
                <NextText>Allow close</NextText>
              </View>
              <View
                role="button"
                accessibilityLabel="Cancel"
                onPress={close}
                style={{ height: 44 }}
              >
                <NextText>Cancel</NextText>
              </View>
              <View
                role="button"
                accessibilityLabel="Done"
                onPress={close}
                style={{ height: 44 }}
              >
                <NextText>Done</NextText>
              </View>
              <View
                role="button"
                accessibilityLabel="Act"
                onPress={() => actions.update((n) => n + 1)}
                style={{ height: 44 }}
              >
                <NextText>Act</NextText>
              </View>
              <View
                role="button"
                accessibilityLabel="Cancel and unmount"
                onPress={() => {
                  close();
                  shown.set(false);
                }}
                style={{ height: 44 }}
              >
                <NextText>Cancel and unmount</NextText>
              </View>
            </View>
          )}
        </NextBottomSheet>
      </If>
      <If when={multiShown()}>
        <NextBottomSheet
          testID="next-detent-sheet"
          detents={["medium", "large"]}
          defaultDetent="medium"
          onDetentChange={(next) => {
            activeDetent.set(next);
            detentChanges.update((n) => n + 1);
          }}
          onClose={() => {
            closed.update((n) => n + 1);
            multiShown.set(false);
          }}
          footer={(close) => (
            <View
              testID="next-detent-footer"
              style={{ padding: 12, flexDirection: "row", gap: 8 }}
            >
              <View
                testID="next-detent-footer-cta"
                role="button"
                accessibilityLabel="Apply"
                onPress={() => {
                  actions.update((n) => n + 1);
                  close();
                }}
                style={{ height: 44, flex: 1, justifyContent: "center" }}
              >
                <NextText>Apply</NextText>
              </View>
            </View>
          )}
        >
          {() => (
            <View style={{ flex: 1, minHeight: 0, padding: 12, gap: 8 }}>
              <Input
                testID="next-detent-input"
                value={query()}
                onChange={(e) => query.set(e.value)}
                placeholder="Filter items"
                style={{ height: 36 }}
              />
              <Scroll testID="next-detent-scroll" style={{ flex: 1 }}>
                <View style={{ gap: 8 }}>
                  <Each
                    of={Array.from({ length: 24 }, (_, idx) => idx + 1)}
                    key={(n) => String(n)}
                  >
                    {(n) => (
                      <View style={{ height: 44, justifyContent: "center" }}>
                        <NextText>{`Item ${n()}`}</NextText>
                      </View>
                    )}
                  </Each>
                </View>
              </Scroll>
            </View>
          )}
        </NextBottomSheet>
      </If>
    </View>
  );
}

mount(Fixture);
