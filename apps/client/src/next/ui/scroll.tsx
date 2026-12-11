import type { ScrollProps } from "nsh";
import { Scroll, split, View } from "nsh";
import { glideScroll } from "../../shared/scroll-follow";

/** Vertical scroll container for `src/next/` views (with Windows wheel glide). */
export function NextScroll(props: ScrollProps) {
  const [own, rest] = split(props, ["children", "onWheel", "contentStyle"]);
  const children = own.children;
  if (props.horizontal) {
    return (
      <Scroll {...rest} onWheel={own.onWheel} contentStyle={own.contentStyle}>
        {children}
      </Scroll>
    );
  }
  const glide = glideScroll();
  if (typeof glide.ref !== "function" || !glide.onWheel || !glide.onScroll) {
    return (
      <Scroll {...rest} onWheel={own.onWheel} contentStyle={own.contentStyle}>
        {children}
      </Scroll>
    );
  }
  const onWheel = glide.onWheel;
  const onScroll = glide.onScroll;
  const glideRef = glide.ref;
  return (
    <Scroll
      {...rest}
      ref={(node) => {
        glideRef(node);
        if (typeof props.ref === "function") props.ref(node);
      }}
      onScroll={(event) => {
        onScroll(event);
        props.onScroll?.(event);
      }}
      scrollEventThrottle={16}
      contentStyle={own.contentStyle ? { flexGrow: 1 } : undefined}
    >
      <View
        onWheel={(event) => {
          onWheel(event);
          own.onWheel?.(event);
        }}
        style={own.contentStyle}
      >
        {children}
      </View>
    </Scroll>
  );
}
