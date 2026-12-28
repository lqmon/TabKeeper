import { defineConfig } from "wxt";

// Builds .output/chrome-mv3 (Chrome, Edge, Brave, Arc, Opera) and .output/firefox-mv3.
export default defineConfig({
  srcDir: "src",
  entrypointsDir: "entrypoints",
  manifestVersion: 3,
  zip: {
    artifactTemplate: "tabkeeper-extension-{{version}}-{{browser}}.zip",
    sourcesTemplate: "tabkeeper-extension-{{version}}-sources.zip",
  },
  manifest: ({ browser }) => ({
    name: "TabKeeper",
    description: "Sends your open tabs to the TabKeeper desktop app on this computer so it can restore them after a crash.",
    permissions: [
      "tabs",
      "storage",
      "alarms",
      "sessions",
      // tabGroups and the _favicon/ cache exist only in Chromium (decisions.md D12).
      ...(browser === "firefox" ? [] : ["tabGroups", "favicon"]),
    ],
    // Loopback only. The desktop app listens on 127.0.0.1:47653-47663.
    host_permissions: ["http://127.0.0.1/*"],
    action: { default_title: "TabKeeper" },
    ...(browser === "firefox"
      ? {
          // Firefox's default also has upgrade-insecure-requests, which turns the live channel's
          // ws://127.0.0.1 into wss:// and breaks it (decisions.md D60).
          content_security_policy: { extension_pages: "script-src 'self'" },
          browser_specific_settings: { gecko: {
              id: "tabkeeper@tabkeeper.dev",
              strict_min_version: "115.0",
              // Tabs go only to the TabKeeper app on this computer; nothing is collected by anyone.
              data_collection_permissions: { required: ["none"] },
            }, } }
      : {}),
  }),
});
