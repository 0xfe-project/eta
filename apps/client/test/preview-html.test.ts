import type { TextViewBlock, TextViewInline } from "nsh/base";
import { TextView } from "nsh/base";
import { expect, test } from "nsh/test";
import { sanitizePreviewMarkdown } from "../src/pages/chat/files/html";

// What the file preview renders: TextView's document, after the same sanitize
// pass. A fenced sample stays source. Scripts, event handlers, and javascript:
// links do not become nodes.

const sample = `<p align="center">
  <img src="public/Eta-Banner.png" alt="banner" />
</p>

<p align="center">
  <strong>bold</strong> and <a href="https://example.com">a link</a> and <code>snippet</code>
</p>

<h2 align="center">Title</h2>

\`\`\`html
<script>keep</script>
\`\`\`

<script>alert(1)</script>
<p onclick="alert(2)">visible</p>
<a href="javascript:alert(3)">bad</a>
<a href="javascript&#58;alert(4)">encoded</a>
<img src="javascript:alert(5)" onerror="alert(6)" alt="gone" />
<a href="https://example.com/docs" onclick="steal()">docs</a>
`;

function textOf(nodes: TextViewInline[] | undefined): string {
  return (nodes ?? [])
    .map((node) => {
      if (node.type === "text") return node.text;
      if (node.type === "code") return node.code;
      if ("content" in node) return textOf(node.content);
      return "";
    })
    .join("");
}

function links(nodes: TextViewInline[] | undefined): string[] {
  return (nodes ?? []).flatMap((node) => {
    const nested = "content" in node ? links(node.content) : [];
    return node.type === "link" ? [node.url, ...nested] : nested;
  });
}

function images(nodes: TextViewInline[] | undefined): string[] {
  return (nodes ?? []).flatMap((node) => {
    const nested = "content" in node ? images(node.content) : [];
    return node.type === "image" ? [node.src, ...nested] : nested;
  });
}

test("embedded HTML renders as document nodes and active content is removed", () => {
  const clean = sanitizePreviewMarkdown(sample);
  expect(clean).not.toContain("alert(1)");
  expect(clean.toLowerCase()).not.toContain("onclick");
  expect(clean.toLowerCase()).not.toContain("onerror");
  expect(clean.toLowerCase()).not.toContain("javascript:");
  expect(clean).toContain('align="center"');
  expect(clean).toContain('target="_blank"');
  expect(clean).toContain('rel="noopener noreferrer"');
  expect(clean).toContain("<script>keep</script>");

  const doc = TextView.parse(clean, { html: true });
  const blocks = doc.blocks.filter((block) => !empty(block));
  expect(blocks.map((block) => block.type)).toEqual([
    "paragraph",
    "paragraph",
    "heading",
    "codeBlock",
    "paragraph",
    "paragraph",
  ]);

  const banner = blocks[0];
  expect(banner?.type).toBe("paragraph");
  if (banner?.type === "paragraph")
    expect(images(banner.content)).toEqual(["public/Eta-Banner.png"]);

  const line = blocks[1];
  expect(line?.type).toBe("paragraph");
  if (line?.type === "paragraph") {
    expect(line.content.map((node) => node.type)).toEqual([
      "strong",
      "text",
      "link",
      "text",
      "code",
    ]);
    expect(textOf(line.content)).toBe("bold and a link and snippet");
    expect(links(line.content)).toEqual(["https://example.com"]);
    const code = line.content.find((node) => node.type === "code");
    expect(code?.type === "code" ? code.code : "").toBe("snippet");
  }

  const title = blocks[2];
  expect(title?.type).toBe("heading");
  if (title?.type === "heading") {
    expect(title.level).toBe(2);
    expect(textOf(title.content)).toBe("Title");
  }

  const fence = blocks[3];
  expect(fence?.type).toBe("codeBlock");
  if (fence?.type === "codeBlock") expect(fence.code).toContain("<script>keep");

  const prose = textOf(
    blocks.flatMap((block) =>
      block.type === "paragraph" || block.type === "heading"
        ? block.content
        : [],
    ),
  );
  expect(prose).toContain("visible");
  expect(prose).toContain("bad");
  expect(prose).toContain("encoded");
  expect(prose).toContain("gone");
  expect(prose).toContain("docs");
  expect(prose).not.toContain("alert");

  const urls = blocks.flatMap((block) =>
    block.type === "paragraph" || block.type === "heading"
      ? links(block.content)
      : [],
  );
  expect(urls).toEqual(["https://example.com", "https://example.com/docs"]);
  expect(JSON.stringify(doc)).not.toContain("javascript:");
  expect(JSON.stringify(doc)).not.toContain("onclick");
});

function empty(block: TextViewBlock): boolean {
  if (block.type !== "paragraph") return false;
  return (
    textOf(block.content).trim() === "" && images(block.content).length === 0
  );
}
