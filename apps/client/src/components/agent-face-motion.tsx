import { EtavatarFace } from "../app/etavatar-face";
import { Host } from "../services/host";
import { resolveAgentAvatarSeed } from "../shared/etavatar";

const defaultFaceSize = 20;

/**
 * The agent's face, alive: it breathes, bobs, blinks and now and then glances aside, rendered by the
 * native Rust `etavatar` engine. At rest the still face and the live face share the same seed and
 * geometry.
 *
 * `animate` turns the motion on and off, and with reduced motion asked for there is no motion and
 * no frame loop at all.
 * @public
 */
export function AnimatedAgentFace(props: {
  id?: string | null;
  seed?: string;
  size?: number;
  /** On by default; false holds the still face. */
  animate?: boolean;
}) {
  const host = Host();
  const size = () => props.size ?? defaultFaceSize;
  const seed = () => resolveAgentAvatarSeed(host, props.id, props.seed);

  return (
    <EtavatarFace
      seed={seed()}
      size={size()}
      frozen={!(props.animate ?? true)}
      compact={false}
    />
  );
}
