// Sizes of the island's shape. The window is exactly this large, so what is around it stays
// clickable. With a camera notch the shape is wider than the notch by an "ear" on each side, and
// content starts below it.
import type { IslandPlace } from "../../backend";

export type Mode = "rest" | "peek" | "alert" | "open";

export const EAR = 58;
const PILL_W = 150;
const PEEK_BODY = 34;
const WIDTH: Record<Mode, number> = { rest: PILL_W, peek: 330, alert: 400, open: 420 };

export interface Shape {
  width: number;
  height: number;
  /** Height of the strip at the top that holds the status and the count. */
  bar: number;
  radius: number;
}

/** `body`: measured height of what is under the strip, for the alert and open modes. */
export function shapeFor(mode: Mode, place: IslandPlace, body: number): Shape {
  const notch = place.notchWidth > 0;
  const bar = notch ? place.notchHeight : place.barHeight;
  const rest = notch ? place.notchWidth + 2 * EAR : PILL_W;
  const width = Math.max(rest, WIDTH[mode]);
  if (mode === "rest") return { width, height: bar, bar, radius: notch ? 12 : bar / 2 };
  // A pill without a notch shows a short message in place of the strip.
  if (mode === "peek") return notch ? { width, height: bar + PEEK_BODY, bar, radius: 18 } : { width, height: bar, bar, radius: bar / 2 };
  return { width, height: bar + body, bar, radius: 22 };
}
