// Tabs seen edge-on, like dividers in a drawer: one thin bar per tab in its site's color. A missing
// tab is an outlined gap. Decorative: the count next to it always says the same thing in text.
import { domainOf } from "../lib/format";
import { glyphFor } from "../lib/glyph";
import { useApp } from "../store/app";

export interface Spine {
  id: number;
  url: string;
  faviconId: number | null;
}

export function Spines({ tabs, missing, max = 14, height = 14 }: { tabs: Spine[]; missing?: Set<number>; max?: number; height?: number }) {
  const favicons = useApp((s) => s.favicons);
  return (
    <span aria-hidden className="inline-flex shrink-0 items-end gap-[2px]">
      {tabs.slice(0, max).map((t) => {
        const color = (t.faviconId !== null && favicons[t.faviconId]?.dominantColor) || glyphFor(domainOf(t.url)).color;
        const gone = missing?.has(t.id);
        return (
          <span
            key={t.id}
            className="w-[4px] rounded-t-[1.5px] transition-all duration-300"
            style={{ height: gone ? height * 0.7 : height, background: gone ? "transparent" : `color-mix(in srgb, ${color} 82%, rgb(var(--fg)))`, boxShadow: gone ? "inset 0 0 0 1px rgb(var(--missing))" : undefined }}
          />
        );
      })}
    </span>
  );
}
