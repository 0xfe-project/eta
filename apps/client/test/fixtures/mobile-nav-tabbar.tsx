import type { Page } from "../../src/shared/routes";
import { mount, signal, Text, View } from "nsh";
import {
  NextPhoneTabBar,
  useNativePhoneTabBar,
} from "../../src/next/navigation/phone-tab-bar";
import { grow } from "../../src/shared/theme";

function MobileNavTabBarFixture() {
  const page = signal<Page>("chat");
  const pendingCount = signal(3);
  const hidden = signal(false);

  return (
    <View style={grow}>
      <Text testID="tab-mode">{`nativeTabBar:${useNativePhoneTabBar()}`}</Text>
      <Text testID="active-page">{`page:${page()}`}</Text>
      <View
        testID="set-pending-high"
        role="button"
        onPress={() => pendingCount.set(120)}
      >
        <Text>Pending 120</Text>
      </View>
      <View
        testID="set-pending-zero"
        role="button"
        onPress={() => pendingCount.set(0)}
      >
        <Text>Pending 0</Text>
      </View>
      <View
        testID="toggle-hidden"
        role="button"
        onPress={() => hidden.update((v) => !v)}
      >
        <Text>Toggle Hidden</Text>
      </View>
      <View style={grow} />
      <NextPhoneTabBar
        page={page()}
        pendingCount={pendingCount()}
        hidden={hidden()}
        onSelect={(tab) => page.set(tab)}
      />
    </View>
  );
}

mount(MobileNavTabBarFixture);
