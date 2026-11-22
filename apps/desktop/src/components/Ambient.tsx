// Slow ambient gradient behind the main view, tinted by the dominant colors of the favicons in the
// selected snapshot (or the glyph colors when no favicon is stored). Low opacity and placed under
// the glass panels so text contrast is unaffected.
import { motion } from "framer-motion";
import { useMemo } from "react";
import { domainOf } from "../lib/format";
import { glyphFor } from "../lib/glyph";
import { useApp } from "../store/app";

export function Ambient() {
  const snapshot = useApp((s) => s.snapshot);
  const favicons = useApp((s) => s.favicons);
  const colors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of snapshot?.tabs ?? []) {
      const c = (t.faviconId !== null && favicons[t.faviconId]?.dominantColor) || glyphFor(domainOf(t.url)).color;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    return [top[0] ?? "#6c5ce7", top[1] ?? "#2bd4e0", top[2] ?? "#a07cff"];
  }, [snapshot, favicons]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden" style={{ opacity: "var(--ambient-opacity)" }}>
      {[
        { c: colors[0], cls: "left-[-10%] top-[-20%] h-[70vh] w-[60vw] animate-drift" },
        { c: colors[1], cls: "right-[-15%] top-[10%] h-[60vh] w-[50vw] animate-drift-slow" },
        { c: colors[2], cls: "bottom-[-25%] left-[25%] h-[60vh] w-[55vw] animate-drift" },
      ].map(({ c, cls }, i) => (
        <motion.div
          key={i}
          className={`absolute rounded-full blur-[110px] ${cls}`}
          animate={{ backgroundColor: c }}
          transition={{ duration: 1.2, ease: "easeInOut" }}
          style={{ opacity: 0.32 }}
        />
      ))}
    </div>
  );
}
