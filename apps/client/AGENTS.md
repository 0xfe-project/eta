# Client UI Primitive & State Standard (`apps/client`)

## Interactive UI Primitives (`nsh-ui-sdk`)

- **Shared headless state machines across both skins**: Interactive primitives and UI controllers in **both Next UI (`src/next/ui/`) and Legacy UI (`src/components/`, `src/ui/`)** must be built on `nsh-ui-sdk/primitives` (via `createParts` or `usePrimitive`) rather than hand-rolled `signal()` / `effect()` popup, focus, dismissal, or keyboard state machines.
- **Dual-skin pattern**: Keep one shared headless primitive core (`nsh-ui-sdk/primitives`) and render thin visual skins per surface:
  - **Next UI (Pure Graphite)**: `src/next/ui/disclosure.tsx` (`NextDisclosure`, following `taste/eta-colorful/index.html`)
  - **Legacy UI (Minimalist)**: `src/components/disclosure.tsx` (`Disclosure`, following `taste/eta-minimalist/index.html`)
- **Popup controls** (popover, menu, select, sheet): Draw them with `nsh/base`, keep their state in `nsh-ui-sdk` primitives, and pass `stack: layerStack` (`src/shared/dismissable.ts`) to the primitive so that popups close in one shared order. Each popup registers there once, so a control built on `NextPopover`, which already registers, gives its own primitive a private stack.
- **Keyboard tests**: Open the fixture with `platform: "linux"`. Headless tests on macOS, Windows, and web do not deliver `keyboard.press` to `onKeyDown`.
- **Backward compatibility**: Preserve existing public props and `testID`s when migrating existing controls so client tests remain green.
- **Design tokens**: All visual styles must use `src/shared/tokens.ts` and `src/shared/theme.ts` and pass `bun scripts/check-design-values.ts`.
- **Verification**: Use `nsh/test` alongside `nsh-ui-sdk/testing` (`createKeyEvent`, `checkPattern`, `assertPattern`) for keyboard, focus, and ARIA state tests.

## Server State (`tanstack-query-nsh`)

- Pair `nsh-ui-sdk` local UI state with `tanstack-query-nsh` (`src/api/`) for host/server data fetching, caching, and mutations rather than duplicating server state in ad-hoc signals.
