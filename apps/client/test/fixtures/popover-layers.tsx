import type { JSX } from "nsh";
import { mount, signal, Storage, Text, View } from "nsh";
import { Modal as NextModal, NextPopover, NextText } from "../../src/next/ui";
import { palette, Palette } from "../../src/shared/theme";
import { layerStack } from "../../src/shared/dismissable";
import {
  dispatchBackPress,
  registerBackHandler,
} from "../../src/shared/back-handler";
import { createDismissable } from "../../src/ui/behaviors";
import { Modal as LegacyModal } from "../../src/ui/dialog";
import { Popover as LegacyPopover } from "../../src/ui/popover";

interface Options {
  skin: string;
  dialog: string;
  escape: string;
  nest: string;
}

function Button(props: {
  label: string;
  onPress: () => void;
  onFocus?: () => void;
}) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      onFocus={props.onFocus}
    >
      <Text>{props.label}</Text>
    </View>
  );
}

function Lower(props: { onDismiss: () => void }) {
  createDismissable({ onDismiss: props.onDismiss });
  return <Text>lower layer open</Text>;
}

function Busy() {
  createDismissable({ onDismiss: () => {}, enabled: () => false });
  return <Text>busy layer open</Text>;
}

function Nested(props: { skin: string }) {
  const open = signal(false);
  const trigger = (
    <View
      role="button"
      accessibilityLabel="Toggle inner"
      style={{ width: 160, height: 24 }}
    >
      <Text>Toggle inner</Text>
    </View>
  );
  const body = <Text>inner body</Text>;
  return props.skin === "next" ? (
    <NextPopover
      open={open()}
      onOpenChange={(next) => open.set(next)}
      trigger={trigger}
    >
      {body}
    </NextPopover>
  ) : (
    <LegacyPopover
      open={open()}
      onOpenChange={(next) => open.set(next)}
      trigger={trigger}
    >
      {body}
    </LegacyPopover>
  );
}

function Fixture(props: Options) {
  const open = signal(false);
  const dialog = signal(false);
  const lower = signal(false);
  const refusing = signal(false);
  const focused = signal("nothing");
  const reasons = signal<string[]>([]);
  const busy = signal(false);
  const pageBacks = signal(0);
  registerBackHandler({
    priority: "navigation",
    onBack: () => {
      pageBacks.update((count) => count + 1);
    },
  });

  const change = (next: boolean, reason?: string) => {
    reasons.update((all) => [...all, `${next}:${reason}`]);
    if (next || !refusing()) open.set(next);
  };

  const body = () => (
    <View style={{ padding: 8, gap: 4 }}>
      <Text>popover body</Text>
      <Button
        label="Inner"
        onPress={() => {}}
        onFocus={() => focused.set("inner")}
      />
      <Button label="Open dialog" onPress={() => dialog.set(true)} />
      <Button
        label="Dismiss top"
        onPress={() => layerStack.dismissTop("escape-key")}
      />
      <Button label="Open busy layer" onPress={() => busy.set(true)} />
      <If when={props.nest === "on"}>
        <Nested skin={props.skin} />
      </If>
      <If when={props.dialog === "inside" && dialog()}>{modal()}</If>
    </View>
  );

  function modal(): JSX.Element {
    const content = (
      <View style={{ gap: 8 }}>
        <Text>dialog open</Text>
        <Button
          label="Back twice"
          onPress={() => {
            dispatchBackPress();
            setTimeout(dispatchBackPress, 50);
          }}
        />
      </View>
    );
    return props.skin === "next" ? (
      <NextModal title="Dialog" onClose={() => dialog.set(false)}>
        {content}
      </NextModal>
    ) : (
      <LegacyModal title="Dialog" onClose={() => dialog.set(false)}>
        {content}
      </LegacyModal>
    );
  }

  const trigger = (
    <View
      role="button"
      accessibilityLabel="Toggle popover"
      onFocusIn={() => focused.set("trigger")}
      style={{ width: 160, height: 24 }}
    >
      <Text>Toggle popover</Text>
    </View>
  );

  return (
    <Palette.Provider value={() => palette("light")}>
      <View style={{ flex: 1, gap: 8, padding: 8 }}>
        <Text>{`focused: ${focused()}`}</Text>
        <Text>{`page backs: ${pageBacks()}`}</Text>
        <Text>{`reasons: ${reasons().join(" ")}`}</Text>
        <Button label="Open lower" onPress={() => lower.set(true)} />
        <Button
          label="Refuse closing"
          onPress={() => refusing.update((value) => !value)}
        />
        <If when={lower()}>
          <Lower onDismiss={() => lower.set(false)} />
        </If>
        <If when={busy()}>
          <Busy />
        </If>
        {props.skin === "next" ? (
          <NextPopover
            open={open()}
            closeOnEscape={props.escape === "off" ? false : undefined}
            onOpenChange={change}
            trigger={trigger}
          >
            {body()}
          </NextPopover>
        ) : (
          <LegacyPopover open={open()} onOpenChange={change} trigger={trigger}>
            {body()}
          </LegacyPopover>
        )}
        <Button label="Outside" onPress={() => {}} />
        <If when={props.dialog === "outside" && dialog()}>{modal()}</If>
      </View>
    </Palette.Provider>
  );
}

void Promise.all(
  ["skin", "dialog", "escape", "nest"].map((key) => Storage.getItem(key)),
).then(([skin, dialog, escape, nest]) =>
  mount(() => (
    <Fixture
      skin={skin ?? "next"}
      dialog={dialog ?? "outside"}
      escape={escape ?? "on"}
      nest={nest ?? "off"}
    />
  )),
);
