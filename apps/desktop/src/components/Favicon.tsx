import { useApp } from "../store/app";
import { domainOf } from "../lib/format";
import { glyphFor } from "../lib/glyph";

/** Stored favicon, or a generated glyph (first letter on a color derived from the domain). */
export function Favicon({ faviconId, url, size = 20 }: { faviconId: number | null; url: string; size?: number }) {
  const fav = useApp((s) => (faviconId !== null ? s.favicons[faviconId] : undefined));
  if (fav) {
    return <img src={fav.dataUrl} width={size} height={size} alt="" className="shrink-0 rounded-[5px]" draggable={false} />;
  }
  const g = glyphFor(domainOf(url));
  return (
    <span
      aria-hidden="true"
      className="inline-grid shrink-0 place-items-center rounded-[6px] font-semibold text-white"
      style={{ width: size, height: size, background: g.color, fontSize: size * 0.55 }}
    >
      {g.letter}
    </span>
  );
}
