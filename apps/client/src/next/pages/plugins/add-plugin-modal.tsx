import type { MarketPreview } from "@eta/client-contracts";
import { signal, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { pluginsApi } from "../../../api/domains/plugins";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import {
  messageOfError,
  parseGitPluginInput,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  nextElevation,
  nextMonoFont,
  nextShadowFor,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { Modal, NextChromeText, NextStatusBanner, NextText } from "../../ui";
import { PluginTrustPreviewBody } from "./market-preview-modal";

// design-value: prototype v2 unified Resolve -> Inspect -> Install dialog is 480px wide
const addModalWidth = 480;

export function AddPluginModal(props: {
  onClose: () => void;
  onInstalled?: (name: string) => void;
}) {
  const c = colors();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const shadowSet = () => nextShadowFor(c());

  const step = signal<"resolve" | "inspect">("resolve");
  const repo = signal("");
  const rev = signal("");
  const path = signal("");
  const preview = signal<MarketPreview | undefined>(undefined);
  const changing = createSubmitLock();
  const changes = { errorPolicy: "inline", lock: changing } as const;
  const inspect = useSubmit(pluginsApi.mutations.previewGit, changes);
  const add = useSubmit(pluginsApi.mutations.add, changes);
  const errorText = signal("");
  const installedName = signal("");

  function handleRepoInput(next: string) {
    const parsed = parseGitPluginInput(next);
    if (
      parsed &&
      (next.includes("/tree/") ||
        next.includes("/blob/") ||
        parsed.rev !== "" ||
        parsed.path !== "")
    ) {
      repo.set(parsed.repo);
      if (parsed.rev) rev.set(parsed.rev);
      if (parsed.path) path.set(parsed.path);
      return;
    }
    repo.set(next);
  }

  const fail = (failure: unknown) => errorText.set(messageOfError(failure));

  async function inspectCommit() {
    const rawRepo = repo().trim();
    if (changing.pending() || !rawRepo) return;
    const parsed = parseGitPluginInput(rawRepo);
    const resolvedRepo = parsed?.repo ?? rawRepo;
    const resolvedRev = rev().trim() || parsed?.rev || "";
    const resolvedPath = path().trim() || parsed?.path || "";
    repo.set(resolvedRepo);
    if (resolvedRev && !rev().trim()) rev.set(resolvedRev);
    if (resolvedPath && !path().trim()) path.set(resolvedPath);

    errorText.set("");
    preview.set(undefined);
    await inspect.run(
      {
        repo: resolvedRepo,
        rev: resolvedRev || undefined,
        path: resolvedPath || undefined,
      },
      {
        onSuccess: (result) => {
          preview.set(result);
          step.set("inspect");
        },
        onError: fail,
      },
    );
  }

  async function installResolved() {
    const repoValue = repo().trim();
    if (changing.pending() || !repoValue) return;
    errorText.set("");
    const shown = preview();
    await add.run(
      {
        repo: repoValue,
        rev: rev().trim() || undefined,
        path: path().trim() || undefined,
        sha: shown?.sha,
      },
      {
        onSuccess: (res) => {
          const addedName =
            res?.name || shown?.manifestName || shown?.name || "";
          const needsConfig =
            (shown?.fields ?? []).some((f) => f.required) ||
            (shown?.servers ?? []).some((s) => (s.missingEnv?.length ?? 0) > 0);
          if (addedName && needsConfig && props.onInstalled) {
            installedName.set(addedName);
          } else {
            if (addedName) props.onInstalled?.(addedName);
            props.onClose();
          }
        },
        onError: fail,
      },
    );
  }

  const inputBox = (
    testID: string,
    label: string,
    value: () => string,
    onChange: (next: string) => void,
    placeholder: string,
    autoFocus = false,
  ) => (
    <View style={{ gap: space[4] }}>
      <NextText variant="caption" tone="mutedInk" weight={weight.medium}>
        {label}
      </NextText>
      <View
        style={{
          height: control.md,
          paddingHorizontal: space[8],
          borderRadius: radius.md,
          backgroundColor: nextElevation(c()).input,
          ...(nextElevation(c()).isDark
            ? {
                borderWidth: 1,
                borderColor: nextElevation(c()).cardBorder,
              }
            : { boxShadow: [...shadowSet().btn] }),
          justifyContent: "center",
        }}
      >
        <Input
          testID={testID}
          accessibilityLabel={label}
          placeholder={placeholder}
          value={value()}
          autoFocus={autoFocus}
          onChange={({ value: next }) => onChange(next)}
          onSubmit={() => void inspectCommit()}
          style={{
            ...textStyle(type("small")),
            fontFamily: nextMonoFont,
            color: c().ink,
            placeholderColor: c().faint,
            caretColor: c().ink,
          }}
        />
      </View>
    </View>
  );

  const shortSha = () => (preview()?.sha ? preview()!.sha.slice(0, 7) : "");

  return (
    <Modal
      testID="next-add-plugin-modal"
      title={
        step() === "inspect"
          ? preview()?.manifestName ||
            preview()?.name ||
            uiText("addPluginTitle")
          : uiText("addPluginTitle")
      }
      subtitle={
        step() === "inspect" && shortSha()
          ? `${repo()
              .replace(/^https?:\/\//, "")
              .replace(/\.git$/, "")} @${shortSha()}`
          : undefined
      }
      subtitleMono
      width={addModalWidth}
      onClose={props.onClose}
      footer={
        <View
          style={{
            ...row,
            flex: 1,
            justifyContent: "space-between",
            gap: space[8],
          }}
        >
          <View style={{ ...row, gap: space[8] }}>
            <If when={step() === "inspect" && !installedName()}>
              <View
                testID="next-add-plugin-back"
                role="button"
                focusable
                accessibilityLabel={isZh() ? "返回修改地址" : "Back to source"}
                onPress={() => {
                  step.set("resolve");
                  errorText.set("");
                }}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <NextText variant="small" tone="muted" weight={weight.medium}>
                    {isZh() ? "← 修改地址" : "← Back"}
                  </NextText>
                </NextChromeText>
              </View>
            </If>
          </View>

          <View style={{ ...row, gap: space[8] }}>
            <View
              testID="next-add-plugin-cancel"
              role="button"
              focusable
              accessibilityLabel={uiText("cancel")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c())}
              style={{
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().canvas,
                boxShadow: [...shadowSet().btn],
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="small" weight={weight.medium}>
                  {installedName() ? uiText("close") : uiText("cancel")}
                </NextText>
              </NextChromeText>
            </View>

            <If when={installedName()}>
              {(addedName) => (
                <View
                  testID="next-add-plugin-configure"
                  role="button"
                  focusable
                  accessibilityLabel={isZh() ? "立即配置" : "Configure now"}
                  onPress={() => {
                    props.onInstalled?.(addedName());
                    props.onClose();
                  }}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <NextText
                      variant="small"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      {isZh() ? "立即配置 →" : "Configure now →"}
                    </NextText>
                  </NextChromeText>
                </View>
              )}
            </If>

            <If when={!installedName() && step() === "resolve"}>
              <View
                testID="next-add-plugin-inspect"
                role="button"
                focusable
                accessibilityLabel={isZh() ? "检查提交内容" : "Inspect commit"}
                onPress={() => void inspectCommit()}
                hoverStyle={{ opacity: opacity.muted }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  opacity:
                    changing.pending() || !repo().trim() ? opacity.disabled : 1,
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {changing.pending()
                      ? isZh()
                        ? "正在解析…"
                        : "Resolving…"
                      : isZh()
                        ? "检查提交 →"
                        : "Inspect commit →"}
                  </NextText>
                </NextChromeText>
              </View>
            </If>

            <If when={!installedName() && step() === "inspect"}>
              <View
                testID="next-add-plugin-submit"
                role="button"
                focusable
                accessibilityLabel={uiText("addPluginSubmit")}
                onPress={() => void installResolved()}
                hoverStyle={{ opacity: opacity.muted }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  opacity: changing.pending() ? opacity.disabled : 1,
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {shortSha()
                      ? `${uiText("marketInstall")} @ ${shortSha()}`
                      : uiText("addPluginSubmit")}
                  </NextText>
                </NextChromeText>
              </View>
            </If>
          </View>
        </View>
      }
    >
      <View style={{ gap: space[12] }}>
        <If when={installedName()}>
          <NextStatusBanner
            tone="success"
            compact
            message={
              isZh()
                ? `已安装 ${installedName()}。该插件包含必填配置或环境变量，点击“立即配置”完成设置。`
                : `Installed ${installedName()}. Required credentials or server env vars still need setup.`
            }
          />
        </If>

        <If when={step() === "resolve"}>
          <View style={{ gap: space[12] }}>
            <NextText variant="small" tone="muted">
              {isZh()
                ? "粘贴 GitHub 仓库地址（支持 owner/repo 或 /tree/<分支>/<子目录>），安装前将先拉取并展示将要运行的 MCP 服务与凭据。"
                : "Paste a Git URL, owner/repo, or GitHub /tree/<rev>/<path> link. We inspect the resolved commit before installing."}
            </NextText>
            {inputBox(
              "next-add-plugin-repo",
              uiText("repository"),
              repo,
              handleRepoInput,
              "https://github.com/org/repo/tree/main/plugins/my-plugin",
              true,
            )}
            <View
              style={{
                ...(isPhone() ? { flexDirection: "column" } : row),
                gap: space[8],
                alignItems: "stretch",
              }}
            >
              <View style={{ flex: isPhone() ? undefined : 1, minWidth: 0 }}>
                {inputBox(
                  "next-add-plugin-rev",
                  uiText("branchTagOrCommit"),
                  rev,
                  rev.set,
                  "main",
                )}
              </View>
              <View style={{ flex: isPhone() ? undefined : 1, minWidth: 0 }}>
                {inputBox(
                  "next-add-plugin-path",
                  uiText("directoryInTheRepositoryOptional"),
                  path,
                  path.set,
                  "plugins/my-plugin",
                )}
              </View>
            </View>
          </View>
        </If>

        <If when={step() === "inspect"}>
          <PluginTrustPreviewBody
            name={preview()?.name ?? repo()}
            version={preview()?.version}
            sourceLabel="Git"
            description={preview()?.description ?? ""}
            repo={repo()}
            path={path()}
            preview={preview()}
            loading={false}
            error=""
          />
        </If>

        <If when={errorText()}>
          <NextStatusBanner
            tone="danger"
            role="alert"
            compact
            message={errorText()}
          />
        </If>
      </View>
    </Modal>
  );
}
