import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Without `globals: true`, Testing Library doesn't register DOM cleanup by itself.
afterEach(() => {
    cleanup();
});
