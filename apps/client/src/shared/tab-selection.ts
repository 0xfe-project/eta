import type { ChangeDetails } from "nsh-ui-sdk";
import type { TabsValueChangeReason } from "nsh-ui-sdk/primitives";
import { createParts } from "nsh-ui-sdk";
import { tabs } from "nsh-ui-sdk/primitives";
import { choiceKey } from "./choice-key";

export const TabParts = createParts(tabs);

interface Choice<T> {
  value: T;
  disabled?: boolean;
}

export function createTabSelection<T extends string | number>(source: {
  value: () => T;
  options: () => readonly Choice<T>[];
  disabled?: () => boolean;
  onChange: (value: T) => void;
}) {
  const isDisabled = (option: Choice<T>) =>
    Boolean(source.disabled?.() || option.disabled);
  const tabStop = () => {
    const enabled = source.options().filter((option) => !isDisabled(option));
    return (
      enabled.find((option) => option.value === source.value()) ?? enabled[0]
    )?.value;
  };

  return {
    value: () => choiceKey(source.value()),
    isDisabled,
    isTabStop: (value: T) => tabStop() === value,
    onValueChange: (
      next: string | null,
      details: ChangeDetails<TabsValueChangeReason>,
    ) => {
      if (details.reason === "item-press") return;
      const option = source.options().find((o) => choiceKey(o.value) === next);
      if (option) source.onChange(option.value);
    },
  };
}
