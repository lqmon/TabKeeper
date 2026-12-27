// The island window's root. In the web harness (?view=island) it also draws a stand-in for the top
// of a screen and a button that triggers a recovery.
import { useEffect } from "react";
import { backend } from "../../backend";
import { useApp } from "../../store/app";
import { Island } from "./Island";

export function IslandRoot({ harness }: { harness: boolean }) {
  useEffect(() => {
    void useApp.getState().init();
  }, []);
  const island = <Island onOpenApp={(t) => void backend.showMainWindow(t)} />;
  if (!harness) return island;
  return (
    <div className="relative h-full">
      <div className="h-8 bg-elev" />
      {island}
      <button className="btn absolute bottom-4 left-4" onClick={() => void backend.simulateBadRestore()}>Simulate bad restore</button>
    </div>
  );
}
