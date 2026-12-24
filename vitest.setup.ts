import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Without `globals: true`, Testing Library doesn't register DOM cleanup by itself.
afterEach(() => {
    cleanup();
});

// jsdom lays nothing out and has no ResizeObserver: what follows a size is tested in a browser (Playwright).
globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};
