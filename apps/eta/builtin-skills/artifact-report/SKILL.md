---
name: artifact-report
description: Read only when creating or revising an HTML report for publication as an Eta Artifact. Skip ordinary replies, Markdown, and non-report artifacts.
---

# HTML Artifact reports

Lead with the decision and group evidence by criterion. Distinguish observed results from expectations, and mark missing evidence as GAP.

- Keep each status badge pure short text: PASS, ISSUES, GAP or WARN. Use `display: inline-block; white-space: nowrap; flex: none; padding-inline: 8px`. Reserve its natural width in a `max-content` column. Never squeeze the badge or put a count, conclusion or evidence inside it.
- Give counts, conclusions and evidence separate elements with normal wrapping. In cards use `grid-template-columns: max-content minmax(0, 1fr)` with a gap. In tables keep the status column intrinsic and let the evidence column wrap. Stack details below the status on narrow screens if necessary.
- Set `min-width: 0; overflow-wrap: anywhere; white-space: normal` on flexible content including paths, function names, full SHAs and URLs mixed with Chinese or English. Preserve the complete selectable text. Don't mask overflow with clipping, ellipses or a page-wide horizontal scroller.
- Check tables and cards in Chrome at 390, 900 and 1280 CSS pixels. Verify page scrollWidth does not exceed innerWidth, each badge's text occupies one line within its padding, and long evidence wraps without overlap or truncation.
