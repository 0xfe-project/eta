import { DOC_NODES, serializeDoc } from "@eta/client-contracts/composer-doc";
import { expect, test } from "nsh/test";
import { docToStoredMarkdown } from "../src/components/eta-editor/markdown";
import {
  expandQuotes,
  quoteLabel,
  quoteMarkdown,
} from "../src/components/eta-editor/plugins/quote";

test("a selection becomes a Markdown quote on lines of its own", () => {
  expect(quoteMarkdown("one\ntwo")).toBe("> one\n> two");
  expect(quoteMarkdown("  one  \r\n\r\ntwo\n")).toBe("> one\n>\n> two");
});

test("an empty selection quotes nothing", () => {
  expect(quoteMarkdown("  \n ")).toBe("");
});

test("the chip shows the first line only", () => {
  expect(
    quoteLabel("  Ship the notes tonight.\nThe rest stays in the card"),
  ).toBe("Ship the notes tonight.");
  expect(quoteLabel("\n\nSecond")).toBe("Second");
});

const quoted = {
  type: DOC_NODES.doc,
  content: [
    {
      type: DOC_NODES.paragraph,
      content: [{ type: DOC_NODES.text, text: "Look at this:" }],
    },
    {
      type: DOC_NODES.paragraph,
      content: [
        {
          type: DOC_NODES.quote,
          attrs: { text: "Line one\n\nLine two" },
        },
        { type: DOC_NODES.text, text: "Why?" },
      ],
    },
  ],
};

test("a quote chip is written as quote lines, not as a chip", () => {
  const rich = expandQuotes(quoted, true);
  expect(JSON.stringify(rich)).not.toContain(DOC_NODES.quote);
  expect(docToStoredMarkdown(rich).text).toBe(
    "Look at this:\n\n> Line one\n>\n> Line two\n\nWhy?",
  );
  expect(serializeDoc(expandQuotes(quoted, false)).text).toBe(
    "Look at this:\n> Line one\n>\n> Line two\nWhy?",
  );
});
