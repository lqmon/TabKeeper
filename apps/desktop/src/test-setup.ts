// jsdom lacks a few browser APIs the UI uses.
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver ??= RO;
if (!window.matchMedia) {
  window.matchMedia = (q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as MediaQueryList;
}
Element.prototype.scrollIntoView ??= () => {};
afterEach(cleanup);
