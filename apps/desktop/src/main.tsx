import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { TrayPopover } from "./features/tray/TrayPopover";
import { applyTheme } from "./lib/theme";
import { useApp } from "./store/app";
import "./styles/index.css";

function TrayRoot() {
  useEffect(() => {
    void useApp.getState().init();
  }, []);
  // Phase 5 wires these to Tauri (show main window / exit); in the browser they are inert.
  return (
    <div className="grid min-h-full place-items-start bg-transparent p-3">
      <TrayPopover onOpenApp={() => {}} onQuit={() => {}} />
    </div>
  );
}

applyTheme(useApp.getState().theme);
const view = new URLSearchParams(location.search).get("view");
ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode>{view === "tray" ? <TrayRoot /> : <App />}</React.StrictMode>);
