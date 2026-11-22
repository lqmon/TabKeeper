import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { mockBackend } from "../../backend/mock";
import { headline, recoveryMessage } from "./message";
import { RecoverySheet } from "./RecoverySheet";

afterEach(cleanup);

describe("recovery message", () => {
  it("matches the wording used for native notifications", () => {
    expect(recoveryMessage("chrome", 7, 3, 4, 0)).toBe("Chrome reopened with 3 tabs. You had 7. 4 are missing.");
    expect(recoveryMessage("firefox", 2, 1, 1, 1)).toBe("Firefox reopened with 1 tab. You had 2. 1 is missing. 1 is not loading.");
    // The Rust test asserts the same strings.
    const rust = readFileSync(resolve(__dirname, "../../../src-tauri/src/server/recovery.rs"), "utf8");
    expect(rust).toContain('"Chrome reopened with 3 tabs. You had 7. 4 are missing."');
    expect(headline(4)).toBe("4 tabs didn't come back");
  });
});

describe("RecoverySheet", () => {
  it("shows the missing tabs and brings them back on click", async () => {
    const v = await mockBackend.simulateBadRestore();
    let latest = v;
    const { rerender } = render(<RecoverySheet view={v} onChange={(n) => (latest = n ?? latest)} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "4 tabs didn't come back" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Missing tabs" }).querySelectorAll("li")).toHaveLength(4);
    expect(screen.getByRole("list", { name: "Tabs that are open but broken" }).querySelectorAll("li")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Bring them back" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/4 reopened/), { timeout: 3000 });
    const after = await mockBackend.getRecovery(v.recovery.id);
    expect(after!.missing).toHaveLength(0);
    rerender(<RecoverySheet view={after!} onChange={() => {}} onClose={() => {}} />);
    expect(latest).toBeTruthy();
  });

  it("choose which: only the picked tabs are reopened", async () => {
    const v = await mockBackend.simulateBadRestore();
    render(<RecoverySheet view={v} onChange={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose which" }));
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(4);
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Reopen 2 selected" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/2 reopened/), { timeout: 3000 });
    expect((await mockBackend.getRecovery(v.recovery.id))!.missing).toHaveLength(2);
  });

  it("I already have this removes a tab from the list", async () => {
    const v = await mockBackend.simulateBadRestore();
    let next = v;
    render(<RecoverySheet view={v} onChange={(n) => (next = n!)} onClose={() => {}} />);
    fireEvent.click(screen.getAllByRole("button", { name: "I already have this" })[0]!);
    await waitFor(() => expect(next.missing).toHaveLength(3));
    expect(next.dismissed).toHaveLength(1);
  });
});
