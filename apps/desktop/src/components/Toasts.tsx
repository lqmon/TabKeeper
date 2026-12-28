import { AnimatePresence, motion } from "framer-motion";
import { Check, CircleAlert, History, X } from "lucide-react";
import { useMotionSafe } from "../lib/motion";
import { useApp } from "../store/app";

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  const { transition, offset } = useMotionSafe();
  return (
    <div className="pointer-events-none fixed bottom-28 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: offset(12), scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: offset(6) }}
            transition={transition}
            className="sheet pointer-events-auto flex max-w-[min(640px,92vw)] items-center gap-3 rounded-xl px-4 py-2.5 text-sm"
            role={t.tone === "error" ? "alert" : "status"}
          >
            {t.tone === "error" ? (
              <CircleAlert className="h-4 w-4 text-missing" aria-hidden />
            ) : t.action ? (
              <History className="h-4 w-4 text-accent" aria-hidden />
            ) : (
              <Check className="h-4 w-4 text-restored" aria-hidden />
            )}
            <span>{t.text}</span>
            {t.action && (
              <button
                className="shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 font-semibold text-accent hover:bg-accent/10"
                onClick={() => {
                  t.action!.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            {t.undo && (
              <button
                className="rounded-md px-2 py-0.5 font-semibold text-accent hover:bg-accent/10"
                onClick={() => {
                  t.undo!();
                  dismiss(t.id);
                }}
              >
                Undo
              </button>
            )}
            <button className="text-faint hover:text-fg" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
