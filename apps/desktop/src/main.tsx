import "@fontsource-variable/archivo/wdth.css";
import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { IslandRoot } from "./features/island/IslandRoot";
import { TrayPopover } from "./features/tray/TrayPopover";
import { backend } from "./backend";
import { applyTheme } from "./lib/theme";
import { useApp } from "./store/app";
import "./styles/index.css";

// The tray popover window loads index.html#tray and the island index.html#island; the web harness
// shows them at ?view=tray and ?view=island.
const inTrayWindow = location.hash === "#tray";
const inIslandWindow = location.hash === "#island";
if (inIslandWindow) document.documentElement.classList.add("island");

function TrayRoot() {
  useEffect(() => {
    void useApp.getState().init();
  }, []);
  return (
    <div className={inTrayWindow ? "h-full" : "grid min-h-full place-items-start bg-transparent p-3"}>
      <TrayPopover
        fill={inTrayWindow}
        onOpenApp={(t) => void backend.showMainWindow(t)}
        onQuit={() => void backend.quitApp()}
      />
    </div>
  );
}

applyTheme(useApp.getState().theme);
const view = new URLSearchParams(location.search).get("view");
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{view === "island" || inIslandWindow ? <IslandRoot harness={!inIslandWindow} /> : view === "tray" || inTrayWindow ? <TrayRoot /> : <App />}</React.StrictMode>,
);
