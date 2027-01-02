import { expect, test } from "nsh/test";
import {
  buildWhiteboardSvgUri,
  hasWhiteboardFence,
  parseInlineWhiteboard,
  parseTaskWhiteboard,
  parseWhiteboardContent,
  renderWhiteboardSceneSvgUri,
  sketchArrowPath,
  sketchBoxPath,
} from "./task-whiteboard";

test("parseTaskWhiteboard parses a bilingual task with Goal, Decided, Acceptance, nested bullets, file paths, and arrow flows", () => {
  const description = [
    "## 目标 / Goal",
    "1. Parser module: parse Markdown into structured steps in `apps/client/src/shared/task-whiteboard.ts`",
    "   - Flow: Markdown -> Sections -> WhiteboardSteps",
    "   - Reference `apps/client/src/shared/task-plan.ts` and `scripts/build-icons.mjs`",
    "2. Native bridge: sync layout tokens with `crates/core/src/layout.rs` and `apps/client/src/next/pages/tasks/task-whiteboard-view.tsx`",
    "   - 数据流：任务描述 → 白板步骤 → SVG 视图",
    "",
    "## 已决定 / Decided",
    "- Do not push directly to main or modify `packages/core`",
    "- 禁止引入外部绘图库",
    "- Careful: keep SVG data URIs compatible with nsh Image",
    "- Use deterministic seeded math for sketch geometry",
    "",
    "## 验收标准 / Acceptance criteria",
    "- [x] Unit tests pass in `apps/client/src/shared/task-whiteboard.test.ts`",
    "- [ ] Client typecheck passes cleanly",
  ].join("\n");

  const model = parseTaskWhiteboard({
    title: "Task whiteboard parser",
    description,
    status: "in_progress",
  });

  expect(model.hasStructuredContent).toBe(true);
  expect(model.title).toBe("Task whiteboard parser");
  expect(model.status).toBe("in_progress");

  // Guardrails tone classification
  expect(model.guardrails).toEqual([
    {
      text: "Do not push directly to main or modify packages/core",
      tone: "no",
    },
    { text: "禁止引入外部绘图库", tone: "no" },
    {
      text: "Careful: keep SVG data URIs compatible with nsh Image",
      tone: "warn",
    },
    { text: "Use deterministic seeded math for sketch geometry", tone: "ok" },
  ]);

  // 2 numbered goal steps + 1 acceptance convergence step
  expect(model.steps.length).toBe(3);

  const step1 = model.steps[0]!;
  expect(step1.id).toBe("step-1");
  expect(step1.title).toBe("Parser module");
  expect(step1.files).toEqual([
    "apps/client/src/shared/task-whiteboard.ts",
    "apps/client/src/shared/task-plan.ts",
    "scripts/build-icons.mjs",
  ]);
  expect(step1.flowNodes).toEqual(["Markdown", "Sections", "WhiteboardSteps"]);
  expect(step1.checks.length).toBe(2);

  const step2 = model.steps[1]!;
  expect(step2.id).toBe("step-2");
  expect(step2.title).toBe("Native bridge");
  expect(step2.files).toEqual([
    "crates/core/src/layout.rs",
    "apps/client/src/next/pages/tasks/task-whiteboard-view.tsx",
  ]);
  expect(step2.flowNodes).toEqual(["任务描述", "白板步骤", "SVG 视图"]);

  const acceptance = model.steps[2]!;
  expect(acceptance.tone).toBe("green");
  expect(acceptance.files).toEqual([
    "apps/client/src/shared/task-whiteboard.test.ts",
  ]);
  expect(acceptance.checks).toEqual([
    {
      text: "Unit tests pass in apps/client/src/shared/task-whiteboard.test.ts",
      done: true,
    },
    { text: "Client typecheck passes cleanly", done: false },
  ]);
});

test("parseTaskWhiteboard handles standalone checklist descriptions", () => {
  const model = parseTaskWhiteboard({
    title: "Release checklist",
    description: [
      "- [x] Bump version in `package.json`",
      "- [X] Update changelog",
      "- [ ] Tag release build",
    ].join("\n"),
  });

  expect(model.hasStructuredContent).toBe(true);
  expect(model.guardrails).toEqual([]);
  expect(model.steps.length).toBe(1);
  expect(model.steps[0]!.checks).toEqual([
    { text: "Bump version in package.json", done: true },
    { text: "Update changelog", done: true },
    { text: "Tag release build", done: false },
  ]);
  expect(model.steps[0]!.files).toEqual(["package.json"]);
  expect(model.steps[0]!.caption).toBe("2/3 completed");
});

test("parseTaskWhiteboard parses an explicit fenced whiteboard JSON block", () => {
  const description = [
    "## 约束",
    "- 不要修改现有路由",
    "",
    "```whiteboard",
    JSON.stringify(
      {
        steps: [
          {
            id: "ingest",
            title: "Ingest Task",
            caption:
              "Read Markdown from `task-whiteboard.ts` and split sections",
            tone: "blue",
            nodes: [
              { id: "md", label: "Markdown" },
              { id: "ast", label: "Sections" },
            ],
            edges: [{ from: "md", to: "ast", label: "split" }],
            checks: [{ text: "Handles Chinese headings", done: true }],
          },
          {
            caption: "Render SVG sketch boxes onto the canvas",
            nodes: ["Model", "SVG URI", "Canvas"],
            edges: [
              { from: "Model", to: "SVG URI" },
              { from: "SVG URI", to: "Canvas" },
            ],
          },
        ],
      },
      null,
      2,
    ),
    "```",
  ].join("\n");

  const model = parseTaskWhiteboard({
    title: "Explicit script task",
    description,
  });

  expect(model.hasStructuredContent).toBe(true);
  expect(model.guardrails).toEqual([{ text: "不要修改现有路由", tone: "no" }]);
  expect(model.steps.length).toBe(2);

  expect(model.steps[0]).toEqual({
    id: "ingest",
    title: "Ingest Task",
    caption: "Read Markdown from task-whiteboard.ts and split sections",
    tone: "blue",
    files: ["task-whiteboard.ts"],
    checks: [{ text: "Handles Chinese headings", done: true }],
    flowNodes: ["Markdown", "Sections"],
  });

  expect(model.steps[1]).toEqual({
    id: "step-2",
    title: "Model",
    caption: "Render SVG sketch boxes onto the canvas",
    tone: "violet",
    files: [],
    checks: [],
    flowNodes: ["Model", "SVG URI", "Canvas"],
  });

  expect(model.explicitEdges).toEqual([
    [{ from: "md", to: "ast", label: "split" }],
    [
      { from: "Model", to: "SVG URI" },
      { from: "SVG URI", to: "Canvas" },
    ],
  ]);
});

test("parseTaskWhiteboard falls back gracefully on plain unstructured descriptions", () => {
  const plain = parseTaskWhiteboard({
    title: "Fix button spacing",
    description:
      "Adjust the primary button padding on narrow screens so it aligns with the header.",
  });

  expect(plain.hasStructuredContent).toBe(false);
  expect(plain.guardrails).toEqual([]);
  expect(plain.steps.length).toBe(1);
  expect(plain.steps[0]!.title).toBe("Fix button spacing");
  expect(plain.steps[0]!.caption).toBe(
    "Adjust the primary button padding on narrow screens so it aligns with the header.",
  );

  const empty = parseTaskWhiteboard({
    title: "Quick note",
    description: "   ",
  });
  expect(empty.hasStructuredContent).toBe(false);
  expect(empty.steps.length).toBe(1);
  expect(empty.steps[0]!.title).toBe("Quick note");
});

test("sketchBoxPath and sketchArrowPath are deterministic and vary by seed", () => {
  const boxA1 = sketchBoxPath(10, 20, 120, 60, 7);
  const boxA2 = sketchBoxPath(10, 20, 120, 60, 7);
  const boxB = sketchBoxPath(10, 20, 120, 60, 42);

  expect(boxA1).toBe(boxA2);
  expect(boxA1).not.toBe(boxB);
  expect(boxA1.startsWith("M ")).toBe(true);
  expect(boxA1.endsWith(" Z")).toBe(true);
  expect(boxA1.split(" Q ").length).toBe(5);

  const arrowA1 = sketchArrowPath(10, 40, 140, 40, 3);
  const arrowA2 = sketchArrowPath(10, 40, 140, 40, 3);
  const arrowB = sketchArrowPath(10, 40, 140, 40, 19);

  expect(arrowA1).toEqual(arrowA2);
  expect(arrowA1.line).not.toBe(arrowB.line);
  expect(arrowA1.line.startsWith("M 10 40 Q ")).toBe(true);
  expect(arrowA1.line.endsWith(" 140 40")).toBe(true);
  expect(arrowA1.head).toContain("L 140 40 L ");
});

test("buildWhiteboardSvgUri produces valid nsh-compatible data URI and escapes XML", () => {
  const canvasW = 320;
  const canvasH = 180;
  const dotColor = "#ffffff";
  const dotSpacing = 16;
  const dotOpacity = 0.12;
  const uri = buildWhiteboardSvgUri({
    width: canvasW,
    height: canvasH,
    background: "#1b1b22",
    grid: { color: dotColor, spacing: dotSpacing, opacity: dotOpacity },
    boxes: [
      {
        x: 16,
        y: 24,
        w: 110,
        h: 54,
        fill: "#262632",
        stroke: "#60a5fa",
        dashed: true,
        seed: 2,
      },
    ],
    arrows: [
      {
        x1: 126,
        y1: 51,
        x2: 190,
        y2: 51,
        stroke: "#34d399",
        seed: 5,
      },
    ],
    texts: [
      {
        x: 71,
        y: 55,
        text: "A & B <test>",
        fill: "#f4f4f5",
        anchor: "middle",
      },
    ],
  });

  expect(uri.startsWith("data:image/svg+xml;utf8,")).toBe(true);
  const decoded = decodeURIComponent(
    uri.slice("data:image/svg+xml;utf8,".length),
  );
  expect(decoded).toContain('viewBox="0 0 320 180"');
  expect(decoded).toContain('stroke-dasharray="5 4"');
  expect(decoded).toContain("A &amp; B &lt;test&gt;");
  expect(decoded).not.toContain("<test>");
});

test("hasWhiteboardFence and parseWhiteboardContent support surface-agnostic chat integration", () => {
  const plain = "Just a normal chat reply with no fence.";
  expect(hasWhiteboardFence(plain)).toBe(false);

  const fenced = [
    "Here is the flow:",
    "```whiteboard",
    JSON.stringify({
      steps: [
        { title: "Step A", caption: "First step", nodes: ["Input", "Lock"] },
      ],
    }),
    "```",
  ].join("\n");

  expect(hasWhiteboardFence(fenced)).toBe(true);
  const model = parseWhiteboardContent({ markdown: fenced });
  expect(model.hasStructuredContent).toBe(true);
  expect(model.steps).toHaveLength(1);
  expect(model.steps[0]?.flowNodes).toEqual(["Input", "Lock"]);
});

test("declarative scene-step script replays add, update, arrow, point, and send across steps", () => {
  const nodeW = 220;
  const nodeH = 110;
  const gridHex = "#6c6c78";
  const md = [
    "```whiteboard",
    JSON.stringify({
      title: "IME Guard Flow",
      steps: [
        {
          say: "Input starts composing.",
          do: [
            {
              add: [
                {
                  id: "a",
                  type: "rectangle",
                  x: 100,
                  y: 240,
                  width: nodeW,
                  height: nodeH,
                  label: "Input",
                  color: "blue",
                },
                {
                  id: "b",
                  type: "ellipse",
                  x: 860,
                  y: 240,
                  width: nodeW,
                  height: nodeH,
                  label: "Runtime",
                  color: "green",
                },
              ],
            },
          ],
        },
        {
          say: "Live patch is locked until composition ends.",
          do: [
            {
              add: {
                id: "link",
                type: "arrow",
                from: "a",
                to: "b",
                label: "isComposing",
              },
            },
            { update: { id: "b", label: "Locked" } },
            { point: "b", send: "link" },
          ],
        },
      ],
    }),
    "```",
  ].join("\n");

  const model = parseWhiteboardContent({ markdown: md });
  expect(model.hasStructuredContent).toBe(true);
  expect(model.sceneScript).toBeDefined();
  expect(model.steps).toHaveLength(2);

  const theme = {
    background: "#1b1b22",
    gridColor: gridHex,
    ink: "#f4f4f6",
    muted: "#9a9aa6",
    cardBg: "#17171b",
    blue: "#65b7f0",
    green: "#52bb81",
    amber: "#f5b841",
    red: "#f87171",
    violet: "#a78bfa",
    isDark: true,
  };

  const step0 = decodeURIComponent(
    renderWhiteboardSceneSvgUri(model.sceneScript!, 0, theme),
  );
  expect(step0).toContain("Input");
  expect(step0).toContain("Runtime");
  expect(step0).not.toContain("Locked");

  const step1 = decodeURIComponent(
    renderWhiteboardSceneSvgUri(model.sceneScript!, 1, theme),
  );
  expect(step1).toContain("Locked");
  expect(step1).toContain("isComposing");
});

test("parseInlineWhiteboard summarizes long structured agent delivery comments and ignores short replies", () => {
  expect(parseInlineWhiteboard("Fixed! Ready for review.")).toBeNull();
  expect(parseInlineWhiteboard("已完成修复，请看下效果。")).toBeNull();

  const deliveryReport = [
    "已完成 weapp-container 本地修复与验证（分支 fix/flower-gift-compat，本地提交 91acfe2，未执行 git push，未改动 flower-gift 业务代码）。",
    "",
    "**交付物与改动文件**",
    "- 中文 IME 组字保护与光标防抖：",
    "  - examples/hosts/web-wasm/dom-browser-candidate.mjs: 监听 compositionstart/compositionend，组字期间暂缓派发 input。",
    "  - examples/hosts/web-wasm/dom-live-patch.mjs: 组字期间跳过 element.value 回写，compositionend 后恢复同步。",
    "  - scripts/dom-presenter.test.ts: 新增中文 IME 组字防抖单测。",
    '- open-type="share" 模拟分享卡片反馈：',
    "  - crates/container-simulator/src/dev_share.rs: 记录 wx.shareAppMessage 并在预览端弹出轻量模拟分享卡片。",
  ].join("\n");

  const model = parseInlineWhiteboard(deliveryReport);
  expect(model).not.toBeNull();
  expect(model!.steps.length).toBeGreaterThanOrEqual(2);
  expect(
    model!.steps.some((s) =>
      s.files.some((f) => f.includes("dom-browser-candidate.mjs")),
    ),
  ).toBe(true);
  expect(
    model!.guardrails.some(
      (g) => g.tone === "no" && g.text.includes("未执行 git push"),
    ),
  ).toBe(true);
});
