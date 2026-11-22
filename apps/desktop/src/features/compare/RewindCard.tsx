// The rewind diff's card. A missing tab is a ghost (dashed, desaturated, faint red glow) in the
// place it used to be. When it is reopened it solidifies: color returns, a short pulse ring, then
// a green check. With reduced motion the same states swap with a fade.
import { AnimatePresence, motion } from "framer-motion";
import type { TabRow } from "../../backend";
import { useMotionSafe } from "../../lib/motion";
import { TabCard } from "../timeline/TabCard";

export type RewindState = "solid" | "ghost" | "restored";

export function RewindCard({ tab, state, onReopen }: { tab: TabRow; state: RewindState; onReopen?: () => void }) {
  const { reduce } = useMotionSafe();
  return (
    <div className="relative">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={state}
          initial={state === "restored" ? (reduce ? { opacity: 0 } : { opacity: 0.5, scale: 0.97, filter: "grayscale(1)" }) : { opacity: 0 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, scale: [0.97, 1.025, 1], filter: "grayscale(0)" }}
          exit={{ opacity: 0 }}
          transition={reduce ? { duration: 0.15 } : { duration: 0.42, times: [0, 0.55, 1], ease: [0.2, 0.8, 0.2, 1] }}
        >
          <TabCard tab={tab} variant={state} missing={state === "ghost"} onReopen={onReopen} />
        </motion.div>
      </AnimatePresence>
      {state === "restored" && !reduce && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-card"
          initial={{ boxShadow: "0 0 0 0 rgb(var(--restored) / 0.55)" }}
          animate={{ boxShadow: "0 0 0 10px rgb(var(--restored) / 0)" }}
          transition={{ duration: 0.6, ease: "easeOut" }}
        />
      )}
    </div>
  );
}
