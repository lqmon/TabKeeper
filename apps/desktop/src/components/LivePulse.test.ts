import { describe, expect, it } from "vitest";
import { pulseState } from "./LivePulse";

describe("pulseState", () => {
  const now = 1_000_000_000;
  it("live, quiet, off, paused", () => {
    expect(pulseState(now - 10_000, 60, false, now)).toBe("live");
    expect(pulseState(now - 3 * 60_000, 60, false, now)).toBe("quiet");
    expect(pulseState(now - 11 * 60_000, 60, false, now)).toBe("off");
    expect(pulseState(null, 60, false, now)).toBe("off");
    expect(pulseState(now, 60, true, now)).toBe("paused");
  });
});
