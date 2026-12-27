import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockBackend } from "../../backend/mock";
import { useApp } from "../../store/app";
import { headline, recoveryMessage, viewMessage } from "./message";
import { RecoverySheet } from "./RecoverySheet";

describe("recovery message", () => {
  it("matches the native notification wording in Rust", () => {
    expect(recoveryMessage("chrome", 7, 3, 4, 0)).toBe("Chrome reopened with 3 tabs. You had 7. 4 are missing.");
    expect(recoveryMessage("firefox", 2, 1, 1, 1)).toBe("Firefox reopened with 1 tab. You had 2. 1 is missing. 1 is not loading.");
    const rust = readFileSync(resolve(__dirname, "../../../src-tauri/src/server/recovery.rs"), "utf8");
    expect(rust).toContain('"Chrome reopened with 3 tabs. You had 7. 4 are missing."');
    expect(headline(4)).toBe("4 tabs didn't come back");
  });

  it("names editors and this computer the same way the notification does", () => {
    const rust = readFileSync(resolve(__dirname, "../../../src-tauri/src/server/recovery.rs"), "utf8");
    const editor = recoveryMessage({ browser: "unknown", sourceKind: "editor", sourceName: "Visual Studio Code · api" }, 4, 2, 2, 0);
    const mac = recoveryMessage({ browser: "unknown", sourceKind: "apps", sourceName: "This Mac" }, 4, 1, 3, 0);
    expect(editor).toBe("Visual Studio Code · api reopened with 2 files. You had 4. 2 are missing.");
    expect(mac).toBe("This Mac restarted with 1 document open. You had 4. 3 are missing.");
    expect(rust).toContain(JSON.stringify(editor));
    expect(rust).toContain(JSON.stringify(mac));
    expect(headline(3, { browser: "unknown", sourceKind: "apps" })).toBe("3 documents didn't come back");
  });
});

describe("a whole editor project", () => {
  it("is named the way the notification names it", () => {
    const rust = readFileSync(resolve(__dirname, "../../../src-tauri/src/server/recovery.rs"), "utf8");
    const baseline = { browser: "unknown", sourceKind: "editor", sourceName: "Visual Studio Code · api", tabCount: 4 };
    const closed = { recovery: { sessionId: "closed-1" }, baseline, current: { tabCount: 0 }, missing: [1, 2, 3, 4], suspect: [] };
    expect(viewMessage(closed)).toBe("Visual Studio Code · api didn't come back. It had 4 files open.");
    expect(rust).toContain(JSON.stringify(viewMessage(closed)));
    expect(viewMessage({ ...closed, recovery: { sessionId: "sess-1" } })).toContain("reopened with 0 files");
  });
});

describe("<RecoverySheet>", () => {
  async function openSimulated() {
    const v = await mockBackend.simulateBadRestore();
    await act(async () => useApp.setState({ recovery: v, recoveryOpen: true }));
    render(<RecoverySheet />);
    return v;
  }

  it("shows the count and ghost cards, and brings them back on one click", async () => {
    await openSimulated();
    expect(screen.getByRole("heading", { name: "4 tabs didn't come back" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Missing tabs" }).querySelectorAll(":scope > li")).toHaveLength(4);
    expect(screen.getAllByText("missing")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Bring them back" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Everything's back" })).toBeTruthy(), { timeout: 3000 });
    expect(screen.getAllByText("back").length).toBeGreaterThanOrEqual(4);
  });

  it("choose which reopens only the picked tabs", async () => {
    const v = await openSimulated();
    fireEvent.click(screen.getByRole("button", { name: "Choose which" }));
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(4);
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Reopen 2 selected" }));
    await waitFor(async () => expect((await mockBackend.getRecovery(v.recovery.id))!.missing).toHaveLength(2), { timeout: 3000 });
  });

  it("I already have this removes the tab", async () => {
    await openSimulated();
    fireEvent.click(screen.getAllByRole("button", { name: "I already have this" })[0]!);
    await waitFor(() => expect(screen.getAllByText("missing")).toHaveLength(3));
  });
});
