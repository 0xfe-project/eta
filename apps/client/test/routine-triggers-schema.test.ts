import { expect, test } from "nsh/test";
import { createLanguagePreference } from "../src/i18n";
import {
  isLoopbackWebhookUrl,
  providerLabel,
  webhookCurlCommand,
  webhookFullUrl,
} from "../src/pages/routines/schedule";
import {
  buildTriggerConfigPayload,
  enumSelectionValue,
  initialTriggerConfigState,
  parseTriggerConfigSchema,
  validateTriggerField,
} from "../src/pages/routines/trigger-config";
import {
  sourceText,
  triggerDescriptionText,
  triggerNameText,
} from "../src/pages/routines/trigger-text";

const language = createLanguagePreference();

test("parseTriggerConfigSchema handles types, required, defaults, and deprecated fields", () => {
  const schema: Record<string, unknown> = {
    type: "object",
    required: ["owner", "count"],
    properties: {
      owner: {
        type: "string",
        title: "Owner",
        minLength: 2,
      },
      count: {
        type: "integer",
        minimum: 1,
        maximum: 100,
        default: 10,
      },
      threshold: {
        type: "number",
        exclusiveMinimum: 0,
      },
      include_bots: {
        type: "boolean",
        default: true,
      },
      branch_mode: {
        type: "string",
        enum: ["all", "default"],
        default: "all",
      },
      priority: {
        oneOf: [
          { const: 1, title: "High" },
          { const: 2, title: "Normal" },
        ],
      },
      labels: {
        type: "array",
        items: { type: "string" },
      },
      legacy_skip: {
        type: "string",
        deprecated: true,
      },
      legacy_kept: {
        type: "string",
        deprecated: true,
      },
    },
  };

  const createdFields = parseTriggerConfigSchema(
    "composio",
    "GITHUB_COMMIT_EVENT",
    schema,
  );
  expect(createdFields.map((field) => field.key)).toEqual([
    "owner",
    "count",
    "threshold",
    "include_bots",
    "branch_mode",
    "priority",
    "labels",
  ]);
  expect(createdFields.find((f) => f.key === "owner")?.required).toBe(true);
  expect(createdFields.find((f) => f.key === "count")?.kind).toBe("integer");
  expect(createdFields.find((f) => f.key === "threshold")?.kind).toBe("number");
  expect(createdFields.find((f) => f.key === "include_bots")?.kind).toBe(
    "boolean",
  );
  expect(createdFields.find((f) => f.key === "branch_mode")?.kind).toBe("enum");
  expect(createdFields.find((f) => f.key === "priority")?.options).toHaveLength(
    2,
  );
  expect(createdFields.find((f) => f.key === "labels")?.kind).toBe("array");

  // Deprecated fields with an existing saved value are retained and marked deprecated.
  const editedFields = parseTriggerConfigSchema(
    "composio",
    "GITHUB_COMMIT_EVENT",
    schema,
    {
      owner: "octocat",
      legacy_kept: "saved-token",
    },
  );
  const kept = editedFields.find((field) => field.key === "legacy_kept");
  expect(kept).toBeDefined();
  expect(kept?.deprecated).toBe(true);
  expect(kept?.required).toBe(false);
  expect(editedFields.some((f) => f.key === "legacy_skip")).toBe(false);
});

test("initialTriggerConfigState applies defaults without overwriting saved values", () => {
  const fields = parseTriggerConfigSchema("composio", "GITHUB_COMMIT_EVENT", {
    type: "object",
    required: ["enabled"],
    properties: {
      owner: { type: "string", default: "default-org" },
      count: { type: "integer", default: 5 },
      enabled: { type: "boolean" },
    },
  });

  const fresh = initialTriggerConfigState(fields);
  expect(fresh.config).toEqual({
    owner: "default-org",
    count: 5,
    enabled: false,
  });
  expect(fresh.drafts).toEqual({ count: "5" });

  const edited = initialTriggerConfigState(fields, {
    owner: "custom-org",
    count: 25,
    enabled: true,
  });
  expect(edited.config).toEqual({
    owner: "custom-org",
    count: 25,
    enabled: true,
  });
  expect(edited.drafts).toEqual({ count: "25" });
});

test("validateTriggerField and buildTriggerConfigPayload enforce schema constraints", () => {
  language.set("en");
  const fields = parseTriggerConfigSchema("composio", "GITHUB_COMMIT_EVENT", {
    type: "object",
    required: ["owner", "count"],
    properties: {
      owner: { type: "string", minLength: 2, pattern: "^[a-z0-9-]+$" },
      count: { type: "integer", minimum: 1, maximum: 50 },
      ratio: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1 },
      mode: { type: "string", enum: ["fast", "full"] },
      tags: { type: "array", items: { type: "string" } },
    },
  });

  const owner = fields[0]!;
  const count = fields[1]!;
  const ratio = fields[2]!;
  const mode = fields[3]!;
  const tags = fields[4]!;

  expect(validateTriggerField(owner, {}, {})).toBe("Enter a value.");
  expect(validateTriggerField(owner, { owner: "a" }, {})).toBe(
    "Minimum 2 characters",
  );
  expect(validateTriggerField(owner, { owner: "Bad!" }, {})).toBe(
    "Format does not match requirements.",
  );
  expect(validateTriggerField(owner, { owner: "eta-org" }, {})).toBeUndefined();

  expect(validateTriggerField(count, {}, { count: "1.5" })).toBe(
    "Enter a whole number.",
  );
  expect(validateTriggerField(count, {}, { count: "0" })).toBe("Minimum 1");
  expect(validateTriggerField(count, {}, { count: "51" })).toBe("Maximum 50");
  expect(validateTriggerField(count, {}, { count: "12" })).toBeUndefined();

  expect(validateTriggerField(ratio, {}, { ratio: "0" })).toBe(
    "Must be greater than 0",
  );
  expect(validateTriggerField(ratio, {}, { ratio: "1" })).toBe(
    "Must be less than 1",
  );
  expect(validateTriggerField(ratio, {}, { ratio: "0.5" })).toBeUndefined();

  expect(enumSelectionValue(mode, "full")).toBe("opt:1");
  expect(validateTriggerField(mode, { mode: "full" }, {})).toBeUndefined();
  expect(validateTriggerField(mode, { mode: "retired" }, {})).toBe(
    "Select from the allowed options.",
  );
  expect(validateTriggerField(tags, {}, { tags: "[invalid" })).toBe(
    "Enter valid JSON.",
  );
  expect(
    validateTriggerField(tags, {}, { tags: "bug, urgent" }),
  ).toBeUndefined();

  const payload = buildTriggerConfigPayload(
    fields,
    { owner: "eta-org", mode: "full" },
    { count: "12", ratio: "", tags: "bug, urgent" },
  );
  expect(payload).toEqual({
    owner: "eta-org",
    count: 12,
    mode: "full",
    tags: ["bug", "urgent"],
  });
});

test("providerLabel formats built-in rss and other trigger provider ids", () => {
  expect(providerLabel("rss")).toBe("RSS");
  expect(providerLabel("webhook")).toBe("Webhook");
  expect(providerLabel("web-monitor")).toBe("Web Monitor");
  expect(providerLabel("file-watch")).toBe("File Watch");
  expect(providerLabel("eta-events")).toBe("Eta Events");
  expect(providerLabel("composio")).toBe("Composio");
  expect(providerLabel("custom_hook")).toBe("Custom Hook");
});

test("validateTriggerField checks web-monitor selector/jsonPath conflict and string-valued headers", () => {
  const fields = parseTriggerConfigSchema(
    "web-monitor",
    "WEB_CONTENT_CHANGED",
    {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string", title: "URL" },
        selector: { type: "string", title: "CSS selector" },
        jsonPath: { type: "string", title: "JSON path" },
        headers: {
          type: "object",
          title: "Request headers",
          additionalProperties: { type: "string" },
        },
      },
    },
  );

  const selectorField = fields.find((f) => f.key === "selector")!;
  const jsonPathField = fields.find((f) => f.key === "jsonPath")!;
  const headersField = fields.find((f) => f.key === "headers")!;

  language.set("en");
  expect(
    validateTriggerField(
      selectorField,
      { url: "https://example.com", selector: ".price", jsonPath: "$.price" },
      {},
      "web-monitor",
    ),
  ).toBe("Specify either CSS selector or JSON path, not both.");
  expect(
    validateTriggerField(
      jsonPathField,
      { url: "https://example.com", selector: ".price" },
      {},
      "web-monitor",
    ),
  ).toBeUndefined();
  expect(
    validateTriggerField(
      headersField,
      {},
      { headers: '{"X-Num": 42}' },
      "web-monitor",
    ),
  ).toBe("All object values must be strings.");
  expect(
    validateTriggerField(
      headersField,
      {},
      { headers: '{"Accept": "application/json"}' },
      "web-monitor",
    ),
  ).toBeUndefined();

  language.set("zh");
  expect(
    validateTriggerField(
      selectorField,
      { url: "https://example.com", selector: ".price", jsonPath: "$.price" },
      {},
      "web-monitor",
    ),
  ).toBe("CSS 选择器和 JSON 路径不能同时填写。");
});

test("webhook URL, loopback detection, and curl command helpers handle all auth modes", () => {
  expect(
    webhookFullUrl(
      {
        path: "/hooks/tok123",
        publicUrl: "https://eta.example.com/hooks/tok123",
      },
      "http://127.0.0.1:4100",
    ),
  ).toBe("https://eta.example.com/hooks/tok123");
  expect(
    webhookFullUrl(
      { path: "/hooks/tok123", publicUrl: null },
      "http://127.0.0.1:4100/",
    ),
  ).toBe("http://127.0.0.1:4100/hooks/tok123");

  expect(isLoopbackWebhookUrl("http://127.0.0.1:4100/hooks/tok123")).toBe(true);
  expect(isLoopbackWebhookUrl("http://localhost:4100/hooks/tok123")).toBe(true);
  expect(isLoopbackWebhookUrl("https://eta.example.com/hooks/tok123")).toBe(
    false,
  );

  expect(
    webhookCurlCommand("https://eta.example.com/hooks/tok123", {
      authMode: "none",
      headerName: null,
    }),
  ).toBe(
    "curl -X POST 'https://eta.example.com/hooks/tok123' -H 'Content-Type: application/json' -d '{\"event\":\"test\"}'",
  );

  expect(
    webhookCurlCommand("https://eta.example.com/hooks/tok123", {
      authMode: "header",
      headerName: "Authorization",
    }),
  ).toContain("-H 'Authorization: Bearer <secret>'");

  expect(
    webhookCurlCommand("https://eta.example.com/hooks/tok123", {
      authMode: "header",
      headerName: "X-Webhook-Secret",
    }),
  ).toContain("-H 'X-Webhook-Secret: <secret>'");

  expect(
    webhookCurlCommand("https://eta.example.com/hooks/tok123", {
      authMode: "hmac-sha256",
      headerName: "X-Hub-Signature-256",
    }),
  ).toContain("-H 'X-Hub-Signature-256: sha256=<hmac-sha256>'");
});

test("validateTriggerField checks file-watch path, root rejection, glob syntax, and debounceMs", () => {
  const fields = parseTriggerConfigSchema("file-watch", "FILE_CHANGED", {
    type: "object",
    required: ["path"],
    properties: {
      path: { type: "string", title: "Watch path" },
      glob: { type: "string", title: "Include glob" },
      ignore: { type: "string", title: "Ignore glob" },
      debounceMs: {
        type: "integer",
        title: "Debounce (ms)",
        minimum: 0,
        maximum: 60000,
        default: 500,
      },
    },
  });

  const pathField = fields.find((f) => f.key === "path")!;
  const globField = fields.find((f) => f.key === "glob")!;
  const debounceField = fields.find((f) => f.key === "debounceMs")!;

  language.set("en");
  expect(
    validateTriggerField(pathField, { path: "relative/dir" }, {}, "file-watch"),
  ).toBe("Enter an absolute path or start with ~ (e.g. ~/Documents).");
  expect(validateTriggerField(pathField, { path: "/" }, {}, "file-watch")).toBe(
    "Cannot watch an entire drive or filesystem root.",
  );
  expect(
    validateTriggerField(pathField, { path: "C:\\" }, {}, "file-watch"),
  ).toBe("Cannot watch an entire drive or filesystem root.");
  expect(
    validateTriggerField(
      pathField,
      { path: "~/Documents/reports" },
      {},
      "file-watch",
    ),
  ).toBeUndefined();
  expect(
    validateTriggerField(
      pathField,
      { path: "/srv/example-docs" },
      {},
      "file-watch",
    ),
  ).toBeUndefined();
  expect(
    validateTriggerField(
      globField,
      { path: "~/docs", glob: "**/*.{md,txt" },
      {},
      "file-watch",
    ),
  ).toBe("Glob pattern has unmatched brackets or braces.");
  expect(
    validateTriggerField(
      debounceField,
      {},
      { debounceMs: "70000" },
      "file-watch",
    ),
  ).toBe("Maximum 60000");

  language.set("zh");
  expect(
    validateTriggerField(pathField, { path: "docs" }, {}, "file-watch"),
  ).toBe("请输入绝对路径或以 ~ 开头的路径（例如 ~/Documents）。");
  expect(
    validateTriggerField(pathField, { path: "D:" }, {}, "file-watch"),
  ).toBe("不能监控整个盘符或文件系统根目录。");
});

test("parseTriggerConfigSchema, validateTriggerField, and buildTriggerConfigPayload support eta-events enum arrays", () => {
  const fields = parseTriggerConfigSchema("eta-events", "task.status.changed", {
    type: "object",
    properties: {
      to: {
        type: "array",
        title: "Target statuses",
        items: {
          type: "string",
          enum: ["todo", "in_progress", "in_review", "done", "blocked"],
        },
      },
      assignee: {
        type: "string",
        title: "Assignee",
      },
    },
  });

  const toField = fields.find((f) => f.key === "to")!;
  expect(toField.kind).toBe("array");
  expect(toField.arrayOptions?.map((o) => o.raw)).toEqual([
    "todo",
    "in_progress",
    "in_review",
    "done",
    "blocked",
  ]);

  const init = initialTriggerConfigState(fields, {
    to: ["in_review", "done"],
    assignee: "forge",
  });
  expect(init.config).toEqual({
    to: ["in_review", "done"],
    assignee: "forge",
  });
  expect(init.drafts).toEqual({});

  language.set("en");
  expect(
    validateTriggerField(
      toField,
      { to: ["in_review", "done"] },
      {},
      "eta-events",
    ),
  ).toBeUndefined();
  expect(
    validateTriggerField(toField, { to: ["invalid"] }, {}, "eta-events"),
  ).toBe("Select from the allowed options.");

  language.set("zh");
  expect(
    validateTriggerField(toField, { to: ["invalid"] }, {}, "eta-events"),
  ).toBe("请从可选项中选择。");

  expect(
    buildTriggerConfigPayload(
      fields,
      { to: ["in_review", "done"], assignee: "forge" },
      {},
    ),
  ).toEqual({
    to: ["in_review", "done"],
    assignee: "forge",
  });
  expect(buildTriggerConfigPayload(fields, { to: [] }, {})).toEqual({});
});

test("eta-events group, creator, and assignee string enums with enumNames render as dropdowns, store the id, and drop the key when cleared", () => {
  const dropdown = (title: string, ids: string[], names: string[]) => ({
    type: "string",
    title,
    enum: ids,
    enumNames: names,
  });
  const fields = parseTriggerConfigSchema("eta-events", "task.status.changed", {
    type: "object",
    properties: {
      group: dropdown(
        "Source group",
        ["g-eng", "c-captain"],
        ["eng", "Captain chat"],
      ),
      creator: dropdown(
        "Creator",
        ["agent-forge", "agent-captain"],
        ["Forge", "Captain"],
      ),
      assignee: dropdown("Assignee", ["agent-forge"], ["Forge"]),
    },
  });

  expect(
    fields.map((field) => [field.key, field.kind, field.required]),
  ).toEqual([
    ["group", "enum", false],
    ["creator", "enum", false],
    ["assignee", "enum", false],
  ]);
  const group = fields.find((field) => field.key === "group")!;
  expect(group.options.map((option) => option.label)).toEqual([
    "eng",
    "Captain chat",
  ]);
  expect(group.options.map((option) => option.raw)).toEqual([
    "g-eng",
    "c-captain",
  ]);

  // Selecting an option stores its id, not the label.
  const selected = { group: group.options[1]!.raw, assignee: "agent-forge" };
  expect(enumSelectionValue(group, selected.group)).toBe("opt:1");
  expect(buildTriggerConfigPayload(fields, selected, {})).toEqual({
    group: "c-captain",
    assignee: "agent-forge",
  });

  // Clearing sets the key to undefined: it leaves the payload, and nothing is selected.
  const cleared = { ...selected, group: undefined };
  expect(enumSelectionValue(group, cleared.group)).toBeNull();
  expect(buildTriggerConfigPayload(fields, cleared, {})).toEqual({
    assignee: "agent-forge",
  });
});

const webhookSchema = {
  type: "object",
  required: ["authMode"],
  properties: {
    authMode: {
      type: "string",
      title: "Authentication",
      description: "How incoming requests are verified.",
      enum: ["none", "header", "hmac-sha256"],
      enumNames: [
        "URL token only (none)",
        "Shared secret header",
        "HMAC-SHA256 signature",
      ],
    },
    headerName: { type: "string", title: "Header name" },
  },
};

test("parseTriggerConfigSchema shows built-in provider fields in Chinese and keeps English as sent", () => {
  language.set("zh");
  const zh = parseTriggerConfigSchema(
    "webhook",
    "WEBHOOK_RECEIVED",
    webhookSchema,
  );
  expect(zh.map((field) => field.title)).toEqual(["验证方式", "请求头名称"]);
  expect(zh[0]?.description).toBe("除了地址里的密钥令牌，如何验证收到的请求。");
  expect(zh[0]?.options.map((option) => option.label)).toEqual([
    "仅地址令牌（无）",
    "共享密钥请求头",
    "HMAC-SHA256 签名",
  ]);
  expect(zh[0]?.options.map((option) => option.raw)).toEqual([
    "none",
    "header",
    "hmac-sha256",
  ]);

  language.set("en");
  const en = parseTriggerConfigSchema(
    "webhook",
    "WEBHOOK_RECEIVED",
    webhookSchema,
  );
  expect(en.map((field) => field.title)).toEqual([
    "Authentication",
    "Header name",
  ]);
  expect(en[0]?.description).toBe("How incoming requests are verified.");
  expect(en[0]?.options.map((option) => option.label)).toEqual([
    "URL token only (none)",
    "Shared secret header",
    "HMAC-SHA256 signature",
  ]);
});

test("parseTriggerConfigSchema keeps the backend text when a provider, trigger or field has no translation", () => {
  language.set("zh");
  const schema = {
    type: "object",
    properties: {
      authMode: {
        type: "string",
        title: "Authentication",
        description: "How incoming requests are verified.",
        enum: ["none", "other"],
        enumNames: ["Plain", "Other"],
      },
      unlisted: {
        type: "string",
        title: "Unlisted",
        description: "Not in the table.",
      },
    },
  };
  for (const [provider, trigger] of [
    ["composio", "WEBHOOK_RECEIVED"],
    ["webhook", "OTHER_TRIGGER"],
    ["webhook", "WEBHOOK_RECEIVED"],
  ] as const) {
    const fields = parseTriggerConfigSchema(provider, trigger, schema);
    const unlisted = fields.find((field) => field.key === "unlisted");
    expect(unlisted?.title).toBe("Unlisted");
    expect(unlisted?.description).toBe("Not in the table.");
    if (provider !== "webhook" || trigger !== "WEBHOOK_RECEIVED") {
      const authMode = fields.find((field) => field.key === "authMode");
      expect(authMode?.title).toBe("Authentication");
      expect(authMode?.options.map((option) => option.label)).toEqual([
        "Plain",
        "Other",
      ]);
    }
  }
  const known = parseTriggerConfigSchema("webhook", "WEBHOOK_RECEIVED", schema);
  // An option the table does not know keeps its enumNames text.
  expect(known[0]?.options.map((option) => option.label)).toEqual([
    "仅地址令牌（无）",
    "Other",
  ]);
  language.set("en");
});

test("eta-events fields are Chinese while group, creator and assignee options stay the backend's names", () => {
  const origin = {
    group: {
      type: "string",
      title: "Source group",
      enum: ["g1", "c1"],
      enumNames: ["Dev Group", "Captain"],
    },
    creator: {
      type: "string",
      title: "Creator",
      enum: ["a1"],
      enumNames: ["Forge"],
    },
    assignee: {
      type: "string",
      title: "Assignee",
      enum: ["a1"],
      enumNames: ["Forge"],
    },
  };
  const schema = {
    type: "object",
    properties: {
      to: {
        type: "array",
        title: "Target statuses",
        items: { type: "string", enum: ["in_review", "blocked"] },
      },
      ...origin,
    },
  };
  language.set("zh");
  const zh = parseTriggerConfigSchema(
    "eta-events",
    "task.status.changed",
    schema,
  );
  expect(zh.map((field) => field.title)).toEqual([
    "目标状态",
    "来源群聊",
    "创建者",
    "执行者",
  ]);
  expect(zh[0]?.arrayOptions?.map((option) => option.label)).toEqual([
    "待验收",
    "已阻塞",
  ]);
  expect(zh[1]?.options.map((option) => option.label)).toEqual([
    "Dev Group",
    "Captain",
  ]);
  expect(zh[2]?.options.map((option) => option.label)).toEqual(["Forge"]);
  expect(zh[3]?.options.map((option) => option.label)).toEqual(["Forge"]);

  language.set("en");
  const en = parseTriggerConfigSchema(
    "eta-events",
    "task.status.changed",
    schema,
  );
  expect(en.map((field) => field.title)).toEqual([
    "Target statuses",
    "Source group",
    "Creator",
    "Assignee",
  ]);
  expect(en[0]?.arrayOptions?.map((option) => option.label)).toEqual([
    "in_review",
    "blocked",
  ]);
});

test("providerLabel names the built-in providers in Chinese and leaves others alone", () => {
  language.set("zh");
  expect(providerLabel("web-monitor")).toBe("网页监控");
  expect(providerLabel("file-watch")).toBe("文件监听");
  expect(providerLabel("eta-events")).toBe("eta 事件");
  expect(providerLabel("webhook")).toBe("Webhook");
  expect(providerLabel("rss")).toBe("RSS");
  expect(providerLabel("composio")).toBe("Composio");
  expect(providerLabel("custom_hook")).toBe("Custom Hook");
  language.set("en");
  expect(providerLabel("web-monitor")).toBe("Web Monitor");
});

test("source, trigger name and description show in Chinese for built-in providers and keep the host's text otherwise", () => {
  language.set("zh");
  expect(sourceText("file-watch", "fs", "Local Filesystem")).toBe(
    "本地文件系统",
  );
  expect(triggerNameText("rss", "RSS_NEW_ITEM", "New feed item")).toBe(
    "新订阅条目",
  );
  expect(
    triggerDescriptionText(
      "eta-events",
      "task.run.finished",
      "Triggers when a task run ends (completed, failed, or interrupted).",
    ),
  ).toBe("任务运行结束时触发（已完成、失败或已停止）。");
  expect(sourceText("composio", "github", "GitHub")).toBe("GitHub");
  expect(sourceText("rss", "other", "Other feed")).toBe("Other feed");
  expect(
    triggerNameText("composio", "GITHUB_COMMIT_EVENT", "Commit Pushed"),
  ).toBe("Commit Pushed");
  language.set("en");
  expect(sourceText("file-watch", "fs", "Local Filesystem")).toBe(
    "Local Filesystem",
  );
  expect(triggerNameText("rss", "RSS_NEW_ITEM", "New feed item")).toBe(
    "New feed item",
  );
});
