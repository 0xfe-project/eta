import type { SkillTarget } from "@eta/client-contracts";
import { computed, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  colors,
  focusRing,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { Modal, NextStatusBanner, NextText, SegControl } from "../../ui";
import {
  buildSkillMarkdown,
  isValidSkillSlug,
  skillSlug,
} from "./skill-helpers";

const modalWidth = 432;
const descMinHeight = 72;

export function SkillCreateModal(props: {
  initialScope: "personal" | "project";
  personalTarget?: SkillTarget;
  personalRoot?: string;
  projectTarget?: SkillTarget;
  projectRoot?: string;
  onCreated: (
    target: SkillTarget,
    path: string,
    scope: "personal" | "project",
  ) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const type = textFaces();

  const scope = signal<"personal" | "project">(
    props.initialScope === "project" && props.projectTarget
      ? "project"
      : props.personalTarget
        ? "personal"
        : "project",
  );
  const name = signal("");
  const description = signal("");
  const busy = signal(false);
  const error = signal<string | undefined>(undefined);

  const activeTarget = () =>
    scope() === "project" ? props.projectTarget : props.personalTarget;
  const activeRoot = () =>
    scope() === "project"
      ? props.projectRoot || ".agents/skills"
      : props.personalRoot || "~/.agents/skills";

  const slug = computed(() => skillSlug(name()));
  const valid = computed(
    () =>
      Boolean(activeTarget()) &&
      isValidSkillSlug(slug()) &&
      description().trim().length > 0,
  );
  const previewPath = computed(() => {
    const s = slug() || "<name>";
    return `${activeRoot()}/${s}/SKILL.md`;
  });

  const scopeOptions = () => {
    const opts: {
      value: "personal" | "project";
      label: string;
      disabled?: boolean;
    }[] = [];
    if (props.personalTarget) {
      opts.push({ value: "personal", label: uiText("personal") });
    }
    if (props.projectTarget) {
      opts.push({ value: "project", label: uiText("project2") });
    }
    return opts;
  };

  async function submit() {
    if (!valid() || busy()) return;
    const target = activeTarget();
    if (!target) return;
    busy.set(true);
    error.set(undefined);
    try {
      const text = buildSkillMarkdown({
        name: slug(),
        description: description().trim(),
        body: `# ${slug()}\n\n${description().trim()}\n`,
      });
      const reply = await host.call<{
        target: SkillTarget;
        result: { path: string; version: string; diagnostics: string[] };
      }>("skills", "create", {
        target,
        input: { skill: slug(), text },
      });
      props.onCreated(reply.target, reply.result.path, scope());
      props.onClose();
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      testID="next-skill-create-modal"
      title={uiText("skillNewTitle")}
      width={modalWidth}
      dismissible={!busy()}
      onClose={props.onClose}
      footer={
        <View
          style={{
            ...row,
            justifyContent: "flex-end",
            gap: space[8],
            width: "100%",
          }}
        >
          <View
            role="button"
            focusable
            accessibilityLabel={uiText("skillCancel")}
            onPress={() => {
              if (!busy()) props.onClose();
            }}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              cursor: busy() ? "default" : "pointer",
              opacity: busy() ? opacity.disabled : 1,
            }}
          >
            <NextText variant="small" tone="muted" weight={weight.medium}>
              {uiText("skillCancel")}
            </NextText>
          </View>
          <View
            testID="next-skill-create-submit"
            role="button"
            focusable={valid() && !busy()}
            disabled={!valid() || busy()}
            accessibilityLabel={uiText("skillNewCreate")}
            onPress={() => void submit()}
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              alignItems: "center",
              justifyContent: "center",
              opacity: valid() && !busy() ? 1 : opacity.disabled,
              cursor: valid() && !busy() ? "pointer" : "default",
            }}
          >
            <NextText
              variant="small"
              weight={weight.strong}
              style={{ color: c().buttonInk }}
            >
              {uiText("skillNewCreate")}
            </NextText>
          </View>
        </View>
      }
    >
      <View style={{ gap: space[16] }}>
        <If when={scopeOptions().length > 1}>
          <SegControl
            testID="next-skill-create-scope"
            value={scope()}
            options={scopeOptions()}
            onChange={scope.set}
          />
        </If>

        <View style={{ gap: space[4] }}>
          <NextText variant="caption" weight={weight.medium} tone="mutedInk">
            {uiText("skillNewNameLabel")}
          </NextText>
          <View
            style={{
              height: control.md,
              paddingHorizontal: space[8],
              borderRadius: radius.lg,
              ...el().cardStyle,
              justifyContent: "center",
            }}
          >
            <Input
              testID="next-skill-create-name"
              accessibilityLabel={uiText("skillNewNameLabel")}
              placeholder={uiText("skillNewNamePlaceholder")}
              value={name()}
              onChange={({ value }) => {
                name.set(value);
                error.set(undefined);
              }}
              style={{
                ...textStyle(type("small")),
                fontFamily: nextMonoFont,
                color: c().ink,
                placeholderColor: c().faint,
                caretColor: c().ink,
              }}
            />
          </View>
          <If when={name().trim().length > 0 && !isValidSkillSlug(slug())}>
            <NextText variant="caption" style={{ color: c().warning }}>
              {uiText("skillNewNameInvalid")}
            </NextText>
          </If>
        </View>

        <View style={{ gap: space[4] }}>
          <NextText variant="caption" weight={weight.medium} tone="mutedInk">
            {uiText("skillNewDescLabel")}
          </NextText>
          <View
            style={{
              minHeight: descMinHeight,
              paddingHorizontal: space[8],
              paddingVertical: space[8],
              borderRadius: radius.lg,
              ...el().cardStyle,
            }}
          >
            <Input
              testID="next-skill-create-desc"
              multiline
              accessibilityLabel={uiText("skillNewDescLabel")}
              placeholder={uiText("skillNewDescPlaceholder")}
              value={description()}
              onChange={({ value }) => {
                description.set(value);
                error.set(undefined);
              }}
              style={{
                ...textStyle(type("small")),
                fontFamily: nextSansFont,
                color: c().ink,
                placeholderColor: c().faint,
                caretColor: c().ink,
                minHeight: descMinHeight - space[16],
              }}
            />
          </View>
        </View>

        <View
          style={{
            paddingHorizontal: space[12],
            paddingVertical: space[8],
            borderRadius: radius.md,
            backgroundColor: el().recessed,
            borderWidth: border.hair,
            borderColor: el().isDark ? el().surfaceBorder : c().border,
          }}
        >
          <NextText variant="caption" tone="faint" mono lines={1}>
            {uiText("skillNewCreatesPreview", { path: previewPath() })}
          </NextText>
        </View>

        <If when={error()}>
          <NextStatusBanner tone="danger" title={error()!} />
        </If>
      </View>
    </Modal>
  );
}
