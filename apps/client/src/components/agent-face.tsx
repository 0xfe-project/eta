import type { LifecycleStateId } from "../shared/etavatar";
import { View } from "nsh";
import { EtavatarFace } from "../app/etavatar-face";
import { Host } from "../services/host";
import { resolveAgentAvatarSeed } from "../shared/etavatar";
import { densityDefaults } from "./theme";

/**
 * The agent's face, drawn from its avatar seed, or from its id when it never drew one, so a rename
 * keeps it; the web and the phone app draw the same seed. `seed` draws that face instead: the
 * editor's, while a draw passes over faces or a new one is being saved.
 */
export function AgentFace(props: {
  id?: string | null;
  seed?: string;
  size?: number;
  frozen?: boolean;
  compact?: boolean;
  state?: LifecycleStateId;
  testID?: string;
}) {
  const host = Host();
  const density = densityDefaults();
  const size = () => props.size ?? density().avatar;
  const seed = () => resolveAgentAvatarSeed(host, props.id, props.seed);
  return (
    <EtavatarFace
      testID={props.testID}
      seed={seed()}
      size={size()}
      frozen={props.frozen ?? true}
      compact={props.compact}
      state={props.state}
    />
  );
}

/**
 * The user's own face ("Me"): the design's grey disc with two dark eyes, the
 * same in both themes. The routine report's feedback thread draws it.
 * @public
 */
export function UserFace(props: { size?: number }) {
  const size = () => props.size ?? 20;
  const eye = (left: number) => ({
    position: "absolute" as const,
    left: size() * left,
    top: size() * 0.4,
    width: Math.max(1, Math.round(size() * 0.12)),
    height: Math.max(1, Math.round(size() * 0.2)),
    // design-value: the drawn face's own ink, the same in both themes
    backgroundColor: "#2b2b2b",
  });
  return (
    <View
      accessibilityElementsHidden
      style={{
        width: size(),
        height: size(),
        borderRadius: size() / 2,
        // design-value: the drawn face's own skin, the same in both themes
        backgroundColor: "#b8b8b8",
        flexShrink: 0,
      }}
    >
      <View style={eye(0.3)} />
      <View style={eye(0.58)} />
    </View>
  );
}
