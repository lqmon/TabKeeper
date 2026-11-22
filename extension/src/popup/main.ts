import { browser } from "wxt/browser";
import type { PopupRequest, PopupResponse, PopupState } from "../lib/messages";
import { viewFor } from "./view";

const LOOPBACK = { origins: ["http://127.0.0.1/*"] };

function $(id: string): HTMLElement {
  return document.getElementById(id)!;
}

async function ask(req: PopupRequest): Promise<PopupResponse> {
  return (await browser.runtime.sendMessage(req)) as PopupResponse;
}

function render(state: PopupState, error?: string) {
  const v = viewFor(state, Date.now());
  $("dot").className = `dot ${v.tone}`;
  $("headline").textContent = v.headline;
  $("detail").textContent = v.detail;
  $("pairing").hidden = !v.showPairing;
  $("actions").hidden = !v.showActions;
  ($("paused") as HTMLInputElement).checked = state.paused;
  $("error").textContent = error ?? "";
  $("error").hidden = !error;
}

async function run(req: PopupRequest) {
  const r = await ask(req);
  render(r.state, r.ok ? undefined : r.error);
}

async function checkHostPermission() {
  // Firefox can install MV3 extensions without granting host permissions; ask from a click.
  const granted = await browser.permissions.contains(LOOPBACK).catch(() => true);
  $("grant").hidden = granted;
}

document.addEventListener("DOMContentLoaded", () => {
  $("pairing").addEventListener("submit", (e) => {
    e.preventDefault();
    const code = ($("code") as HTMLInputElement).value;
    void run({ type: "pair", code });
  });
  $("snapshot").addEventListener("click", () => void run({ type: "snapshotNow" }));
  $("paused").addEventListener("change", (e) => void run({ type: "setPaused", paused: (e.target as HTMLInputElement).checked }));
  $("grant-btn").addEventListener("click", async () => {
    await browser.permissions.request(LOOPBACK);
    await checkHostPermission();
  });
  void checkHostPermission();
  void run({ type: "getState" });
});
