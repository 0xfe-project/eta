import type { SkillFileContent } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { TextViewBlock, TextViewInline } from "nsh/base";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  Image,
  signal,
  Text,
  View,
} from "nsh";
import { ScrollView, TextView } from "nsh/base";
import { uiText } from "../../../i18n";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  monoFontFamily,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
} from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";
import { buildNextMarkdownStyles } from "../../ui/markdown";

// Reading mechanics (link resolution, heading anchors, keyboard links) are
// ported from the classic theme's pages/plugins/skills/reader.tsx; only the
// styling follows the Next UI.

export type NextSkillReadingPosition =
  | { kind: "offset"; y: number }
  | { kind: "heading"; heading: string };

export function skillFileLink(
  file: string,
  url: string,
): { path: string; heading?: string } | undefined {
  const hash = url.indexOf("#");
  const relative = hash < 0 ? url : url.slice(0, hash);
  const path = relative
    ? skillRelativeFile(file, relative)
    : hash < 0
      ? undefined
      : file;
  if (!path) return;
  try {
    const heading =
      hash < 0
        ? undefined
        : decodeURIComponent(url.slice(hash + 1)).normalize("NFC");
    return { path, heading };
  } catch {
    return undefined;
  }
}

/** An image file, shown whole in this box. */
const imageHeight = 300;

const markerName = "skill-heading-anchor";
const linkName = "skill-keyboard-link";

function keyboardLinks(
  content: TextViewInline[],
  path: string,
): TextViewInline[] {
  return content.flatMap((inline): TextViewInline[] => {
    if (inline.type === "link") {
      if (!/^https?:\/\//i.test(inline.url) && !skillFileLink(path, inline.url))
        return [inline];
      const name = TextView.plainText({
        blocks: [{ type: "paragraph", content: inline.content }],
      });
      // TextView reports pointer presses, but its inline text links cannot take focus.
      // Keep the original runs for selection and line wrapping, and add a focus target beside them.
      return [
        {
          type: "custom",
          name: linkName,
          attributes: {
            url: inline.url,
            label: name || inline.title || inline.url,
          },
        },
        inline,
      ];
    }
    return "content" in inline && inline.content
      ? [{ ...inline, content: keyboardLinks(inline.content, path) }]
      : [inline];
  });
}

function prepareBlocks(
  blocks: TextViewBlock[],
  path: string,
  headings: Set<string>,
): TextViewBlock[] {
  return blocks.map((block): TextViewBlock => {
    switch (block.type) {
      case "paragraph":
        return { ...block, content: keyboardLinks(block.content, path) };
      case "heading": {
        const content = keyboardLinks(block.content, path);
        if (!block.anchor) return { ...block, content };
        const heading = block.anchor.normalize("NFC");
        headings.add(heading);
        return {
          ...block,
          content: [
            { type: "custom", name: markerName, attributes: { heading } },
            ...content,
          ],
        };
      }
      case "blockquote":
        return {
          ...block,
          children: prepareBlocks(block.children, path, headings),
        };
      case "details":
        return {
          ...block,
          summary: keyboardLinks(block.summary, path),
          children: prepareBlocks(block.children, path, headings),
        };
      case "list":
        return {
          ...block,
          items: block.items.map((item) => ({
            ...item,
            children: prepareBlocks(item.children, path, headings),
          })),
        };
      case "table": {
        const markCells = (cells: typeof block.head) =>
          cells.map((cell) => ({
            ...cell,
            content: keyboardLinks(cell.content, path),
          }));
        return {
          ...block,
          head: markCells(block.head),
          rows: block.rows?.map(markCells),
        };
      }
      default:
        return block;
    }
  });
}

function NextSkillKeyboardLink(props: {
  url: string;
  label: string;
  onLink: (url: string, focusTarget?: ViewRef) => void;
}) {
  const c = colors();
  let focusTarget: ViewRef | undefined;
  return (
    <View style={{ width: 0, height: 0, overflow: "visible" }}>
      <View
        role="link"
        ref={(view) => {
          focusTarget = view;
        }}
        focusable
        accessibilityLabel={props.label}
        onPress={() => props.onLink(props.url, focusTarget)}
        focusVisibleStyle={{ backgroundColor: c().blue }}
        style={{
          position: "absolute",
          width: space[2],
          height: space[16],
          left: -3,
          top: -14,
          pointerEvents: "none",
        }}
      />
    </View>
  );
}

function SkillHeadingMarker(props: {
  heading: string;
  position?: NextSkillReadingPosition;
  onHeading: (anchor: ViewRef, isCurrent: () => boolean) => void;
}) {
  const marker = signal<ViewRef>();
  effect(() => {
    const position = props.position;
    const anchor = marker();
    if (
      !anchor ||
      position?.kind !== "heading" ||
      position.heading !== props.heading
    )
      return;
    let current = true;
    cleanup(() => {
      current = false;
    });
    props.onHeading(anchor, () => current);
  });
  return <View ref={marker.set} style={{ width: 0, height: 0 }} />;
}

function skillRelativeFile(file: string, raw: string): string | undefined {
  let path: string;
  try {
    path = decodeURIComponent(raw.split("#", 1)[0]!);
  } catch {
    return;
  }
  if (
    !path ||
    path.startsWith("/") ||
    /^[a-z][a-z0-9+.-]*:/i.test(path) ||
    /[\\?]/.test(path) ||
    Array.from(path).some((part) => part.charCodeAt(0) < 32)
  )
    return;
  const parts = file.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length ? parts.join("/") : undefined;
}

function NextSkillMarkdownImage(props: {
  path: string;
  alt?: string;
  read: (path: string) => Promise<SkillFileContent>;
}) {
  const image = signal<Extract<SkillFileContent, { kind: "image" }>>();
  effect(() => {
    const path = props.path;
    const read = props.read;
    let active = true;
    cleanup(() => {
      active = false;
    });
    image.set(undefined);
    void read(path)
      .then((content) => {
        if (active && content.kind === "image") image.set(content);
      })
      .catch(() => {});
  });
  return (
    <If
      when={image()}
      else={
        <NextText variant="small" tone="muted">
          {props.alt || uiText("imageUnavailable")}
        </NextText>
      }
    >
      {(content) => (
        <Image
          accessibilityLabel={props.alt}
          src={`data:${content().mime};base64,${content().base64}`}
          style={{
            width: "100%",
            height: Math.min(280, content().height),
            objectFit: "contain",
          }}
        />
      )}
    </If>
  );
}

const codeLineNumberWidth = 44;
const codeCopyHeight = 20;
const codeFontSize = 12;
const codeLineHeight = 18; // design-value: spec #1145 code viewer uses 12/18 nextMonoFont

function NextSkillCodeViewer(props: { path: string; text: string }) {
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();
  const copied = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    if (timer) clearTimeout(timer);
  });

  const lines = computed(() => {
    const raw = props.text.replace(/\r\n/g, "\n");
    const split = raw.split("\n");
    if (split.length > 1 && split.at(-1) === "") split.pop();
    return split;
  });

  const mono = () => monoFontFamily(fonts()) || nextMonoFont;

  const copy = () => {
    void Clipboard.setString(props.text).then(() => {
      copied.set(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => copied.set(false), 1600);
    });
  };

  return (
    <View
      testID="next-skills-code-viewer"
      style={{
        backgroundColor: el().recessed,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().surfaceBorder : c().border,
        borderRadius: radius.lg,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          ...row,
          height: control.md,
          paddingHorizontal: space[12],
          borderBottomWidth: border.hair,
          borderColor: el().isDark ? el().surfaceBorder : c().border,
          justifyContent: "space-between",
          alignItems: "center",
          gap: space[8],
        }}
      >
        <NextText variant="caption" tone="faint" mono tabular lines={1}>
          {`${props.path} · ${lines().length}`}
        </NextText>
        <View
          testID="next-skills-code-copy"
          role="button"
          focusable
          accessibilityLabel={uiText("skillCopyCode")}
          onPress={copy}
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: codeCopyHeight,
            paddingHorizontal: space[8],
            borderRadius: radius.sm,
            gap: space[4],
            alignItems: "center",
            cursor: "pointer",
          }}
        >
          <KubaiIcon name={copied() ? "check" : "copy"} sm tone="muted" />
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {copied() ? uiText("skillCopied") : uiText("skillCopyCode")}
          </NextText>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View
          style={{
            paddingVertical: space[12],
            paddingRight: space[16],
            minWidth: "100%",
          }}
        >
          <Each of={lines()}>
            {(line, idx) => (
              <View style={{ ...row, alignItems: "flex-start" }}>
                <View
                  style={{
                    width: codeLineNumberWidth,
                    paddingRight: space[12],
                    flexShrink: 0,
                    alignItems: "flex-end",
                  }}
                >
                  <Text
                    style={{
                      fontFamily: mono(),
                      fontSize: codeFontSize,
                      lineHeight: codeLineHeight,
                      color: c().faint,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {String(idx() + 1)}
                  </Text>
                </View>
                <Text
                  selectable
                  style={{
                    fontFamily: mono(),
                    fontSize: codeFontSize,
                    lineHeight: codeLineHeight,
                    color: c().ink,
                    whiteSpace: "pre",
                  }}
                >
                  {line() || " "}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </ScrollView>
    </View>
  );
}

export function NextSkillFile(props: {
  content: SkillFileContent;
  path: string;
  position?: NextSkillReadingPosition;
  onLink: (url: string, focusTarget?: ViewRef) => void;
  onOffset: (y: number) => void;
  onHeading: (anchor: ViewRef, isCurrent: () => boolean) => void;
  read: (path: string) => Promise<SkillFileContent>;
}) {
  const c = colors();
  const fonts = Fonts();
  const text = () =>
    props.content.kind === "text"
      ? (props.content.preview?.body ?? props.content.text)
      : props.content.kind === "unsupported"
        ? props.content.reason
        : "";
  const image = () =>
    props.content.kind === "image"
      ? `data:${props.content.mime};base64,${props.content.base64}`
      : "";
  const markdown = computed(() => {
    if (
      props.content.kind !== "text" ||
      !/\.(?:md|markdown)$/i.test(props.path)
    )
      return;
    const parsed = TextView.parse(text(), { html: false });
    const headings = new Set<string>();
    const document = {
      ...parsed,
      blocks: prepareBlocks(parsed.blocks, props.path, headings),
      footnotes: parsed.footnotes?.map((footnote) => ({
        ...footnote,
        children: prepareBlocks(footnote.children, props.path, headings),
      })),
    };
    return { document, headings };
  });
  const styles = computed(() =>
    buildNextMarkdownStyles(
      c(),
      fontFamily(fonts().interface, nextSansFont),
      monoFontFamily(fonts()),
      textFaces(),
      "body",
    ),
  );
  const root = signal<ViewRef>();
  effect(() => {
    const position = props.position;
    if (!root() || !position) return;
    if (position.kind === "offset") {
      props.onOffset(position.y);
    } else if (
      !position.heading ||
      (position.heading.toLowerCase() === "top" &&
        !markdown()?.headings.has(position.heading))
    ) {
      props.onOffset(0);
    }
  });
  return (
    <View ref={root.set}>
      <If
        when={image()}
        else={
          <If
            when={markdown()}
            else={
              props.content.kind === "unsupported" ? (
                <View
                  style={{
                    padding: space[16],
                    borderRadius: radius.lg,
                    backgroundColor: nextElevation(c()).recessed,
                    borderWidth: border.hair,
                    borderColor: c().border,
                  }}
                >
                  <NextText variant="small" tone="muted">
                    {text()}
                  </NextText>
                </View>
              ) : (
                <NextSkillCodeViewer path={props.path} text={text()} />
              )
            }
          >
            <TextView
              document={markdown()?.document}
              renderCustom={(node) => {
                if (node.name === markerName && node.attributes?.heading)
                  return (
                    <SkillHeadingMarker
                      heading={node.attributes.heading}
                      position={props.position}
                      onHeading={props.onHeading}
                    />
                  );
                if (node.name === linkName && node.attributes?.url)
                  return (
                    <NextSkillKeyboardLink
                      label={node.attributes.label ?? node.attributes.url}
                      url={node.attributes.url}
                      onLink={props.onLink}
                    />
                  );
                return null;
              }}
              selectable
              onLinkPress={({ url }) => props.onLink(url)}
              renderImage={({ src, alt }) => {
                const path = skillRelativeFile(props.path, src);
                return path ? (
                  <NextSkillMarkdownImage
                    path={path}
                    alt={alt}
                    read={props.read}
                  />
                ) : (
                  <NextText variant="small" tone="muted">
                    {alt || uiText("imageUnavailable")}
                  </NextText>
                );
              }}
              styles={styles()}
              codeBlockActions={[{ id: "copy" }]}
            />
          </If>
        }
      >
        <Image
          src={image()}
          style={{ width: "100%", height: imageHeight, objectFit: "contain" }}
        />
      </If>
    </View>
  );
}
