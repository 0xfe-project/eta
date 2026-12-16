import type {
  CaptainIdentitySection,
  ContextReading,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import { Canvas, View } from "nsh";
import { followSession, useHost } from "../../services/host";
import { contextUsagePercent } from "../../shared/chat-helpers";
import { colors } from "../../shared/theme";

// design-value: ring box round the 26px Captain face — 26px avatar, ring 15.5 center, 2px line
const ringBoxSize = 34;
const ringRadius = 15.5;
const ringLineWidth = 2;

/**
 * The collapsed Captain card's face, ringed by how full its context is — the shared
 * context-ring rule (`CaptainContextRing` on the legacy rail), drawn in the Next
 * member-face ring's language (`members-tab.tsx`'s `ContextRingAvatar`).
 */
export function NextCaptainContextRing(props: { children: JSX.Element }) {
  const host = useHost();
  const c = colors();
  const session = () => {
    const captain = host.section<CaptainIdentitySection>("captain", "identity");
    return (
      captain?.conversation?.participants.find(
        (member) => member.agentId === captain.agentId,
      )?.sessionId ?? undefined
    );
  };
  followSession(session);
  const pct = () => {
    const id = session();
    if (!id) return null;
    const reading = host.section<ContextReading>(`sessions.${id}`, "context");
    return contextUsagePercent(reading, id);
  };
  const isWorking = () => host.captain()?.status === "working";

  return (
    <View
      testID="next-captain-context-ring"
      style={{
        width: ringBoxSize,
        height: ringBoxSize,
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        flexShrink: 0,
      }}
    >
      <Canvas
        accessibilityElementsHidden
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: ringBoxSize,
          height: ringBoxSize,
          pointerEvents: "none",
        }}
        draw={(cx) => {
          const value = pct();
          if (value === null) return;
          const pal = c();
          const centre = ringBoxSize / 2;
          const top = -Math.PI / 2;
          const turn = 2 * Math.PI;
          cx.lineWidth = ringLineWidth;
          cx.lineCap = "round";
          cx.strokeStyle = pal.selected;
          cx.beginPath();
          cx.arc(centre, centre, ringRadius, 0, turn);
          cx.stroke();
          if (value > 0) {
            cx.strokeStyle = isWorking() ? pal.blue : pal.muted;
            cx.beginPath();
            cx.arc(
              centre,
              centre,
              ringRadius,
              top,
              top + (Math.min(100, Math.max(0, value)) / 100) * turn,
            );
            cx.stroke();
          }
        }}
      />
      {props.children}
    </View>
  );
}
