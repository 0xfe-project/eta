---
name: eta-prototype
description: Build pixel-accurate, high-fidelity interactive HTML prototypes for both Eta Colorful (Next UI) and Eta Minimalist (Legacy UI) using the repo's taste/ extractions, real kubai-icons SVGs, and shipped reference pages, with mandatory Chromium visual self-verification before publishing artifacts.
---

# Building High-Fidelity Eta UI Prototypes (`eta-prototype`)

Use this skill whenever designing or prototyping a page, redesign, or interaction in `0xfe-project/eta` to publish via `publish_artifact`. Never draw generic wireframes, never duplicate token/template files into `.agents/skills/`, never leave icons blank, and never omit Minimalist UI unless the user explicitly scopes the work to Colorful only.

## 1. Read the Single Source of Truth First

Before writing any prototype HTML/CSS, read the repo's own design sources directly:

1. **Taste extractions** (authoritative visual rules & `Avoid` lists):
   - **Colorful (Next UI)**: `taste/eta-colorful/index.html` (`Geist` + `Geist Mono`, `2/3/4px` radii, Light `#ffffff`/`#fafafa` tonal contrast, Dark 5-step tonal ladder, `232px` sidebar, `44px` header, Kubai duotone hues).
   - **Minimalist (Legacy UI)**: `taste/eta-minimalist/index.html` (`Cascadia Mono` + `Inter` in `400`/`600`, sharp `0px` corners everywhere except circular status dots/avatars, 1px monochrome hairlines, 0 shadows on cards/sidebars, `288px` sidebar, `40px` header).
2. **Live code tokens**: `apps/client/src/shared/tokens.ts` and `apps/client/src/shared/theme.ts`.
3. **Shipped reference pages** (inspect layout, spacing, and border treatment so new pages match the real app):
   - Shell & sidebar: `apps/client/src/next/navigation/sidebar.tsx` (note: in Light Colorful, the sidebar uses tonal `#fafafa` vs `#ffffff` with `borderRightWidth: 0`, NOT a harsh divider line).
   - Flush rail + frameless editorial detail: `apps/client/src/next/pages/plugins/skills-scene.tsx` and `skill-detail.tsx`.
   - Lists & triage: `apps/client/src/next/pages/inbox/inbox-page.tsx` and `apps/client/src/next/pages/tasks/tasks-page.tsx`.
   - Minimalist equivalents under `apps/client/src/pages/`.

## 2. Extract Real `kubai-icons` SVGs (Never Leave Icons Blank or Use ASCII)

Never leave sidebar/nav/button/step icons blank, and never fake icons with ASCII (`</>`, `▶`, `✦`) or hand-scribbled placeholders. Extract the exact shipped SVGs directly from `apps/client`'s installed `kubai-icons` package (see `apps/client/src/next/ui/kubai-icon.tsx` for icon names and `nextIconHues` colors):

```bash
bun --cwd apps/client -e '
const icons = [
  ["bell", "duotone"], ["list-checks", "duotone"], ["workflow", "duotone"],
  ["puzzle", "duotone"], ["chart-bar", "duotone"], ["message-circle", "duotone"],
  ["terminal", "duotone"], ["zap", "duotone"],
  ["play", "line"], ["plus", "line"], ["chevron-left", "line"], ["chevron-right", "line"], ["chevron-down", "line"],
];
const out = {};
for (const [name, style] of icons) {
  const mod = await import(`kubai-icons/${style}/icons/${name}`);
  out[name] = { vb: mod.default.viewBox, m: mod.default.markup };
}
console.log(JSON.stringify(out));
'
```

When rendering Kubai duotone SVGs inline in HTML:

- Replace `__K__` in `markup` with a unique per-instance ID so SVG `<mask>` references never collide.
- Set `--kd-b: color-mix(in srgb, currentColor 38%, #ffffff)` in Light mode and `--kd-b: color-mix(in srgb, currentColor 34%, #131315)` in Dark mode so the duotone secondary layer blends naturally on both surfaces.
- Tint Colorful sidebar/section icons with `nextIconHues` (`violet`, `teal`, `indigo`, `slate`, `darkSlate`, `blue`, `warning`); keep Minimalist icons monochrome (`ink`/`muted`).

## 3. Anti-Clutter, Anti-Divider & Dual-UI Rules

- **Cover both UIs by default**: include top prototype toggles for **Colorful | Minimalist**, **Light | Dark**, and **Desktop | Phone (`390px`)**, applying each mode's exact tokens, shell widths, typography, and border/radius rules from `taste/`.
- **Separate by tone & whitespace, not divider lines** (Colorful):
  - Never stack redundant horizontal/vertical borders (`border-bottom` on headers, `border-right` on Light sidebars, 4-sided boxes around every list/timeline step, or decorative `<hr>` lines).
  - Use calm tonal shifts (`#fafafa` recessed vs `#ffffff` canvas, `selectedSoft` hover, recessed fill only on expanded/active items).
  - Never wrap full editorial/report pages in floating box-in-box bordered cards.
- **Zero micro-text / badge soup**:
  - Do not spam rows with redundant badges (`[Code]`, `[Agent]`, `[Done]`, `[Hybrid]`, `0 tok`, truncated second-line subtitles, or repeated status words).
  - Let **icon + color + position** carry the type, and keep each row to its essential title + single right-aligned metric (e.g., time or duration).
- **Minimalist fidelity**:
  - Strictly `0px` corners on boxes, buttons, inputs, toggles, and count badges; `0` shadows on cards/sidebars; `400`/`600` weights; clean 1px `#e5e5e5`/`#292929` architectural hairlines only where structure requires them.
- **Realistic domain data**: use real Eta-style Chinese/English titles, concrete `HH:mm` timestamps, and interactive state toggles (Pass/Skip/Error, Empty/Populated, Expand/Collapse).

## 4. Mandatory Chromium Visual Self-Verification Before Publishing

Never publish a prototype blind:

1. Render the prototype HTML in headless Chromium (Playwright) at:
   - Desktop (`1280×800`) in **Light** and **Dark** for **both Colorful and Minimalist** modes
   - Phone (`390×844`) for primary views
2. Visually inspect **every captured PNG** with `read_file` and verify:
   - Real Kubai icons render crisply in both Light & Dark (no broken masks or blank slots)
   - No gratuitous divider lines, box-in-box frames, bubbly radii (> `4px` in Colorful, > `0px` in Minimalist), or micro-text/badge clutter
   - Clean Phone header and content reflow with zero overlap or clipping
3. Fix every flaw found, re-capture to confirm, and only then publish via `publish_artifact` (passing `artifactId` when revising an existing artifact).
