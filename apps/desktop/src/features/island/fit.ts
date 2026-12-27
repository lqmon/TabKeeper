// Whether the island works on this computer, and how the setting describes it.
import { useEffect, useState } from "react";
import { backend, type IslandFit } from "../../backend";

const WHERE: Record<Exclude<IslandFit, "wayland">, string> = {
  notch: "A small control around this Mac's camera notch.",
  menuBar: "A small control in the menu bar, at the top center of the screen.",
  topEdge: "A small control at the top center of the screen.",
};

export function islandHint(fit: IslandFit | null): string {
  if (fit === "wayland") return "Not available on this computer: it uses Wayland, which doesn't let apps keep a control at the top of the screen. It works if you log in to an X11 session.";
  return `${WHERE[fit ?? "topEdge"]} It shows that recording works, tells you when tabs didn't come back, and opens for a snapshot, pause or search.`;
}

/** null until the app has answered. Asked again when the window gets focus, since screens change. */
export function useIslandFit(): IslandFit | null {
  const [fit, setFit] = useState<IslandFit | null>(null);
  useEffect(() => {
    let live = true;
    const ask = () => void backend.islandFit().then((f) => live && setFit(f), () => {});
    ask();
    window.addEventListener("focus", ask);
    return () => {
      live = false;
      window.removeEventListener("focus", ask);
    };
  }, []);
  return fit;
}
