import { motion } from "framer-motion";
import { RotateCcw, Unlink, X } from "lucide-react";
import { backend } from "../../backend";
import { useMotionSafe } from "../../lib/motion";
import { useApp } from "../../store/app";
import { recoveryMessage } from "./message";

/** Shown when a recovery is open but its sheet was closed with "Not now". */
export function RecoveryBanner() {
  const view = useApp((s) => s.recovery);
  const open = useApp((s) => s.recoveryOpen);
  const { transition, offset } = useMotionSafe();
  if (!view || open || view.recovery.status !== "open" || (view.missing.length === 0 && view.suspect.length === 0)) return null;
  const reopenSheet = () => useApp.setState({ recoveryOpen: true });
  return (
    <motion.div
      initial={{ opacity: 0, y: offset(-8) }}
      animate={{ opacity: 1, y: 0 }}
      transition={transition}
      className="mx-6 mt-4 flex flex-wrap items-center gap-3 rounded-panel border border-missing/30 bg-missing/[0.08] px-4 py-3 text-sm"
      role="alert"
    >
      <Unlink className="h-4 w-4 text-missing" aria-hidden />
      <span className="min-w-0 flex-1 text-fg">
        {recoveryMessage(view.recovery.browser, view.baseline.tabCount, view.current.tabCount, view.missing.length, view.suspect.length)}
      </span>
      <button className="btn" onClick={reopenSheet}>Review</button>
      {view.missing.length > 0 && (
        <button className="btn btn-primary" onClick={reopenSheet}>
          <RotateCcw className="h-4 w-4" aria-hidden /> Reopen missing
        </button>
      )}
      <button
        className="btn btn-ghost px-2 text-muted"
        aria-label="Dismiss this recovery"
        onClick={async () => {
          await backend.dismissRecovery(view.recovery.id);
          useApp.setState({ recovery: null });
        }}
      >
        <X className="h-4 w-4" />
      </button>
    </motion.div>
  );
}
