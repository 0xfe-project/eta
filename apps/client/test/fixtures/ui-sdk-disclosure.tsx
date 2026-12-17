import { mount, signal, Text, View } from "nsh";
import { createDisclosureController } from "nsh-ui-sdk/primitives";
import { Disclosure } from "../../src/components";
import { NextDisclosure } from "../../src/next/ui";

function App() {
  const controlledOpen = signal(false);
  const legacyControlledOpen = signal(true);
  const nextController = createDisclosureController();
  const legacyController = createDisclosureController();

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <NextDisclosure
        testID="next-uncontrolled"
        label="Next uncontrolled"
        meta="2"
      >
        <Text>Next uncontrolled body</Text>
      </NextDisclosure>

      <NextDisclosure
        testID="next-controlled"
        label="Next controlled"
        open={controlledOpen()}
        onOpenChange={(next) => controlledOpen.set(next)}
        controller={nextController}
      >
        <Text>Next controlled body</Text>
      </NextDisclosure>

      <NextDisclosure testID="next-disabled" label="Next disabled" disabled>
        <Text>Next disabled body</Text>
      </NextDisclosure>

      <Disclosure
        testID="legacy-uncontrolled"
        label="Legacy uncontrolled"
        meta="v1"
      >
        <Text>Legacy uncontrolled body</Text>
      </Disclosure>

      <Disclosure
        testID="legacy-controlled"
        label="Legacy controlled"
        open={legacyControlledOpen()}
        onOpenChange={(next) => legacyControlledOpen.set(next)}
        controller={legacyController}
      >
        <Text>Legacy controlled body</Text>
      </Disclosure>

      <Disclosure testID="legacy-disabled" label="Legacy disabled" disabled>
        <Text>Legacy disabled body</Text>
      </Disclosure>

      <View
        testID="toggle-next-controlled"
        role="button"
        onPress={() => controlledOpen.set(!controlledOpen())}
      >
        <Text>Toggle Next controlled</Text>
      </View>

      <View
        testID="toggle-legacy-controlled"
        role="button"
        onPress={() => legacyControlledOpen.set(!legacyControlledOpen())}
      >
        <Text>Toggle Legacy controlled</Text>
      </View>
    </View>
  );
}

mount(App);
