import { useReducedMotion, type Transition } from "framer-motion";

/** Stiff, slightly damped spring: settles in ~250ms. */
export const spring: Transition = { type: "spring", stiffness: 520, damping: 38, mass: 0.9 };
export const softSpring: Transition = { type: "spring", stiffness: 300, damping: 30 };

/** Motion that becomes a plain fade when the user asked for reduced motion. */
export function useMotionSafe() {
  const reduce = useReducedMotion() ?? false;
  return {
    reduce,
    transition: reduce ? { duration: 0.15 } : spring,
    /** Use for y/x/scale offsets; zero when reduced. */
    offset: (v: number) => (reduce ? 0 : v),
  };
}
