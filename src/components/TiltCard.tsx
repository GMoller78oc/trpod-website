import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type HTMLMotionProps,
} from 'motion/react';
import { useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';

const SPRING = { stiffness: 220, damping: 22, mass: 0.6 };

interface TiltCardProps extends Omit<HTMLMotionProps<'div'>, 'children'> {
  children: ReactNode;
  /** Maximum tilt in degrees. */
  max?: number;
  /** Show a soft light that follows the cursor. */
  glare?: boolean;
  /** Lift the card toward the viewer while hovered (px). */
  lift?: number;
}

/**
 * A card that tilts toward the cursor in 3D. Children wrapped in <Depth>
 * float at different heights for a parallax effect. Only active on devices
 * with a fine pointer and when the user hasn't asked for reduced motion.
 */
export default function TiltCard({
  children,
  max = 8,
  glare = true,
  lift = 12,
  style,
  onPointerMove,
  onPointerLeave,
  ...props
}: TiltCardProps) {
  const reduce = useReducedMotion();
  const [finePointer] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches,
  );
  const enabled = finePointer && !reduce;

  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const hover = useMotionValue(0);
  const sx = useSpring(px, SPRING);
  const sy = useSpring(py, SPRING);
  const sHover = useSpring(hover, SPRING);

  const rotateY = useTransform(sx, [0, 1], [-max, max]);
  const rotateX = useTransform(sy, [0, 1], [max, -max]);
  const z = useTransform(sHover, [0, 1], [0, lift]);
  const glareX = useTransform(sx, (v) => `${v * 100}%`);
  const glareY = useTransform(sy, (v) => `${v * 100}%`);
  const glareBg = useMotionTemplate`radial-gradient(circle at ${glareX} ${glareY}, rgba(5,167,194,0.18), rgba(255,255,255,0.04) 35%, transparent 65%)`;

  const handleMove = (e: PointerEvent<HTMLDivElement>) => {
    onPointerMove?.(e);
    if (!enabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    px.set((e.clientX - rect.left) / rect.width);
    py.set((e.clientY - rect.top) / rect.height);
    hover.set(1);
  };

  const handleLeave = (e: PointerEvent<HTMLDivElement>) => {
    onPointerLeave?.(e);
    px.set(0.5);
    py.set(0.5);
    hover.set(0);
  };

  return (
    <motion.div
      {...props}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      style={
        enabled
          ? { ...style, rotateX, rotateY, z, transformPerspective: 1000, transformStyle: 'preserve-3d' }
          : style
      }
    >
      {children}
      {enabled && glare && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit]"
          style={{ background: glareBg, opacity: sHover }}
        />
      )}
    </motion.div>
  );
}

/** Raises its content off the surface of a TiltCard. */
export function Depth({
  z,
  className,
  style,
  children,
}: {
  z: number;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      className={className}
      style={{ ...style, transform: `translateZ(${z}px)`, transformStyle: 'preserve-3d' }}
    >
      {children}
    </div>
  );
}
