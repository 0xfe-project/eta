import { mount, signal, View } from "nsh";
import { Lightbox } from "../../src/components/picture-viewer";
import { NextBottomSheet } from "../../src/next/ui/bottom-sheet";
import { Modal as NextModal } from "../../src/next/ui/modal";
import { NextText } from "../../src/next/ui/text";
import { Modal as LegacyModal } from "../../src/ui/dialog";
import { Label } from "../../src/ui/text";

const samplePictures = [
  {
    key: "pic-1",
    src: () =>
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    caption: "First photo",
    failed: () => false,
  },
  {
    key: "pic-2",
    src: () =>
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    caption: "Second photo",
    failed: () => false,
  },
] as const;

function MobileAuditFixture() {
  const nextSheetOpen = signal(false);
  const nextModalOpen = signal(false);
  const legacySheetOpen = signal(false);
  const legacySheetClosed = signal(0);
  const lightboxIndex = signal<number | undefined>(undefined);

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <NextText>
        {`LegacyClosed:${legacySheetClosed()} Lightbox:${lightboxIndex() ?? "closed"}`}
      </NextText>

      <View
        role="button"
        accessibilityLabel="Open Next sheet"
        onPress={() => nextSheetOpen.set(true)}
        style={{ height: 44 }}
      >
        <NextText>Open Next sheet</NextText>
      </View>

      <View
        role="button"
        accessibilityLabel="Open Next modal"
        onPress={() => nextModalOpen.set(true)}
        style={{ height: 44 }}
      >
        <NextText>Open Next modal</NextText>
      </View>

      <View
        role="button"
        accessibilityLabel="Open Legacy sheet"
        onPress={() => legacySheetOpen.set(true)}
        style={{ height: 44 }}
      >
        <NextText>Open Legacy sheet</NextText>
      </View>

      <View
        role="button"
        accessibilityLabel="Open Lightbox"
        onPress={() => lightboxIndex.set(0)}
        style={{ height: 44 }}
      >
        <NextText>Open Lightbox</NextText>
      </View>

      <If when={nextSheetOpen()}>
        <NextBottomSheet
          heightFraction={0.95}
          onClose={() => nextSheetOpen.set(false)}
        >
          {() => (
            <View
              testID="next-sheet-inner"
              style={{ flex: 1, justifyContent: "flex-end" }}
            >
              <View testID="next-sheet-cta" style={{ height: 44 }}>
                <NextText>Create</NextText>
              </View>
            </View>
          )}
        </NextBottomSheet>
      </If>

      <If when={nextModalOpen()}>
        <NextModal
          testID="next-audit-modal"
          title="Safe modal"
          panelStyle={{ height: 800 }}
          onClose={() => nextModalOpen.set(false)}
        >
          <View testID="next-modal-body" style={{ height: 200 }}>
            <NextText>Modal content</NextText>
          </View>
        </NextModal>
      </If>

      <If when={legacySheetOpen()}>
        <LegacyModal
          phone
          sheet
          overPhoneNavigation
          title="Legacy sheet"
          height={500}
          onClose={() => {
            legacySheetClosed.update((n) => n + 1);
            legacySheetOpen.set(false);
          }}
        >
          <View testID="legacy-sheet-body" style={{ flex: 1, padding: 16 }}>
            <Label>Sheet content</Label>
          </View>
        </LegacyModal>
      </If>

      <Lightbox
        pictures={() => samplePictures}
        index={() => lightboxIndex()}
        onIndex={(idx) => lightboxIndex.set(idx)}
      />
    </View>
  );
}

mount(MobileAuditFixture);
