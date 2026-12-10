import type { Page } from "../../shared/routes";
import { signal, View } from "nsh";
import { useText } from "../../i18n";
import { useHost } from "../../services/host";
import { colors, focusRing, grow, isDarkCanvas, row } from "../../shared/theme";
import { nextShadow, radius, space, weight } from "../../shared/tokens";
import {
  FlatRow,
  KubaiIcon,
  Modal,
  NextScroll,
  NextText,
  SegControl,
  TaskGlyph,
  TonalCard,
  WinkfoldAvatar,
} from "../ui";

// design-value: concept v73 .chat-col max-width is 780px
const slotMaxWidth = 780;
// design-value: concept v73 .wf-av-sm is 20px
const previewAvatarSize = 20;

export function RouteSlot(props: { page: Page; title: string }) {
  const c = colors();
  const text = useText();
  const host = useHost();
  const filterTab = signal<"all" | "active" | "review">("all");
  const infoModalOpen = signal(false);
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  return (
    <View style={grow}>
      <NextScroll style={grow} scrollbar={false}>
        <View
          style={{
            paddingHorizontal: space[24],
            paddingVertical: space[16],
            gap: space[16],
            maxWidth: slotMaxWidth,
            width: "100%",
          }}
        >
          <TonalCard variant="surface">
            <NextText variant="body" weight={weight.strong}>
              {props.title}
            </NextText>
            <NextText variant="small" tone="muted">
              {text("nextPhaseSlotHint")}
            </NextText>
          </TonalCard>

          <View
            style={{ ...row, justifyContent: "space-between", gap: space[8] }}
          >
            <SegControl
              testID="next-filter-seg"
              value={filterTab()}
              options={[
                { value: "all", label: "All", meta: host.tasks().length },
                { value: "active", label: "Active", dotColor: c().green },
                { value: "review", label: "Review", dotColor: c().blue },
              ]}
              onChange={filterTab.set}
            />
            <View
              testID="next-open-modal-btn"
              role="button"
              accessibilityLabel="Modal"
              onPress={() => infoModalOpen.set(true)}
              hoverStyle={{ backgroundColor: c().surface }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                paddingVertical: space[4],
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().canvas,
                boxShadow: [...shadowSet().btn],
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="artifact" sm />
              <NextText variant="small" weight={weight.medium}>
                Modal
              </NextText>
            </View>
          </View>

          <TonalCard
            variant="surface"
            style={{ padding: space[8], gap: space[4] }}
          >
            <FlatRow
              active={filterTab() === "all"}
              leading={<TaskGlyph status="in_progress" />}
              trailing={<WinkfoldAvatar seed="neon" size={previewAvatarSize} />}
              onPress={() => filterTab.set("all")}
            >
              <NextText variant="small" weight={weight.medium}>
                Phase 0 · Architecture & Core Primitives
              </NextText>
            </FlatRow>
            <FlatRow
              active={filterTab() === "review"}
              leading={<TaskGlyph status="in_review" />}
              trailing={<WinkfoldAvatar seed="gold" size={previewAvatarSize} />}
              onPress={() => filterTab.set("review")}
            >
              <NextText variant="small" weight={weight.medium}>
                Kubai Icons + Winkfold Bloom + Swiss Tonal Tokens
              </NextText>
            </FlatRow>
            <FlatRow
              active={filterTab() === "active"}
              leading={<TaskGlyph status="done" />}
              trailing={
                <WinkfoldAvatar seed="hydrogen" size={previewAvatarSize} />
              }
              onPress={() => filterTab.set("active")}
            >
              <NextText variant="small" weight={weight.medium}>
                Desktop-only Routing & Boundary Enforcement
              </NextText>
            </FlatRow>
          </TonalCard>
        </View>
      </NextScroll>

      <If when={infoModalOpen()}>
        <Modal
          testID="next-primitives-modal"
          title={props.title}
          subtitle={`next/${props.page}`}
          onClose={() => infoModalOpen.set(false)}
          footer={
            <View style={{ ...row, justifyContent: "flex-end", flex: 1 }}>
              <View
                role="button"
                accessibilityLabel={text("close")}
                onPress={() => infoModalOpen.set(false)}
                style={{
                  paddingVertical: space[4],
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="small"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {text("close")}
                </NextText>
              </View>
            </View>
          }
        >
          <TonalCard variant="surface">
            <NextText variant="small" tone="mutedInk">
              {text("uiVersionHint")}
            </NextText>
          </TonalCard>
        </Modal>
      </If>
    </View>
  );
}
