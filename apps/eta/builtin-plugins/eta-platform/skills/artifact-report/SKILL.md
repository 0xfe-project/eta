---
name: artifact-report
description: Create or revise HTML reports for publication as Eta Artifacts. Help readers understand the outcome and verify it using evidence suited to the task.
---

# HTML Artifact reports

Design the explanation around one question the reader needs to answer to accept the work. Find the relationship that answers it in the evidence. Make that relationship the first thing a reader can see, with a concise answer as the heading. Use the opening space for the comparison itself. Keep the first visual and its short annotations together on a laptop. Identify the source, scope and any uncertainty that changes the decision right there.

Choose a visual that does actual explanatory work. Keep it legible with ordinary HTML and CSS or inline SVG and visible labels. Examples of useful transformations:

- For architecture, trace one concrete input across the old and proposed paths in a paired, aligned flow diagram. Mark the precise failure point, who owns the changed operation, the commit boundary and what runs outside it. Show how the new path addresses the failure. If there is an observation before and after a boundary, show which state becomes visible at each point. Visually separate what was demonstrated from what is still a design.
- For decisions, show the benefit and its cost together. Compare alternatives on the same workload, with aligned values and visual marks for direction and magnitude. Give counterevidence as much prominence as the headline gain. Label the condition that prevents a rollout.
- For distributions, draw the entire distribution on a common scale, including empty categories and an explicit denominator. Label the concentration and what the data exclude. Let readers reach the underlying rows from the chart.
- For UI, compare matching views of the same action. Point directly to the behavior that changes. For an incident, trace the specific failure and recovery with observations at each branch.

Check the first visual and its captions in isolation. Could someone explain what changed, why it matters and what remains unverified without reading the rest? Replace generic titles, rows of unrelated totals or a prose checklist with a clearer visual if they leave the connection for readers to reconstruct. Keep the complete criterion-by-criterion evidence below the explanation. Preserve all requested detail.

Group acceptance evidence by criterion. For each criterion, give the status, the observed result, and the evidence a reader can use to verify it. Keep PASS, ISSUES, GAP, and WARN distinct, and mark missing verification as GAP. Pair important claims with a caption or link that identifies the evidence. Label proposals, illustrations, and expectations as such. When intended behavior and observed outcomes appear together, say which key paths the evidence covers and which were not verified separately, especially distinct success and failure branches. Never invent screenshots, measurements, test results, or conclusions unsupported by the evidence. Put supporting code, diffs, commands, logs, and detailed test output in an expandable section or link to the source.

- Keep each status badge pure short text: PASS, ISSUES, GAP or WARN. Use `display: inline-block; white-space: nowrap; flex: none; padding-inline: 8px`. Reserve its natural width in a `max-content` column. Never squeeze the badge or put a count, conclusion or evidence inside it.
- Give counts, conclusions and evidence separate elements with normal wrapping. In cards use `grid-template-columns: max-content minmax(0, 1fr)` with a gap. In tables keep the status column intrinsic and let the evidence column wrap. Stack details below the status on narrow screens if necessary.
- Use readable type and contrast, meaningful headings, text alternatives for key visuals, and keyboard-accessible controls. Set `min-width: 0; overflow-wrap: anywhere; white-space: normal` on flexible text, including paths, SHAs and URLs. Keep text selectable and avoid clipping, ellipses or a page-wide horizontal scroller.
- Check tables and cards in Chrome at 390, 900 and 1280 CSS pixels. Verify page scrollWidth does not exceed innerWidth, each badge's text occupies one line within its padding, and long evidence wraps without overlap or truncation.
