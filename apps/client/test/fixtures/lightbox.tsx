import { mount, signal, UrlScheme, View } from "nsh";
import { Lightbox } from "../../src/components/picture-viewer";
import { NextLightbox } from "../../src/next/ui/local-file-viewer";
import { setKnownPictureSize } from "../../src/shared/picture-viewer-state";

const pictures = ["wide", "tall"].map((key) => {
  setKnownPictureSize(
    key,
    key === "wide"
      ? { width: 1600, height: 200 }
      : { width: 200, height: 1600 },
  );
  return {
    key,
    caption: key,
    src: () => "asset:/image.png",
    failed: () => false,
  };
});

mount(() => {
  const Viewer = UrlScheme.url()?.includes("next") ? NextLightbox : Lightbox;
  const index = signal<number | undefined>(0);
  return (
    <View style={{ flex: 1 }}>
      <View
        testID="underneath"
        style={{ flex: 1 }}
        onPress={() => index.set(0)}
      />
      <Viewer pictures={() => pictures} index={index} onIndex={index.set} />
    </View>
  );
});
