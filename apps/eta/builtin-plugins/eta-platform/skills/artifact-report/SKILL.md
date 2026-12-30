---
name: artifact-report
description: Create or revise HTML reports for publication as Eta Artifacts. Help readers understand the outcome and verify it using evidence suited to the task.
---

# HTML Artifact reports

Open with the purpose, what changed or was learned, and the strongest verified result. Show the most useful screenshot, diagram, or measured result alongside the opening summary and tell readers what to look for at a glance. Place decisions and verification gaps that could change acceptance next to the affected result.

Choose the format and sections that fit the work.

- For UI or interaction changes, show the same state, viewport, and data before and after where possible. Caption what to look for. Use a short recording or interactive preview when the behavior matters more than a still image.
- For architecture changes, show the previous and current responsibilities, boundaries, or data flow side by side or in a small labeled diagram. Explain the practical effect.
- For fixes and performance work, show the reproducible scenario and observed outcome. Compare measurements under equivalent conditions and name the setup.
- For investigations and design choices, lead with the finding or recommendation. Show the evidence, the tradeoffs that affect the decision, and what remains uncertain.

Group acceptance evidence by criterion. For each criterion, give the status, the observed result, and the evidence a reader can use to verify it. Keep PASS, ISSUES, GAP, and WARN distinct, and mark missing verification as GAP. Pair important claims with a caption or link that identifies the evidence. Label proposals, illustrations, and expectations as such. When intended behavior and observed outcomes appear together, say which key paths the evidence covers and which were not verified separately, especially distinct success and failure branches. Never invent screenshots, measurements, test results, or conclusions unsupported by the evidence. Put supporting code, diffs, commands, logs, and detailed test output in an expandable section or link to the source.

- Keep each status badge pure short text: PASS, ISSUES, GAP or WARN. Use `display: inline-block; white-space: nowrap; flex: none; padding-inline: 8px`. Reserve its natural width in a `max-content` column. Never squeeze the badge or put a count, conclusion or evidence inside it.
- Give counts, conclusions and evidence separate elements with normal wrapping. In cards use `grid-template-columns: max-content minmax(0, 1fr)` with a gap. In tables keep the status column intrinsic and let the evidence column wrap. Stack details below the status on narrow screens if necessary.
- Use readable type and contrast, meaningful headings, text alternatives for key visuals, and keyboard-accessible controls. Set `min-width: 0; overflow-wrap: anywhere; white-space: normal` on flexible text, including paths, SHAs and URLs. Keep text selectable and avoid clipping, ellipses or a page-wide horizontal scroller.
- Check tables and cards in Chrome at 390, 900 and 1280 CSS pixels. Verify page scrollWidth does not exceed innerWidth, each badge's text occupies one line within its padding, and long evidence wraps without overlap or truncation.
