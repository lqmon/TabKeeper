import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { TrayPopover } from "./features/tray/TrayPopover";
import { backend } from "./backend";
import { applyTheme } from "./lib/theme";
import { useApp } from "./store/app";
import "./styles/index.css";

// The tray popover window loads index.html#tray; the web harness shows it at ?view=tray.
const inTrayWindow = location.hash === "#tray";

function TrayRoot() {
  useEffect(() => {
    void useApp.getState().init();
  }, []);
  return (
    <div className={inTrayWindow ? "h-full" : "grid min-h-full place-items-start bg-transparent p-3"}>
      <TrayPopover
        fill={inTrayWindow}
        onOpenApp={() => void backend.showMainWindow()}
        onQuit={() => void backend.quitApp()}
      />
    </div>
  );
}

applyTheme(useApp.getState().theme);
const view = new URLSearchParams(location.search).get("view");
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{view === "tray" || inTrayWindow ? <TrayRoot /> : <App />}</React.StrictMode>,
);
